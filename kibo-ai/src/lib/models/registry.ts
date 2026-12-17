/**
 * Kibo AI model registry — the single source of truth for models.
 *
 * Legacy model pricing was reconciled 2026-09-20. Recently added models carry
 * their own pricingAsOf date. These rates cover endpoints where Higgsfield
 * returns a pricing formula instead of a numeric quote.
 *
 * Verified = endpoint + params + price seen in official docs.
 * "verify"  = carried over, reconcile in console.higgsfield.ai before relying
 *             on it for billing-sensitive flows.
 */
import type { CostEstimate, CreateGenerationInput } from "../providers/types";
import { selectVideoMode } from "./media";
import type {
  ImagePricing,
  MediaRole,
  ModelDefinition,
  ModelEndpoints,
  VideoPricing,
} from "./types";

const RATIOS_IMAGE = ["1:1", "3:4", "4:3", "9:16", "16:9"] as const;
const RATIOS_VIDEO = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const;

export const PRICING_AS_OF = "2026-09-20";
export const PRICING_NOTE =
  "Catalog-based estimate. Higgsfield does not return the exact invoice charge in generation status; discounts or adjustments may differ.";

function imageModel(
  def: Omit<ModelDefinition, "capabilities"> & {
    capabilities?: Partial<ModelDefinition["capabilities"]>;
  },
): ModelDefinition {
  return {
    ...def,
    capabilities: {
      generationType: "image",
      textToVideo: false,
      imageToVideo: false,
      videoToVideo: false,
      maxReferences: 0,
      aspectRatios: RATIOS_IMAGE,
      resolutions: ["720p", "1080p"],
      durations: [],
      audioSupport: false,
      negativePrompt: false,
      seed: true,
      outputs: [1],
      ...def.capabilities,
    },
  };
}

function videoModel(
  def: Omit<ModelDefinition, "capabilities"> & {
    capabilities?: Partial<ModelDefinition["capabilities"]>;
  },
): ModelDefinition {
  return {
    ...def,
    capabilities: {
      generationType: "video",
      textToVideo: true,
      imageToVideo: false,
      videoToVideo: false,
      maxReferences: 0,
      aspectRatios: RATIOS_VIDEO,
      resolutions: ["720p", "1080p"],
      durations: [5, 10],
      audioSupport: false,
      negativePrompt: false,
      seed: false,
      outputs: [1],
      ...def.capabilities,
    },
  };
}

