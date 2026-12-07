import { describe, expect, it } from "vitest";
import {
  buildPlatformBody,
  estimateModelCost,
  getModel,
  parseSettings,
} from "./registry";

describe("parseSettings", () => {
  it("fills defaults and drops unknown keys", () => {
    const parsed = parseSettings(getModel("soul-2"), { aspectRatio: "16:9", bogus: 1 });
    expect(parsed).toEqual({
      aspectRatio: "16:9",
      resolution: "720p",
      batchSize: "1",
      enhancePrompt: true,
    });
  });

  it("rejects out-of-allow-list enums", () => {
    const parsed = parseSettings(getModel("kling-3-pro"), { aspectRatio: "4:3" });
    expect(parsed.aspectRatio).toBe("16:9");
  });

  it("omits optional integers when empty (random seed)", () => {
    const parsed = parseSettings(getModel("soul-2"), { seed: "" });
    expect("seed" in parsed).toBe(false);
  });

  it("clamps integers to range", () => {
    const parsed = parseSettings(getModel("soul-2"), { seed: 42 });
    expect(parsed.seed).toBe(42);
    const bad = parseSettings(getModel("soul-2"), { seed: 9_999_999 });
    expect("seed" in bad).toBe(false);
  });
});

describe("buildPlatformBody", () => {
  it("sends soul batch_size as an integer", () => {
    const { endpoint, body } = buildPlatformBody({
      model: "soul-2",
      generationType: "image",
      prompt: "a portrait",
      settings: { batchSize: "4" },
    });
    expect(endpoint).toBe("higgsfield-ai/soul/v2/standard");
    expect(body.batch_size).toBe(4);
  });

  it("never sends negative_prompt (no verified model supports it)", () => {
    const { body } = buildPlatformBody({
      model: "soul-2",
      generationType: "image",
      prompt: "a portrait",
      negativePrompt: "blurry",
      settings: {},
    });
    expect("negative_prompt" in body).toBe(false);
  });

  it("sends kling sound as on/off strings", () => {
    const { body } = buildPlatformBody({
      model: "kling-3-pro",
      generationType: "video",
      prompt: "a pavilion",
      settings: { sound: true },
    });
    expect(body.sound).toBe("on");
  });

  it("picks the image endpoint when a start frame is attached", () => {
    const { endpoint, body } = buildPlatformBody({
      model: "kling-3-pro",
      generationType: "video",
      prompt: "animate this",
      inputAssets: [{ url: "https://example.com/frame.png", role: "start" }],
      settings: {},
    });
    expect(endpoint).toBe("kling-video/v3.0/pro/image-to-video");
    expect(body.image_url).toBe("https://example.com/frame.png");
  });

  it("sends all three MAGI-2 reference types and retains a zero seed", () => {
    const { endpoint, body } = buildPlatformBody({
      model: "magi-2",
      generationType: "video",
      prompt: "",
      inputAssets: [
        { role: "reference", url: "https://example.com/look.png" },
        { role: "video", url: "https://example.com/motion.mp4" },
        { role: "audio", url: "https://example.com/sound.wav" },
      ],
      settings: { duration: 30, aspectRatio: "9:16", generateAudio: false, seed: 0 },
    });
    expect(endpoint).toBe("sand/magi-2/reference-to-video");
    expect(body).toEqual({
      image_urls: ["https://example.com/look.png"],
      video_urls: ["https://example.com/motion.mp4"],
      audio_urls: ["https://example.com/sound.wav"],
      duration: 30,
      resolution: "1080p",
      aspect_ratio: "9:16",
      generate_audio: false,
      seed: 0,
    });
  });

  it("builds Happy Wan text requests with the fal parameter names", () => {
    const { endpoint, body } = buildPlatformBody({
      model: "happy-wan",
      generationType: "video",
      prompt: "A cinematic sunset",
      settings: { duration: 5, resolution: "480p", aspectRatio: "16:9", generateAudio: true },
    });
    expect(endpoint).toBe("alibaba/happy-wan/text-to-video");
    expect(body).toEqual({
      prompt: "A cinematic sunset",
      aspect_ratio: "16:9",
      resolution: "480p",
      duration: 5,
      audio: true,
    });
  });

  it("routes Happy Wan keyframes and mixed references to their matching endpoints", () => {
    const frame = buildPlatformBody({
      model: "happy-wan",
      generationType: "video",
      prompt: "Animate the scene",
      inputAssets: [
        { role: "start", url: "https://example.com/start.png" },
        { role: "end", url: "https://example.com/end.png" },
      ],
      settings: { duration: 5 },
    });
    expect(frame.endpoint).toBe("alibaba/happy-wan/image-to-video");
    expect(frame.body).toMatchObject({
      start_image_url: "https://example.com/start.png",
      end_image_url: "https://example.com/end.png",
    });

    const endOnly = buildPlatformBody({
      model: "happy-wan",
      generationType: "video",
      prompt: "End on this composition",
      inputAssets: [{ role: "end", url: "https://example.com/end.png" }],
      settings: { duration: 5 },
    });
    expect(endOnly.endpoint).toBe("alibaba/happy-wan/image-to-video");
    expect(endOnly.body.end_image_url).toBe("https://example.com/end.png");

    const references = buildPlatformBody({
      model: "happy-wan",
      generationType: "video",
      prompt: "Use all the references",
      inputAssets: [
        { role: "reference", url: "https://example.com/look.png" },
        { role: "video", url: "https://example.com/motion.mp4", durationSeconds: 5 },
        { role: "audio", url: "https://example.com/sound.wav", durationSeconds: 4 },
      ],
      settings: { duration: 5 },
    });
    expect(references.endpoint).toBe("alibaba/happy-wan/reference-to-video");
    expect(references.body).toMatchObject({
      reference_image_urls: ["https://example.com/look.png"],
      reference_video_urls: ["https://example.com/motion.mp4"],
      reference_audio_urls: ["https://example.com/sound.wav"],
    });
  });

  it("routes a MiniMax last frame without a start frame to image-to-video", () => {
    const { endpoint, body } = buildPlatformBody({
      model: "minimax-h3-lite",
      generationType: "video",
      prompt: "Push in to this composition",
      inputAssets: [{ role: "end", url: "https://example.com/end.png" }],
      settings: { duration: 7, resolution: "768P" },
    });
    expect(endpoint).toBe("minimax/h3-lite/image-to-video");
    expect(body).toMatchObject({ end_image_url: "https://example.com/end.png", duration: 7, resolution: "768P" });
    expect(body).not.toHaveProperty("image_url");
  });

  it("throws for unknown models", () => {
    expect(() =>
      buildPlatformBody({ model: "nope", generationType: "image", prompt: "x", settings: {} }),
    ).toThrow();
  });
});

