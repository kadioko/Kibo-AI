import { describe, expect, it, vi } from "vitest";
import { createFalProvider } from "./fal";
import type { CreateGenerationInput } from "./types";

const input: CreateGenerationInput = {
  model: "happy-wan",
  generationType: "video",
  prompt: "A cinematic sunset",
  settings: { duration: 5, resolution: "480p", aspectRatio: "16:9", generateAudio: true },
};

const requestId = "019a1b2c-3d4e-7f80-9a1b-2c3d4e5f6a7b";

describe("fal Happy Wan provider", () => {
  it("submits to fal's endpoint queue using the server-side key", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      request_id: requestId,
      status: "IN_QUEUE",
      status_url: "https://queue.fal.run/alibaba/happy-wan/requests/job/status",
      cancel_url: "https://queue.fal.run/alibaba/happy-wan/requests/job/cancel",
    }));
    const provider = createFalProvider({ apiKey: "test-key", fetchImpl });

    await expect(provider.createGeneration(input)).resolves.toMatchObject({
      providerRequestId: `alibaba/happy-wan/text-to-video:${requestId}`,
      status: "queued",
    });
    const [url, options] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://queue.fal.run/alibaba/happy-wan/text-to-video");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Key test-key");
    expect(JSON.parse(String(options?.body))).toMatchObject({
      prompt: input.prompt,
      duration: 5,
      resolution: "480p",
      aspect_ratio: "16:9",
      audio: true,
    });
  });

  it("retrieves a completed video from fal's owner/app response URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "COMPLETED" }))
      .mockResolvedValueOnce(Response.json({ video: { url: "https://v3.fal.media/video.mp4" } }));
    const provider = createFalProvider({ apiKey: "test-key", fetchImpl });

    await expect(provider.getGenerationStatus(`reference-to-video:${requestId}`)).resolves.toEqual({
      status: "completed",
      outputUrls: ["https://v3.fal.media/video.mp4"],
    });
    expect(String(fetchImpl.mock.calls[0]?.[0]))
      .toBe(`https://queue.fal.run/alibaba/happy-wan/requests/${requestId}/status`);
    expect(String(fetchImpl.mock.calls[1]?.[0]))
      .toBe(`https://queue.fal.run/alibaba/happy-wan/requests/${requestId}`);
  });

  it("does not submit without FAL_KEY", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const provider = createFalProvider({ fetchImpl });
    await expect(provider.createGeneration(input)).rejects.toThrow(/Missing FAL_KEY/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