export const MODELS: readonly ModelDefinition[] = [
  // Verified: docs.higgsfield.ai/docs/models/soul-2/generate.md —
  // endpoint, aspect_ratio, resolution, integer batch_size, enhance_prompt,
  // seed 1–1000000, $0.0032/image list rate. No negative_prompt param.
  imageModel({
    id: "soul-2",
    provider: "higgsfield",
    label: "Soul 2",
    blurb: "Higgsfield's flagship photoreal image model",
    mediaRoles: {},
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["9:16", "16:9", "4:3", "3:4", "1:1", "2:3", "3:2"],
        default: "4:3",
      },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      batchSize: { type: "enum", values: ["1", "4"], default: "1" },
      enhancePrompt: { type: "boolean", default: true },
      seed: { type: "integer", min: 1, max: 1000000, optional: true },
    },
    endpoints: { text: "higgsfield-ai/soul/v2/standard" },
    countParam: { bodyKey: "batch_size" },
    pricing: {
      perImageUsd: 0.0032,
      perImageByResolution: { "720p": 0.0032, "1080p": 0.0057 },
    },
    capabilities: { outputs: [1, 4], seed: true },
  }),
  // Verified: docs.higgsfield.ai/docs/models/soul-cinema/generate.md —
  // same schema as Soul 2. Soul Cinema is a Soul 2 mode, not the legacy Soul
  // Standard model ($0.0938/image), which was previously used here by mistake.
  imageModel({
    id: "soul-cinema",
    provider: "higgsfield",
    label: "Soul Cinema",
    blurb: "Cinematic stills with filmic light",
    mediaRoles: {},
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["9:16", "16:9", "4:3", "3:4", "1:1", "2:3", "3:2"],
        default: "16:9",
      },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      batchSize: { type: "enum", values: ["1", "4"], default: "1" },
      enhancePrompt: { type: "boolean", default: true },
      seed: { type: "integer", min: 1, max: 1000000, optional: true },
    },
    endpoints: { text: "higgsfield-ai/soul/cinema" },
    countParam: { bodyKey: "batch_size" },
    pricing: {
      perImageUsd: 0.0032,
      perImageByResolution: { "720p": 0.0032, "1080p": 0.0057 },
    },
    capabilities: { outputs: [1, 4], seed: true },
  }),
  // Endpoints + price unverified (verify).
  imageModel({
    id: "flux",
    provider: "higgsfield",
    label: "Flux",
    blurb: "Open-weight quality, fast text-to-image",
    mediaRoles: { reference: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_IMAGE, default: "1:1" },
      numImages: { type: "range", min: 1, max: 4, default: 1 },
    },
    endpoints: {
      text: "flux/text-to-image",
      reference: "flux/reference-to-image",
    },
    pricing: { perImageUsd: 0.04 },
    capabilities: { maxReferences: 1, outputs: [1, 2, 3, 4] },
  }),
  // Ideogram 4 public catalog rate. The Kibo id stays stable for saved runs.
  imageModel({
    id: "ideogram",
    provider: "higgsfield",
    label: "Ideogram",
    blurb: "Best-in-class typography and posters",
    mediaRoles: { reference: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_IMAGE, default: "1:1" },
      renderingSpeed: {
        type: "enum",
        values: ["DEFAULT", "TURBO", "QUALITY"],
        default: "DEFAULT",
      },
    },
    endpoints: {
      text: "ideogram/v4.0",
      reference: "ideogram/v4.0",
    },
    pricing: { perImageUsd: 0.03 },
    capabilities: { maxReferences: 1 },
  }),
  // Verified: docs.higgsfield.ai/docs/models/recraft-v4-1-pro/generate.md —
  // endpoint recraft/v4.1/pro/text-to-image, fixed 2k resolution, aspect
  // allow-list, output_format, colors/background (not yet exposed in UI).
  // Recraft V4.1 Pro is fixed at 2k and costs $0.21/image. The $0.035
  // catalog entry is the non-Pro 1k endpoint. No negative_prompt param.
  imageModel({
    id: "recraft",
    provider: "higgsfield",
    label: "Recraft",
    blurb: "Design-forward 2K imagery and brand art",
    mediaRoles: {},
    settings: {
      aspectRatio: {
        type: "enum",
        values: [
          "1:1", "2:1", "1:2", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5",
          "6:10", "14:10", "10:14", "16:9", "9:16",
        ],
        default: "1:1",
      },
      resolution: { type: "enum", values: ["2k"], default: "2k" },
      outputFormat: { type: "enum", values: ["png", "jpg", "webp"], default: "jpg" },
    },
    endpoints: { text: "recraft/v4.1/pro/text-to-image" },
    pricing: { perImageUsd: 0.21, perImageByResolution: { "2k": 0.21 } },
  }),
  // Qwen Image 3 public catalog rates: 1k $0.04, 2k $0.075.
  imageModel({
    id: "qwen-image",
    provider: "higgsfield",
    label: "Qwen Image",
    blurb: "Strong instruction following and edits",
    mediaRoles: { reference: 4 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_IMAGE, default: "1:1" },
      resolution: { type: "enum", values: ["1k", "2k"], default: "1k" },
    },
    endpoints: {
      text: "alibaba/qwen-image-3/text-to-image",
      reference: "alibaba/qwen-image-3/edit",
    },
    pricing: {
      perImageUsd: 0.04,
      perImageByResolution: { "1k": 0.04, "2k": 0.075 },
    },
    capabilities: { maxReferences: 4 },
  }),
  // Verified against Higgsfield's model API reference on 2026-12-01.
  // Use Wan or MAGI for video refs, whose prices can be calculated from
  // output duration. H3 video refs are billed after provider preprocessing.
  videoModel({
    id: "minimax-h3-lite",
    provider: "higgsfield",
    label: "MiniMax H3 Lite",
    blurb: "Lowest-cost drafts · 480P or 768P",
    pricingAsOf: "2026-12-01",
    mediaRoles: { start: 1, end: 1, reference: 9, audio: 3 },
    promptMaxLength: 7000,
    videoInputs: { endFrameWithoutStart: true },
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        default: "16:9",
      },
      resolution: { type: "enum", values: ["480P", "768P"], default: "480P" },
      duration: { type: "range", min: 4, max: 15, default: 5 },
    },
    endpoints: {
      text: "minimax/h3-lite/text-to-video",
      image: "minimax/h3-lite/image-to-video",
      endFrameParam: "end_image_url",
      reference: "minimax/h3-lite/reference-to-video",
    },
    pricing: {
      perSecondUsd: 0.025,
      perSecondByResolution: { "480P": 0.025, "768P": 0.04 },
      extraReferenceImageUsd: { included: 5, each: 0.02 },
    },
    capabilities: {
      imageToVideo: true,
      maxReferences: 9,
      aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      resolutions: ["480P", "768P"],
      durations: Array.from({ length: 12 }, (_, index) => index + 4),
    },
  }),
  // Latest MAGI model listed by Higgsfield as of 2026-12-01. Audio is included
  // in the flat $0.08/output-second rate for text, image and reference modes.
  videoModel({
    id: "magi-2",
    provider: "higgsfield",
    label: "MAGI-2",
    blurb: "1080p with audio · $0.08/s · account access checked at quote",
    pricingAsOf: "2026-12-01",
    mediaRoles: { start: 1, end: 1, reference: 10, video: 5, audio: 5 },
    promptMaxLength: 15000,
    videoInputs: {
      optionalMediaPrompt: true,
      videoSeconds: { min: 2, total: 30 },
      audioSeconds: { min: 2, total: 30 },
    },
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        default: "16:9",
      },
      resolution: { type: "enum", values: ["1080p"], default: "1080p" },
      duration: { type: "range", min: 4, max: 30, default: 5 },
      generateAudio: { type: "boolean", default: true },
      seed: { type: "integer", min: 0, max: 4294967295, optional: true },
    },
    endpoints: {
      text: "sand/magi-2/text-to-video",
      image: "sand/magi-2/image-to-video",
      endFrameParam: "end_image_url",
      reference: "sand/magi-2/reference-to-video",
    },
    pricing: { perSecondUsd: 0.08, perSecondByResolution: { "1080p": 0.08 } },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 10,
      aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      resolutions: ["1080p"],
      durations: Array.from({ length: 27 }, (_, index) => index + 4),
      audioSupport: true,
      seed: true,
    },
  }),
  // Public catalog range is token-metered: $0.144–$0.3236/s at 480p–720p.
  // Use the published resolution bounds so the estimate never invents a
  // separate audio surcharge (audio is part of the documented request).
  videoModel({
    id: "seedance-2.5",
    provider: "higgsfield",
    label: "Seedance 2.5",
    blurb: "Frontier motion with native audio",
    mediaRoles: { start: 1, end: 1, reference: 4, video: 2, audio: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      resolution: { type: "enum", values: ["480p", "720p"], default: "720p" },
      duration: { type: "enum", values: ["5", "10"], default: "5" },
      generateAudio: { type: "boolean", default: true },
    },
    endpoints: {
      text: "bytedance/seedance-2.5/text-to-video",
      image: "bytedance/seedance-2.5/image-to-video",
      reference: "bytedance/seedance-2.5/reference-to-video",
    },
    pricing: {
      perSecondUsd: 0.144,
      perSecondByResolution: { "480p": 0.144, "720p": 0.3236 },
    },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 4,
      durations: [5, 10],
      audioSupport: true,
      seed: true,
    },
  }),
  // Seedance 2.0 is token-metered. 720p/1080p values scale the published
  // 480p rate by output pixel area; the 4K tier uses a different token rate.
  videoModel({
    id: "seedance-2.0-fast",
    provider: "higgsfield",
    label: "Seedance 2.0 Fast",
    blurb: "Fast drafts with native audio",
    mediaRoles: { start: 1, end: 1, reference: 4, video: 2, audio: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      duration: { type: "enum", values: ["5", "10"], default: "5" },
      generateAudio: { type: "boolean", default: true },
    },
    endpoints: {
      text: "bytedance/seedance-2.0/fast/text-to-video",
      image: "bytedance/seedance-2.0/fast/image-to-video",
      reference: "bytedance/seedance-2.0/fast/reference-to-video",
    },
    pricing: {
      perSecondUsd: 0.2216,
      perSecondByResolution: { "720p": 0.2216, "1080p": 0.4987 },
    },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 4,
      durations: [5, 10],
      audioSupport: true,
    },
  }),
  // Current public Turbo rates: $0.056/s at 720p and $0.07/s at 1080p.
  // Aspect allow-list is 16:9/9:16/1:1 — sending anything else 400s.
  videoModel({
    id: "kling-3-turbo",
    provider: "higgsfield",
    label: "Kling 3 Turbo",
    blurb: "Fast, high-fidelity short clips",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      duration: { type: "enum", values: ["5", "10"], default: "5" },
    },
    endpoints: {
      text: "kling-video/v3.0-turbo/text-to-video",
      image: "kling-video/v3.0-turbo/image-to-video",
    },
    pricing: {
      perSecondUsd: 0.056,
      perSecondByResolution: { "720p": 0.056, "1080p": 0.07 },
    },
    capabilities: { imageToVideo: true, durations: [5, 10] },
  }),
  // Current public standard rate: $0.042/s text-to-video and up to $0.063/s
  // image-to-video. `sound` is included and sent as "on"/"off".
  videoModel({
    id: "kling-3-std",
    provider: "higgsfield",
    label: "Kling 3 Standard",
    blurb: "Balanced quality with sound and multi-shot",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
      duration: { type: "enum", values: ["5", "10"], default: "5" },
      sound: { type: "boolean", default: false },
      cfgScale: { type: "range", min: 0, max: 1, default: 0.5, step: 0.1 },
      multiShots: { type: "boolean", default: false },
    },
    endpoints: {
      text: "kling-video/v3.0/std/text-to-video",
      image: "kling-video/v3.0/std/image-to-video",
    },
    pricing: {
      perSecondUsd: 0.042,
      imageInputPerSecondByResolution: { default: 0.063 },
    },
    capabilities: { imageToVideo: true, durations: [5, 10], audioSupport: true },
  }),
  // Verified: docs.higgsfield.ai/docs/models/kling-3/pro-text-to-video.md —
  // endpoint, duration 3–15s, sound on/off, cfg_scale 0–1, multi_shots,
  // aspect 16:9/9:16/1:1. Current displayed Pro rate is $0.084/s for
  // supported 3–15 second clips; sound is included in that rate.
  videoModel({
    id: "kling-3-pro",
    provider: "higgsfield",
    label: "Kling 3 Pro",
    blurb: "Top-tier realism for hero shots",
    mediaRoles: { start: 1, end: 1 },
    settings: {
      aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
      duration: { type: "enum", values: ["3", "5", "10", "15"], default: "5" },
      sound: { type: "boolean", default: true },
      cfgScale: { type: "range", min: 0, max: 1, default: 0.5, step: 0.05 },
      multiShots: { type: "boolean", default: false },
    },
    endpoints: {
      text: "kling-video/v3.0/pro/text-to-video",
      image: "kling-video/v3.0/pro/image-to-video",
    },
    pricing: { perSecondUsd: 0.084 },
    capabilities: { imageToVideo: true, durations: [3, 5, 10, 15], audioSupport: true },
  }),
  // Rates from the authenticated estimate endpoint on 2026-12-01.
  // Reference video changes the output rate. Input seconds are not billed.
  videoModel({
    id: "wan-3",
    provider: "higgsfield",
    label: "Wan 3.0",
    blurb: "Mix images, motion clips and audio · up to 30 seconds",
    pricingAsOf: "2026-12-01",
    mediaRoles: { start: 1, end: 1, reference: 5, video: 5, audio: 5 },
    videoInputs: { videoSeconds: { min: 1, total: 30 }, audioSeconds: { min: 0, total: 30 } },
    settings: {
      aspectRatio: { type: "enum", values: [...RATIOS_VIDEO, "adaptive"], default: "16:9" },
      resolution: { type: "enum", values: ["480p", "720p", "1080p"], default: "480p" },
      duration: { type: "range", min: 2, max: 30, default: 5 },
      generateAudio: { type: "boolean", default: true },
      enableThinking: { type: "boolean", default: false },
      seed: { type: "integer", min: 0, max: 2147483647, optional: true },
    },
    endpoints: {
      text: "alibaba/wan-3.0/text-to-video",
      image: "alibaba/wan-3.0/image-to-video",
      endFrameParam: "end_image_url",
      reference: "alibaba/wan-3.0/reference-to-video",
    },
    pricing: {
      perSecondUsd: 0.0375,
      perSecondByResolution: { "480p": 0.0375, "720p": 0.075, "1080p": 0.15 },
      videoInputPerSecondByResolution: { "480p": 0.0747, "720p": 0.1493, "1080p": 0.3011 },
    },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 5,
      aspectRatios: [...RATIOS_VIDEO, "adaptive"],
      resolutions: ["480p", "720p", "1080p"],
      durations: Array.from({ length: 29 }, (_, index) => index + 2),
      audioSupport: true,
      seed: true,
    },
  }),
  // Happy Wan is officially served through fal, not the Higgsfield catalog.
  // Reference-video seconds are billed separately from output-video seconds.
  videoModel({
    id: "happy-wan",
    provider: "fal",
    label: "Happy Wan",
    blurb: "Text, image and mixed references · 480p from $0.05/s",
    pricingAsOf: "2026-12-07",
    pricingNote: "fal list pricing. Reference-video seconds are added to output-video seconds; Kibo shows the documented estimate, not a final invoice amount.",
    mediaRoles: { start: 1, end: 1, reference: 50, video: 10, audio: 10 },
    promptMaxLength: 20000,
    videoInputs: {
      optionalMediaPrompt: true,
      endFrameWithoutStart: true,
      videoSeconds: { min: 2, total: 45, requireDuration: true },
      audioSeconds: { min: 2, total: 45, requireDuration: true },
    },
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        default: "adaptive",
      },
      resolution: { type: "enum", values: ["480p", "720p", "1080p"], default: "480p" },
      duration: { type: "range", min: 2, max: 45, default: 5 },
      generateAudio: { type: "boolean", default: true },
    },
    endpoints: {
      text: "alibaba/happy-wan/text-to-video",
      image: "alibaba/happy-wan/image-to-video",
      imageParam: "start_image_url",
      endFrameParam: "end_image_url",
      reference: "alibaba/happy-wan/reference-to-video",
      referenceImageParam: "reference_image_urls",
      referenceVideoParam: "reference_video_urls",
      referenceAudioParam: "reference_audio_urls",
      settingParams: { generateAudio: "audio" },
    },
    pricing: {
      perSecondUsd: 0.05,
      perSecondByResolution: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
      videoReferenceInputPerSecondByResolution: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
    },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 50,
      aspectRatios: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      resolutions: ["480p", "720p", "1080p"],
      durations: Array.from({ length: 44 }, (_, index) => index + 2),
      audioSupport: true,
    },
  }),
  // Muse Video 2 on fal. Text, image and reference modes are billed at
  // $0.08/output-second; edit and continuation also bill input-video seconds.
  videoModel({
    id: "muse-video-2",
    provider: "fal",
    label: "Muse Video 2",
    blurb: "Native audio · 720p · from $0.08/s",
    pricingAsOf: "2026-12-17",
    pricingNote: "fal list pricing checked 2026-12-17. Text, image and reference modes cost $0.08 per output second. Video editing and continuation also cost $0.08 per input-video second.",
    mediaRoles: { start: 1, reference: 20, video: 5, previous: 1, audio: 5 },
    promptMaxLength: 10000,
    videoInputs: {
      continueVideo: true,
      videoSeconds: { min: 4, total: 30, requireDuration: true },
      audioSeconds: { min: 0, total: 30, requireDuration: true },
    },
    settings: {
      aspectRatio: {
        type: "enum",
        values: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
        default: "16:9",
      },
      resolution: { type: "enum", values: ["720p"], default: "720p" },
      duration: { type: "range", min: 4, max: 30, default: 5 },
    },
    endpoints: {
      text: "meta/muse-video-2/text-to-video",
      image: "meta/muse-video-2/image-to-video",
      imageParam: "image_url",
      reference: "meta/muse-video-2/reference-to-video",
      referenceImageParam: "reference_image_urls",
      referenceVideoParam: "video_urls",
      referenceAudioParam: "reference_audio_urls",
      continuation: "meta/muse-video-2/continue-video",
      videoEdit: "meta/muse-video-2/video-to-video",
    },
    pricing: {
      perSecondUsd: 0.08,
      perSecondByResolution: { "720p": 0.08 },
      videoInputPerSecondByResolution: { "720p": 0.08 },
      videoReferenceInputPerSecondByResolution: { "720p": 0.08 },
    },
    capabilities: {
      imageToVideo: true,
      videoToVideo: true,
      maxReferences: 20,
      aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      resolutions: ["720p"],
      durations: Array.from({ length: 27 }, (_, index) => index + 4),
      audioSupport: true,
    },
  }),
  // Current public LTX 2.5 Pro rates: 720p $0.12/s, 1080p $0.17/s.
  videoModel({
    id: "ltx-2.5-pro",
    provider: "higgsfield",
    label: "LTX 2.5 Pro",
    blurb: "Precise control with audio option",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      duration: { type: "range", min: 6, max: 10, default: 6 },
      generateAudio: { type: "boolean", default: false },
    },
    endpoints: {
      text: "lightricks/ltx-2.5/text-to-video/pro",
      image: "lightricks/ltx-2.5/image-to-video/pro",
    },
    pricing: {
      perSecondUsd: 0.12,
      perSecondByResolution: { "720p": 0.12, "1080p": 0.17 },
    },
    capabilities: { imageToVideo: true, durations: [6, 7, 8, 9, 10], audioSupport: true },
  }),
  // MiniMax Hailuo 2.3 Standard: $0.0467/s for 6s and $0.056/s for 10s.
  videoModel({
    id: "minimax-hailuo",
    provider: "higgsfield",
    label: "MiniMax Hailuo",
    blurb: "Expressive characters and motion",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      duration: { type: "enum", values: ["6", "10"], default: "6" },
    },
    endpoints: {
      text: "minimax/hailuo-2.3/standard/text-to-video",
      image: "minimax/hailuo-2.3/standard/image-to-video",
    },
    pricing: {
      perSecondUsd: 0.0467,
      perSecondByDuration: { "6": 0.0467, "10": 0.056 },
    },
    capabilities: { imageToVideo: true, durations: [6, 10] },
  }),
  // PixVerse 6 current displayed rates: $0.051/s at 720p and $0.0978/s
  // at 1080p. Audio is included in the configuration price.
  videoModel({
    id: "pixverse",
    provider: "higgsfield",
    label: "PixVerse",
    blurb: "Playful effects and transitions",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      duration: { type: "enum", values: ["5", "8"], default: "5" },
      generateAudio: { type: "boolean", default: false },
    },
    endpoints: {
      text: "pixverse/v6/text-to-video",
      image: "pixverse/v6/image-to-video",
    },
    pricing: {
      perSecondUsd: 0.051,
      perSecondByResolution: { "720p": 0.051, "1080p": 0.0978 },
    },
    capabilities: { imageToVideo: true, durations: [5, 8], audioSupport: true },
  }),
  // Grok Imagine Video 1.5: $0.14/s at 720p, $0.25/s at 1080p.
  videoModel({
    id: "grok-imagine-video",
    provider: "higgsfield",
    label: "Grok Imagine Video",
    blurb: "Fast video drafts from xAI",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      resolution: { type: "enum", values: ["720p", "1080p"], default: "720p" },
      duration: { type: "enum", values: ["5", "10"], default: "5" },
      generateAudio: { type: "boolean", default: false },
    },
    endpoints: {
      text: "xai/grok-imagine-video/v1.5/text-to-video",
      image: "xai/grok-imagine-video/v1.5/image-to-video",
    },
    pricing: {
      perSecondUsd: 0.14,
      perSecondByResolution: { "720p": 0.14, "1080p": 0.25 },
    },
    capabilities: { imageToVideo: true, durations: [5, 10], audioSupport: true },
  }),
  // Mock provider models — free, deterministic, only listed when
  // MOCK_PROVIDER_ENABLED=true. Used for development and tests.
  imageModel({
    id: "mock-image",
    provider: "mock",
    label: "Mock Image (free)",
    blurb: "Placeholder images for testing — no billing",
    mediaRoles: {},
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_IMAGE, default: "1:1" },
    },
    endpoints: { text: "mock/text-to-image" },
    pricing: { perImageUsd: 0 },
  }),
  videoModel({
    id: "mock-video",
    provider: "mock",
    label: "Mock Video (free)",
    blurb: "Placeholder video for testing — no billing",
    mediaRoles: { start: 1 },
    settings: {
      aspectRatio: { type: "enum", values: RATIOS_VIDEO, default: "16:9" },
      duration: { type: "enum", values: ["5"], default: "5" },
    },
    endpoints: {
      text: "mock/text-to-video",
      image: "mock/image-to-video",
    },
    pricing: { perSecondUsd: 0 },
    capabilities: { imageToVideo: true, durations: [5] },
  }),
];

