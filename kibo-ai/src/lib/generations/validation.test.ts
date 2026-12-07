import { describe, expect, it } from "vitest";
import { applyBrand, type ApiBrand } from "../api";
import { createGenerationSchema, validateGeneration } from "./validation";

const brand = {
  id: "b1",
  name: "DukaPilot",
  description: null,
  website: null,
  logo_url: null,
  colors: [],
  industry: "Retail tech",
  target_audience: "Shop owners",
  visual_style: "Warm cinematic realism",
  ad_tone: "Bold but trustworthy",
  default_cta: "Shop now",
  created_at: new Date().toISOString(),
} satisfies ApiBrand;

describe("applyBrand", () => {
  it("prepends a context block", () => {
    const out = applyBrand("a shop owner smiling", brand);
    expect(out.startsWith("[Brand: DukaPilot.")).toBe(true);
    expect(out).toContain("a shop owner smiling");
    expect(out).toContain("Warm cinematic realism");
  });

  it("leaves the prompt untouched when the brand is empty", () => {
    const empty = { ...brand, industry: null, target_audience: null, visual_style: null, ad_tone: null, default_cta: null };
    expect(applyBrand("plain idea", empty)).toBe("plain idea");
  });
});

describe("createGenerationSchema", () => {
  it("accepts a minimal valid body with provider default", () => {
    const parsed = createGenerationSchema.safeParse({
      model: "soul-2",
      generationType: "image",
      prompt: "hello",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.provider).toBe("higgsfield");
  });

  it("rejects empty prompts and unknown providers", () => {
    expect(
      createGenerationSchema.safeParse({ model: "soul-2", generationType: "image", prompt: "  " })
        .success,
    ).toBe(false);
    expect(
      createGenerationSchema.safeParse({ provider: "other", model: "soul-2", generationType: "image", prompt: "x" })
        .success,
    ).toBe(false);
  });

  it("accepts the mock provider for testing", () => {
    const parsed = createGenerationSchema.safeParse({
      provider: "mock",
      model: "mock-image",
      generationType: "image",
      prompt: "x",
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts the fal provider for Happy Wan", () => {
    const parsed = createGenerationSchema.safeParse({
      provider: "fal",
      model: "happy-wan",
      generationType: "video",
      prompt: "A cinematic sunset",
    });
    expect(parsed.success).toBe(true);
  });

  it("requires reference video durations for Happy Wan estimates", () => {
    const request = createGenerationSchema.parse({
      provider: "fal",
      model: "happy-wan",
      generationType: "video",
      prompt: "Use this motion reference",
      inputAssets: [{ role: "video", url: "https://example.com/ref.mp4" }],
    });
    expect(() => validateGeneration(request)).toThrow(/readable duration/);
  });

  it("rejects inputs that would otherwise be lost in a different provider workflow", () => {
    const request = createGenerationSchema.parse({
      model: "magi-2",
      generationType: "video",
      inputAssets: [
        { role: "start", url: "https://example.com/start.png" },
        { role: "video", url: "https://example.com/motion.mp4" },
      ],
    });
    expect(() => validateGeneration(request)).toThrow(/either keyframes or reference media/);
  });

  it("rejects fractional output lengths and overlong reference clips", () => {
    const request = createGenerationSchema.parse({
      model: "wan-3",
      generationType: "video",
      prompt: "Pan across the valley",
      settings: { duration: 4.5 },
    });
    expect(() => validateGeneration(request)).toThrow(/whole seconds/);
    request.settings.duration = 4;
    request.inputAssets = [
      { role: "video", url: "https://example.com/first.mp4", durationSeconds: 20 },
      { role: "video", url: "https://example.com/second.mp4", durationSeconds: 11 },
    ];
    expect(() => validateGeneration(request)).toThrow(/total up to 30 seconds/);
  });
});
