import { describe, expect, it, vi } from "vitest";
import { createHiggsfieldProvider } from "./higgsfield";
import type { CreateGenerationInput } from "./types";

const input: CreateGenerationInput = {
  model: "minimax-h3-lite",
  generationType: "video",
  prompt: "A slow camera move across a mountain lake",
  settings: { duration: 5 },
};

function providerWith(fetchImpl: typeof fetch) {
  return createHiggsfieldProvider({
    baseUrl: "https://api.higgsfield.ai",
    keyId: "test-id",
    keySecret: "test-secret",
    fetchImpl,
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

  it("does not turn account access denial into a valid quote", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json(
      { detail: "model_unavailable" }, { status: 403 },
    ));
    await expect(providerWith(fetchImpl).estimateCost({ ...input, model: "magi-2" }))
      .rejects.toMatchObject({ status: 403 });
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
});