export function getModel(id: string): ModelDefinition {
  const model = MODELS.find((m) => m.id === id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  return model;
}

export function modelsFor(type: "image" | "video"): ModelDefinition[] {
  return MODELS.filter((m) => m.capabilities.generationType === type);
}

/** Fill missing settings with catalog defaults; drop unknown keys. */
export function parseSettings(
  model: ModelDefinition,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const parsed: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(model.settings)) {
    const value = raw[key];
    if (field.type === "enum") {
      const choice = key === "duration" && typeof value === "number" ? String(value) : value;
      parsed[key] = typeof choice === "string" && field.values.includes(choice) ? choice : field.default;
    } else if (field.type === "range") {
      const num = typeof value === "number" ? value : Number(value);
      parsed[key] =
        Number.isFinite(num) && (key !== "duration" || Number.isInteger(num)) &&
        num >= field.min && num <= field.max ? num : field.default;
    } else if (field.type === "integer") {
      if (value === undefined || value === null || value === "") {
        if (field.optional) continue; // omit → platform picks (e.g. random seed)
        parsed[key] = field.min;
        continue;
      }
      const num = typeof value === "number" ? value : Number(value);
      if (Number.isInteger(num) && num >= field.min && num <= field.max) {
        parsed[key] = num;
      } else if (!field.optional) {
        parsed[key] = field.min;
      }
    } else {
      parsed[key] = value === undefined ? field.default : value === true;
    }
  }
  return parsed;
}

