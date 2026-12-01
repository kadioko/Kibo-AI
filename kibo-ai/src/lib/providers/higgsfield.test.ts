import { describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
import { createHiggsfieldProvider, type HiggsfieldSdkClientConfig } from "./higgsfield";
import type { CreateGenerationInput } from "./types";

const input: CreateGenerationInput = {
  model: "minimax-h3-lite",
  generationType: "video",
  prompt: "A slow camera move across a mountain lake",
  settings: { duration: 5 },
};

function providerWith(
  fetchImpl: typeof fetch,
  sdkClientFactory?: (config: HiggsfieldSdkClientConfig) => {
    subscribe: (endpoint: string, options: { input: Record<string, unknown>; withPolling: false }) => Promise<unknown>;
  },
) {
  return createHiggsfieldProvider({
    baseUrl: "https://api.higgsfield.ai",
    keyId: "test-id",
    keySecret: "test-secret",
    fetchImpl,
    sdkClientFactory,
  });
}

describe("Higgsfield quotes and submission", () => {
  it("uses the account quote for the same endpoint and settings", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ usd: "0.100" }));
    const quote = await providerWith(fetchImpl).estimateCost(input);
    expect(quote).toMatchObject({ amountUsd: 0.1, source: "higgsfield" });
    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.higgsfield.ai/estimate/minimax/h3-lite/text-to-video");
    expect(JSON.parse(String(options?.body))).toMatchObject({ duration: 5, resolution: "480P" });
  });

  it("uses MAGI-2's published rate when Higgsfield does not provide an account quote", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(
      { detail: "model_unavailable" }, { status: 403 },
    ));
    const quote = await providerWith(fetchImpl).estimateCost({
      ...input,
      model: "magi-2",
      settings: { duration: 5, aspectRatio: "16:9", resolution: "1080p", generateAudio: true },
    });
    expect(quote).toMatchObject({ amountUsd: 0.4, source: "catalog" });
    expect(quote.pricingNote).toContain("checks account access when submitting");
  });

  it("keeps an SDK submission denial clear about credits and model access", async () => {
    const sdkClientFactory = () => ({
      async subscribe() {
        throw Object.assign(new Error("Not enough credits"), {
          name: "AccountError",
          statusCode: 403,
        });
      },
    });
    await expect(providerWith(vi.fn<typeof fetch>(), sdkClientFactory).createGeneration({
      ...input,
      model: "magi-2",
    })).rejects.toThrow("Check the connected account's credits and model access");
  });

  it("reuses the same idempotency key and payload after an uncertain submission", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("timed out"))
      .mockResolvedValueOnce(Response.json({ request_id: "example-job", status: "queued" }));
    await expect(providerWith(fetchImpl).createGeneration(input))
      .resolves.toMatchObject({ providerRequestId: "example-job" });
    const [first, second] = fetchImpl.mock.calls;
    const firstKey = new Headers(first?.[1]?.headers).get("Idempotency-Key");
    expect(firstKey).toBeTruthy();
    expect(new Headers(second?.[1]?.headers).get("Idempotency-Key")).toBe(firstKey);
    expect(second?.[1]?.body).toBe(first?.[1]?.body);
  });

  it("submits MAGI-2 through the official TypeScript SDK without polling or internal retries", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const configs: HiggsfieldSdkClientConfig[] = [];
    const calls: Array<{ endpoint: string; input: Record<string, unknown>; withPolling: false }> = [];
    let submissions = 0;
    const sdkClientFactory = (config: HiggsfieldSdkClientConfig) => {
      configs.push(config);
      return {
        async subscribe(endpoint: string, options: { input: Record<string, unknown>; withPolling: false }) {
          calls.push({ endpoint, ...options });
          submissions += 1;
          if (submissions === 1) throw new TypeError("timed out after submit");
          return {
            request_id: "magi-job",
            status: "queued",
            status_url: "https://api.higgsfield.ai/requests/magi-job/status",
            cancel_url: "https://api.higgsfield.ai/requests/magi-job/cancel",
          };
        },
      };
    };

    await expect(providerWith(fetchImpl, sdkClientFactory).createGeneration({
      ...input,
      model: "magi-2",
      settings: { duration: 5, aspectRatio: "16:9", resolution: "1080p", generateAudio: true },
    })).resolves.toMatchObject({ providerRequestId: "magi-job", status: "queued" });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      endpoint: "sand/magi-2/text-to-video",
      input: { prompt: input.prompt, duration: 5, resolution: "1080p", aspect_ratio: "16:9", generate_audio: true },
      withPolling: false,
    });
    expect(configs[0]?.maxRetries).toBe(0);
    expect(configs[0]?.headers["Idempotency-Key"]).toBeTruthy();
    expect(configs[1]?.headers["Idempotency-Key"]).toBe(configs[0]?.headers["Idempotency-Key"]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the MAGI-2 submission through the installed SDK using Higgsfield's REST contract", async () => {
    const captured: { value?: { url?: string; authorization?: string; idempotencyKey?: string; body?: unknown } } = {};
    const server = createServer((request, response) => {
      let raw = "";
      request.setEncoding("utf8");
      request.on("data", (chunk: string) => { raw += chunk; });
      request.on("end", () => {
        const idempotencyKey = request.headers["idempotency-key"];
        captured.value = {
          url: request.url,
          authorization: request.headers.authorization,
          idempotencyKey: Array.isArray(idempotencyKey) ? idempotencyKey[0] : idempotencyKey,
          body: JSON.parse(raw),
        };
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({
          request_id: "sdk-magi-job",
          status: "queued",
          status_url: "/requests/sdk-magi-job/status",
          cancel_url: "/requests/sdk-magi-job/cancel",
        }));
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local SDK test server did not bind a port");

    try {
      const provider = createHiggsfieldProvider({
        baseUrl: `http://127.0.0.1:${address.port}`,
        credentials: "sdk-test-id:sdk-test-secret",
      });
      await expect(provider.createGeneration({
        ...input,
        model: "magi-2",
        settings: { duration: 5, aspectRatio: "16:9", resolution: "1080p", generateAudio: true },
      })).resolves.toMatchObject({ providerRequestId: "sdk-magi-job", status: "queued" });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }

    expect(captured.value).toMatchObject({
      url: "/sand/magi-2/text-to-video",
      authorization: "Key sdk-test-id:sdk-test-secret",
      body: {
        prompt: input.prompt,
        duration: 5,
        resolution: "1080p",
        aspect_ratio: "16:9",
        generate_audio: true,
      },
    });
    expect(captured.value?.idempotencyKey).toBeTruthy();
  });
});