describe("estimateModelCost", () => {
  it("prices soul-2 batch of 4 at 4x list", () => {
    const estimate = estimateModelCost({
      model: "soul-2",
      generationType: "image",
      prompt: "x",
      settings: { batchSize: "4" },
    });
    expect(estimate.amountUsd).toBeCloseTo(0.0128, 4);
    expect(estimate.breakdown).toContain("4 images");
  });

  it("prices kling-3-pro 5s at the current public Pro rate", () => {
    const estimate = estimateModelCost({
      model: "kling-3-pro",
      generationType: "video",
      prompt: "x",
      settings: { duration: "5" },
    });
    expect(estimate.amountUsd).toBeCloseTo(0.42, 4);
    expect(estimate.pricingAsOf).toBe("2026-09-20");
  });

  it("does not invent an audio surcharge when sound is included in the catalog rate", () => {
    const silent = estimateModelCost({
      model: "kling-3-std",
      generationType: "video",
      prompt: "x",
      settings: { duration: "5" },
    });
    const withSound = estimateModelCost({
      model: "kling-3-std",
      generationType: "video",
      prompt: "x",
      settings: { duration: "5", sound: true },
    });
    expect(withSound.amountUsd).toBe(silent.amountUsd);
  });

  it("uses resolution-specific image rates", () => {
    const estimate = estimateModelCost({
      model: "qwen-image",
      generationType: "image",
      prompt: "x",
      settings: { resolution: "2k" },
    });
    expect(estimate.amountUsd).toBe(0.075);
    expect(estimate.breakdown).toContain("2k");
  });

  it("prices Wan 3.0 keyframes at the base rate and video references at the video tier", () => {
    const text = estimateModelCost({
      model: "wan-3",
      generationType: "video",
      prompt: "x",
      settings: { duration: "5", resolution: "720p" },
    });
    const image = estimateModelCost({
      model: "wan-3",
      generationType: "video",
      prompt: "x",
      inputAssets: [{ role: "start", url: "https://example.com/frame.png" }],
      settings: { duration: "5", resolution: "720p" },
    });
    const video = estimateModelCost({
      model: "wan-3",
      generationType: "video",
      prompt: "x",
      inputAssets: [{ role: "video", url: "https://example.com/clip.mp4", durationSeconds: 10 }],
      settings: { duration: 5, resolution: "720p" },
    });
    expect(text.amountUsd).toBe(0.375);
    expect(image.amountUsd).toBe(0.375);
    expect(video.amountUsd).toBe(0.7465);
  });

  it("adds Happy Wan reference-video seconds to the output estimate", () => {
    const text = estimateModelCost({
      model: "happy-wan",
      generationType: "video",
      prompt: "x",
      settings: { duration: 5, resolution: "480p" },
    });
    const referenceVideo = estimateModelCost({
      model: "happy-wan",
      generationType: "video",
      prompt: "x",
      inputAssets: [{ role: "video", url: "https://example.com/ref.mp4", durationSeconds: 5 }],
      settings: { duration: 5, resolution: "480p" },
    });
    expect(text.amountUsd).toBe(0.25);
    expect(referenceVideo.amountUsd).toBe(0.5);
    expect(referenceVideo.breakdown).toContain("5s reference video");
  });

  it("lists free mock models for testing", () => {
    const mockImage = getModel("mock-image");
    expect(mockImage.provider).toBe("mock");
    const estimate = estimateModelCost({
      model: "mock-video",
      generationType: "video",
      prompt: "x",
      settings: { duration: "5" },
    });
    expect(estimate.amountUsd).toBe(0);
  });
});