function urlsOf(
  input: CreateGenerationInput,
  role: MediaRole,
): string[] {
  return (input.inputAssets ?? []).filter((a) => a.role === role).map((a) => a.url);
}

/**
 * Resolve the provider endpoint + request body for a generation.
 * Picks text/image/reference variants based on attached media.
 */
export function buildPlatformBody(input: CreateGenerationInput): {
  endpoint: string;
  body: Record<string, unknown>;
} {
  const model = getModel(input.model);
  const endpoints: ModelEndpoints = model.endpoints;
  const settings = parseSettings(model, input.settings);

  const start = urlsOf(input, "start")[0];
  const end = urlsOf(input, "end")[0];
  const previous = urlsOf(input, "previous")[0];
  const refs = urlsOf(input, "reference");
  const videos = urlsOf(input, "video");
  const audios = urlsOf(input, "audio");

  const body: Record<string, unknown> = input.prompt ? { prompt: input.prompt } : {};
  // Only models that document negative_prompt receive it — the platform
  // rejects unknown fields on strict endpoints. No verified model supports
  // it yet, so the field stays hidden in the UI until one does.
  if (input.negativePrompt && model.capabilities.negativePrompt) {
    body.negative_prompt = input.negativePrompt;
  }
  if (typeof settings.aspectRatio === "string") body.aspect_ratio = settings.aspectRatio;
  if (typeof settings.resolution === "string") body.resolution = settings.resolution;
  if (settings.duration !== undefined) body.duration = Number(settings.duration);
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) continue;
    if (["aspectRatio", "resolution", "duration", "batchSize", "numImages"].includes(key)) continue;
    // Kling's contract takes sound as "on"/"off", not boolean.
    if (key === "sound") {
      body.sound = value === true ? "on" : "off";
      continue;
    }
    body[endpoints.settingParams?.[key] ?? toSnake(key)] = value;
  }
  // Outputs count: sent only when the model declares how (e.g. Soul's
  // integer batch_size). Otherwise it prices the estimate but is not sent.
  if (model.countParam) {
    const n = countOutputs(model, settings);
    if (Number.isFinite(n)) body[model.countParam.bodyKey] = n;
  }

  if (endpoints.continuation && previous) {
    return {
      endpoint: endpoints.continuation,
      body: {
        ...body,
        video_url: previous,
        ...(refs.length > 0 ? { [endpoints.referenceImageParam ?? "reference_image_urls"]: refs } : {}),
        ...(audios.length > 0 ? { [endpoints.referenceAudioParam ?? "reference_audio_urls"]: audios } : {}),
      },
    };
  }

  if (endpoints.videoEdit && videos.length > 0) {
    return {
      endpoint: endpoints.videoEdit,
      body: {
        ...body,
        [endpoints.referenceVideoParam ?? "video_urls"]: videos,
        ...(refs.length > 0 ? { [endpoints.referenceImageParam ?? "reference_image_urls"]: refs } : {}),
        ...(audios.length > 0 ? { [endpoints.referenceAudioParam ?? "reference_audio_urls"]: audios } : {}),
      },
    };
  }

  if (endpoints.firstLast && (start || end)) {
    return {
      endpoint: endpoints.firstLast,
      body: {
        ...body,
        ...(start ? { first_frame_url: start } : {}),
        ...(end ? { last_frame_url: end } : {}),
      },
    };
  }
  if (endpoints.image && (start || (end && model.videoInputs?.endFrameWithoutStart))) {
    return {
      endpoint: endpoints.image,
      body: {
        ...body,
        ...(start ? { [endpoints.imageParam ?? "image_url"]: start } : {}),
        ...(end ? { [endpoints.endFrameParam ?? "last_image_url"]: end } : {}),
      },
    };
  }
  if (endpoints.reference && (refs.length > 0 || videos.length > 0 || audios.length > 0)) {
    return {
      endpoint: endpoints.reference,
      body: {
        ...body,
        ...(refs.length > 0 ? { [endpoints.referenceImageParam ?? "image_urls"]: refs } : {}),
        ...(videos.length > 0 ? { [endpoints.referenceVideoParam ?? "video_urls"]: videos } : {}),
        ...(audios.length > 0 ? { [endpoints.referenceAudioParam ?? "audio_urls"]: audios } : {}),
      },
    };
  }
  if (endpoints.text) {
    return {
      endpoint: endpoints.text,
      body: refs.length > 0 ? { ...body, [endpoints.referenceImageParam ?? "image_urls"]: refs } : body,
    };
  }
  const fallback = endpoints.image ?? endpoints.reference ?? endpoints.firstLast;
  if (!fallback) throw new Error(`Model ${model.id} has no platform endpoint`);
  return { endpoint: fallback, body };
}

