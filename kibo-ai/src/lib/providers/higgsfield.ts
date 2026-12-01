import { randomUUID } from "node:crypto";
import { createHiggsfieldClient } from "@higgsfield/client/v2";

/**
 * Higgsfield provider — server-side only.
 *
 * Talks to the official Higgsfield API (docs.higgsfield.ai):
 *   POST /{model-endpoint}          → { request_id, status_url, cancel_url }
 *   GET  /requests/{id}/status      → { status, images?, video?, error? }
 *   POST /requests/{id}/cancel      → cancel
 * Auth: `Authorization: Key {KEY_ID}:{KEY_SECRET}`
 *
 * This module must never be imported by client components.
 */

import type {
  CostEstimate,
  CreateGenerationInput,
  GenerationProvider,
  GenerationStatusValue,
  ProviderGenerationStatus,
  ProviderModelInfo,
  QueuedGeneration,
} from "./types";

export class HiggsfieldError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(HiggsfieldError.message(status, body));
    this.name = "HiggsfieldError";
    this.status = status;
    this.body = body;
  }

  private static message(status: number, body: unknown): string {
    if (body !== null && typeof body === "object" && !Array.isArray(body)) {
      const detail = (body as Record<string, unknown>).detail;
      if (detail === "model_unavailable") {
        return "Higgsfield rejected this request because the model is not available to the connected API account. No generation was started. Check the account's model access, then refresh the quote.";
      }
      if (typeof detail === "string" && detail) return detail;
      const message = (body as Record<string, unknown>).message;
      if (typeof message === "string" && message) return message;
    }
    return `Higgsfield request failed (${status})`;
  }
}

export interface HiggsfieldClientOptions {
  credentials?: string;
  keyId?: string;
  keySecret?: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  sdkClientFactory?: HiggsfieldSdkClientFactory;
}

export interface HiggsfieldSdkClientConfig {
  credentials?: string;
  apiKey?: string;
  apiSecret?: string;
  baseURL: string;
  timeout: number;
  maxRetries: number;
  headers: Record<string, string>;
}

export interface HiggsfieldSdkClientLike {
  subscribe(
    endpoint: string,
    options: { input: Record<string, unknown>; withPolling: false },
  ): Promise<unknown>;
}

export type HiggsfieldSdkClientFactory = (
  config: HiggsfieldSdkClientConfig,
) => HiggsfieldSdkClientLike;

const MODEL_ENDPOINT = /^[a-z0-9][a-z0-9._/-]*$/i;

