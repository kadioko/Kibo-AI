/**
 * fal.ai provider for Happy Wan.
 *
 * This module is server-side only. fal credentials must never reach the client.
 * Queue URLs use the model owner/app for polling, even when submission uses an
 * endpoint path such as `text-to-video`.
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

const QUEUE_BASE_URL = "https://queue.fal.run";
const HAPPY_WAN_ENDPOINT = /^alibaba\/happy-wan\/(text-to-video|image-to-video|reference-to-video)$/;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type HappyWanMode = "text-to-video" | "image-to-video" | "reference-to-video";

export class FalError extends Error {
  constructor(readonly status: number, readonly body: unknown) {
    super(errorMessage(status, body));
    this.name = "FalError";
  }
}

export interface FalProviderOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  /** Test-only override; production defaults to fal's HTTPS queue API. */
  baseUrl?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function errorMessage(status: number, body: unknown): string {
  const record = asRecord(body);
  for (const key of ["detail", "message", "error"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    const nested = asRecord(value).message;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return `fal request failed (${status})`;
}

function resultError(record: Record<string, unknown>): string | undefined {
  for (const key of ["error", "detail", "message"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    const nested = asRecord(value).message;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return undefined;
}

function requestInfo(value: string): { mode: HappyWanMode; id: string } {
  const separator = value.indexOf(":");
  const mode = value.slice(0, separator) as HappyWanMode;
  const id = value.slice(separator + 1);
  if (
    separator < 0 ||
    !["text-to-video", "image-to-video", "reference-to-video"].includes(mode) ||
    !REQUEST_ID.test(id)
  ) {
    throw new FalError(400, { detail: "Invalid fal request id." });
  }
  return { mode, id };
}

function mapStatus(status: string): GenerationStatusValue {
  switch (status.toUpperCase()) {
    case "IN_PROGRESS":
      return "processing";
    case "COMPLETED":
      return "completed";
    case "IN_QUEUE":
    default:
      return "queued";
  }
}

export function createFalProvider(options: FalProviderOptions = {}): GenerationProvider {
  const apiKey = options.apiKey?.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? QUEUE_BASE_URL).replace(/\/$/, "");

  async function send(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: Record<string, unknown>,
  ): Promise<unknown> {
    if (!apiKey) throw new FalError(503, { detail: "Missing FAL_KEY. Add the server-side fal.ai API key to enable Happy Wan." });
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Key ${apiKey}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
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
    if (!response.ok) throw new FalError(response.status, payload);
    return payload;
  }

  return {
    id: "fal",

    async estimateCost(input: CreateGenerationInput): Promise<CostEstimate> {
      const { estimateModelCost } = await import("../models/registry");
      return estimateModelCost(input);
    },

    async createGeneration(input: CreateGenerationInput): Promise<QueuedGeneration> {
      const { buildPlatformBody } = await import("../models/registry");
      const { endpoint, body } = buildPlatformBody(input);
      const match = endpoint.match(HAPPY_WAN_ENDPOINT);
      if (!match) throw new FalError(400, { detail: "Unsupported fal model endpoint." });

      // Do not retry an ambiguous POST: fal does not document an idempotency
      // key for Model API queue submissions, and replaying can buy a second job.
      const data = asRecord(await send("POST", `/${endpoint}`, body));
      const requestId = typeof data.request_id === "string" ? data.request_id : "";
      if (!REQUEST_ID.test(requestId)) {
        throw new FalError(502, { detail: "fal submission response did not include a valid request_id." });
      }
      return {
        providerRequestId: `${match[1]}:${requestId}`,
        status: mapStatus(typeof data.status === "string" ? data.status : "IN_QUEUE"),
        statusUrl: typeof data.status_url === "string" ? data.status_url : undefined,
        cancelUrl: typeof data.cancel_url === "string" ? data.cancel_url : undefined,
      };
    },

    async getGenerationStatus(providerRequestId: string): Promise<ProviderGenerationStatus> {
      const { id } = requestInfo(providerRequestId);
      const root = "/alibaba/happy-wan";
      const statusData = asRecord(await send("GET", `${root}/requests/${id}/status`));
      const rawStatus = typeof statusData.status === "string" ? statusData.status : "IN_QUEUE";
      const status = mapStatus(rawStatus);
      if (status !== "completed") return { status, outputUrls: [] };

      const errorType = typeof statusData.error_type === "string" ? statusData.error_type : "";
      const statusError = resultError(statusData);
      if (errorType.toLowerCase().includes("cancel")) {
        return { status: "cancelled", outputUrls: [], error: statusError ?? "Generation cancelled." };
      }
      if (statusError) return { status: "failed", outputUrls: [], error: statusError };

      const output = asRecord(await send("GET", `${root}/requests/${id}`));
      const videoUrl = asRecord(output.video).url;
      if (typeof videoUrl !== "string" || !/^https:\/\//i.test(videoUrl)) {
        return {
          status: "failed",
          outputUrls: [],
          error: resultError(output) ?? "fal completed the request without a video URL.",
        };
      }
      return { status: "completed", outputUrls: [videoUrl] };
    },

    async cancelGeneration(providerRequestId: string): Promise<void> {
      const { id } = requestInfo(providerRequestId);
      await send("PUT", `/alibaba/happy-wan/requests/${id}/cancel`);
    },

    async getModels(): Promise<ProviderModelInfo[]> {
      const { MODELS } = await import("../models/registry");
      return MODELS.filter((model) => model.provider === "fal").map((model) => ({
        id: model.id,
        label: model.label,
        generationType: model.capabilities.generationType,
      }));
    },
  };
}

export function falFromEnv(fetchImpl?: typeof fetch): GenerationProvider {
  return createFalProvider({ apiKey: process.env.FAL_KEY, fetchImpl });
}