/** Find a model by any of its platform endpoints. */
export function getModelByEndpoint(endpoint: string): ModelDefinition {
  const model = MODELS.find((m) =>
    [m.endpoints.text, m.endpoints.image, m.endpoints.firstLast, m.endpoints.reference,
      m.endpoints.continuation, m.endpoints.videoEdit].includes(endpoint),
  );
  if (!model) throw new Error(`Unknown endpoint: ${endpoint}`);
  return model;
}

/** Pre-submit cost estimate in USD. */
export function estimateModelCost(input: CreateGenerationInput): CostEstimate {
  const model = getModel(input.model);
  const settings = parseSettings(model, input.settings);

  if (model.capabilities.generationType === "image") {
    const pricing = model.pricing as ImagePricing;
    const resolution = typeof settings.resolution === "string" ? settings.resolution : undefined;
    const perImage =
      (resolution ? pricing.perImageByResolution?.[resolution] : undefined) ??
      pricing.perImageUsd;
    const outputs = countOutputs(model, settings);
    const amount = round4(perImage * outputs);
    return {
      amountUsd: amount,
      currency: "USD",
      breakdown: `${outputs} image${outputs > 1 ? "s" : ""}${resolution ? ` · ${resolution}` : ""} × $${formatRate(perImage)}`,
      pricingAsOf: model.pricingAsOf ?? PRICING_AS_OF,
      pricingNote: model.pricingNote ?? PRICING_NOTE,
      source: "catalog",
    };
  }

  const pricing = model.pricing as VideoPricing;
  const duration = Number(settings.duration ?? model.capabilities.durations[0] ?? 5);
  const resolution = typeof settings.resolution === "string" ? settings.resolution : "default";
  const hasImageInput = (input.inputAssets ?? []).some((asset) =>
    ["start", "end", "reference"].includes(asset.role),
  );
  const hasVideoInput = (input.inputAssets ?? []).some(({ role }) => role === "video" || role === "previous");
  const videoRate = hasVideoInput ? pricing.videoInputPerSecondByResolution?.[resolution] : undefined;
  const imageRate = hasImageInput
    ? pricing.imageInputPerSecondByResolution?.[resolution] ??
      pricing.imageInputPerSecondByResolution?.default
    : undefined;
  const baseRate =
    videoRate ??
    imageRate ??
    pricing.perSecondByDuration?.[String(duration)] ??
    pricing.perSecondByResolution?.[resolution] ??
    pricing.perSecondUsd * (pricing.resolutionMultiplier?.[resolution] ?? 1);
  const audioOn = audioEnabled(settings);
  const audioRate = audioOn ? (pricing.audioPerSecondUsd ?? 0) : 0;
  const rate = baseRate + audioRate;
  const referenceVideoSeconds = (input.inputAssets ?? [])
    .filter(({ role }) => role === "video" || role === "previous")
    .reduce((sum, asset) => sum + (asset.durationSeconds ?? 0), 0);
  const referenceVideoRate = hasVideoInput
    ? pricing.videoReferenceInputPerSecondByResolution?.[resolution]
    : undefined;
  const referenceVideoCost = referenceVideoRate === undefined
    ? 0
    : referenceVideoSeconds * referenceVideoRate;
  const referenceImages = (input.inputAssets ?? []).filter(({ role }) => role === "reference").length;
  const extras = pricing.extraReferenceImageUsd;
  const imageFee = extras ? Math.max(0, referenceImages - extras.included) * extras.each : 0;
  const amount = round4(duration * rate + imageFee + referenceVideoCost);
  const mode = selectVideoMode(input.inputAssets ?? []);
  const modeLabel = mode === "frames" ? " · keyframes" : mode === "references" ? " · references" : "";
  return {
    amountUsd: amount,
    currency: "USD",
    breakdown: `${duration}s${resolution !== "default" ? ` · ${resolution}` : ""}${modeLabel} × $${formatRate(rate)}/s${imageFee ? ` + $${formatRate(imageFee)} for extra images` : ""}${referenceVideoCost ? ` + ${referenceVideoSeconds}s reference video × $${formatRate(referenceVideoRate!)}/s` : ""}`,
    pricingAsOf: model.pricingAsOf ?? PRICING_AS_OF,
    pricingNote: model.pricingNote ?? PRICING_NOTE,
    source: "catalog",
  };
}

function countOutputs(model: ModelDefinition, settings: Record<string, unknown>): number {
  for (const key of ["numImages", "batchSize"]) {
    if (model.settings[key]) {
      const n = Number(settings[key]);
      if (Number.isFinite(n) && n >= 1) return Math.floor(n);
    }
  }
  return 1;
}

function audioEnabled(settings: Record<string, unknown>): boolean {
  return (
    settings.generateAudio === true || settings.sound === true || settings.keepOriginalSound === true
  );
}

function toSnake(key: string): string {
  return key.replace(/([A-Z])/g, (c) => `_${c.toLowerCase()}`);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function formatRate(n: number): string {
  return n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}