function mapStatus(raw: string): GenerationStatusValue {
  switch (raw.toLowerCase()) {
    case "completed":
      return "completed";
    case "failed":
    case "nsfw":
      return "failed";
    case "canceled":
    case "cancelled":
      return "cancelled";
    case "processing":
    case "in_progress":
    case "running":
      return "processing";
    default:
      return "queued";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const field = record[key];
  return typeof field === "string" ? field : undefined;
}

function sdkErrorToHiggsfieldError(error: unknown): HiggsfieldError | null {
  const record = asRecord(error);
  const name = stringField(record, "name");
  const statusCode = record.statusCode ?? record.status;
  const status = typeof statusCode === "number"
    ? statusCode
    : name === "AuthenticationError"
      ? 401
      : name === "ValidationError"
        ? 422
        : name === "BadInputError"
          ? 400
          : null;
  if (status === null) return null;

  const response = asRecord(record.response);
  const body = status === 403 && name === "AccountError"
    ? { message: "Higgsfield declined the MAGI-2 submission. Check the connected account's credits and model access; no generation was started." }
    : record.responseData ?? response.data ?? {
      message: error instanceof Error ? error.message : "Higgsfield submission failed",
    };
  return new HiggsfieldError(status, body);
}

export function createHiggsfieldProvider(options: HiggsfieldClientOptions): GenerationProvider {
  const baseUrl = options.baseUrl.replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const credentials = options.credentials?.trim();
  const keyId = options.keyId?.trim();
  const keySecret = options.keySecret;
  const legacyCredentials = keyId && keySecret ? `${keyId}:${keySecret}` : undefined;
  const apiCredentials = credentials ?? legacyCredentials;
  if (!apiCredentials || apiCredentials.split(":").length !== 2) {
    throw new Error("Higgsfield credentials must use KEY_ID:KEY_SECRET format");
  }
  const sdkAuth = credentials
    ? { credentials }
    : { apiKey: keyId!, apiSecret: keySecret! };
  const auth = `Key ${apiCredentials}`;
  const sdkClientFactory = options.sdkClientFactory ?? createHiggsfieldClient;

  async function send(
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
    options: { idempotencyKey?: string; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const url = `${baseUrl}${path}`;
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: auth,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = text;
      }
    }
    if (!response.ok) throw new HiggsfieldError(response.status, payload);
    return payload;
  }

  return {
    id: "higgsfield",

    async estimateCost(input: CreateGenerationInput): Promise<CostEstimate> {
      const { buildPlatformBody, estimateModelCost } = await import("../models/registry");
      const { endpoint, body } = buildPlatformBody(input);
      const fallback = estimateModelCost(input);
      try {
        const quote = asRecord(await send("POST", `/estimate/${endpoint}`, body, { timeoutMs: 5000 }));
        const usd = quote.usd;
        if (typeof usd === "number" || (typeof usd === "string" && /^\d+(\.\d+)?$/.test(usd))) {
          const parsed = Number(usd);
          if (Number.isFinite(parsed) && parsed >= 0 && parsed < 1_000_000) {
            return {
              amountUsd: Math.round(parsed * 10_000) / 10_000,
              currency: "USD",
              source: "higgsfield",
              pricingNote: "Quote from Higgsfield for these settings. Your final invoice may differ.",
            };
          }
        }
        // Some endpoints return pricing formulas instead of a numeric quote.
        return fallback;
      } catch (error) {
        if (
          input.model === "magi-2" &&
          error instanceof HiggsfieldError &&
          error.status === 403 &&
          asRecord(error.body).detail === "model_unavailable"
        ) {
          return {
            ...fallback,
            pricingNote: `${fallback.pricingNote} The published MAGI-2 rate is used because Higgsfield did not return an account quote; Kibo checks account access when submitting the generation.`,
          };
        }
        if (error instanceof HiggsfieldError && [400, 401, 402, 403, 422].includes(error.status)) {
          throw error;
        }
        // Older endpoints can lack estimates, and transient quote failures
        // need not block models with a configured catalog rate.
        return fallback;
      }
    },

    async createGeneration(input: CreateGenerationInput): Promise<QueuedGeneration> {
      const { endpoint, body } = await import("../models/registry").then(({ buildPlatformBody }) =>
        buildPlatformBody(input),
      );
      if (!MODEL_ENDPOINT.test(endpoint) || endpoint.includes("..")) {
        throw new HiggsfieldError(400, { detail: "Invalid model endpoint" });
      }
      const idempotencyKey = randomUUID();
      const submit = async (): Promise<unknown> => {
        if (input.model !== "magi-2") {
          return send("POST", `/${endpoint}`, body, { idempotencyKey });
        }
        const client = sdkClientFactory({
          ...sdkAuth,
          baseURL: baseUrl,
          timeout: 15_000,
          maxRetries: 0,
          headers: { "Idempotency-Key": idempotencyKey },
        });
        try {
          return await client.subscribe(endpoint, { input: body, withPolling: false });
        } catch (error) {
          throw sdkErrorToHiggsfieldError(error) ?? error;
        }
      };
      let response: unknown;
      try {
        response = await submit();
      } catch (error) {
        if (error instanceof HiggsfieldError && error.status < 500) throw error;
        // Replay the same intent on an ambiguous failure without buying a second clip.
        response = await submit();
      }
      const data = asRecord(response);
      const providerRequestId = stringField(data, "request_id");
      if (!providerRequestId) {
        throw new HiggsfieldError(502, { detail: "Platform response missing request_id" });
      }
      return {
        providerRequestId,
        status: mapStatus(stringField(data, "status") ?? "queued"),
        statusUrl: stringField(data, "status_url"),
        cancelUrl: stringField(data, "cancel_url"),
      };
    },

    async getGenerationStatus(providerRequestId: string): Promise<ProviderGenerationStatus> {
      if (!providerRequestId) throw new HiggsfieldError(400, { detail: "Missing request id" });
      const data = asRecord(
        await send("GET", `/requests/${encodeURIComponent(providerRequestId)}/status`),
      );
      const rawStatus = stringField(data, "status") ?? "unknown";
      const status = mapStatus(rawStatus);

      const outputUrls: string[] = [];
      if (Array.isArray(data.images)) {
        for (const item of data.images) {
          const url = asRecord(item).url;
          if (typeof url === "string") outputUrls.push(url);
        }
      }
      const videoUrl = asRecord(data.video).url;
      if (typeof videoUrl === "string") outputUrls.push(videoUrl);

      let error: string | undefined;
      if (rawStatus.toLowerCase() === "nsfw") error = "The platform flagged the result as NSFW";
      else if (status === "failed") {
        error =
          typeof data.error === "string" && data.error
            ? data.error
            : "The platform reported a failure";
      }

      return { status, outputUrls, error };
    },

    async cancelGeneration(providerRequestId: string): Promise<void> {
      if (!providerRequestId) throw new HiggsfieldError(400, { detail: "Missing request id" });
      await send("POST", `/requests/${encodeURIComponent(providerRequestId)}/cancel`);
    },

    async getModels(): Promise<ProviderModelInfo[]> {
      const { MODELS } = await import("../models/registry");
      return MODELS.filter((m) => m.provider === "higgsfield").map((m) => ({
        id: m.id,
        label: m.label,
        generationType: m.capabilities.generationType,
      }));
    },
  };
}

/** Build the server-side provider from environment. Throws if misconfigured. */
export function higgsfieldFromEnv(fetchImpl?: typeof fetch): GenerationProvider {
  const credentials = process.env.HF_CREDENTIALS?.trim();
  const keyId = process.env.HIGGSFIELD_API_KEY_ID;
  const keySecret = process.env.HIGGSFIELD_API_KEY_SECRET;
  const baseUrl = process.env.HIGGSFIELD_API_BASE_URL ?? "https://api.higgsfield.ai";
  if (credentials) {
    return createHiggsfieldProvider({ credentials, baseUrl, fetchImpl });
  }
  if (!keyId || !keySecret) throw new Error("Missing HF_CREDENTIALS or Higgsfield API key id/secret");
  return createHiggsfieldProvider({ keyId, keySecret, baseUrl, fetchImpl });
}
