/**
 * Model schema — every model declares its capabilities and settings.
 * The UI renders entirely from these declarations: no per-model screens.
 */

export type GenerationType = "image" | "video";

export const MEDIA_ROLES = ["start", "end", "reference", "video", "previous", "audio"] as const;
export type MediaRole = typeof MEDIA_ROLES[number];

export interface MediaDetails {
  role: MediaRole;
  contentType?: string;
  name?: string;
  durationSeconds?: number;
}

/** Save a library ID rather than an expiring URL for a private output. */
export type MediaInput = MediaDetails & (
  | { url: string; assetId?: never }
  | { assetId: string; url?: never }
);

export interface VideoInputs {
  optionalMediaPrompt?: boolean;
  endFrameWithoutStart?: boolean;
  continueVideo?: boolean;
  videoSeconds?: { min: number; total: number; requireDuration?: boolean };
  audioSeconds?: { min: number; total: number; requireDuration?: boolean };
}

export type VideoMode = "prompt" | "frames" | "references" | "continue";

export interface MediaOptions {
  mediaRoles: Partial<Record<MediaRole, number>>;
  videoInputs?: VideoInputs;
  promptMaxLength?: number;
}

export type SettingField =
  | { type: "enum"; values: readonly string[]; default: string }
  | { type: "range"; min: number; max: number; default: number; step?: number }
  | { type: "boolean"; default: boolean }
  | { type: "integer"; min: number; max: number; optional?: boolean };

export interface ModelCapabilities {
  generationType: GenerationType;
  textToVideo: boolean;
  imageToVideo: boolean;
  videoToVideo: boolean;
  /** Max reference images accepted (0 = unsupported). */
  maxReferences: number;
  aspectRatios: readonly string[];
  resolutions: readonly string[];
  /** Allowed clip lengths in seconds (empty = n/a, i.e. image model). */
  durations: readonly number[];
  audioSupport: boolean;
  negativePrompt: boolean;
  seed: boolean;
  /** Allowed outputs per request, ascending. */
  outputs: readonly number[];
}

export interface ModelEndpoints {
  /** Used when no input media is attached. */
  text?: string;
  /** Used when a start frame is attached. */
  image?: string;
  /** Last frame key for image endpoints (older providers use last_image_url). */
  endFrameParam?: string;
  /** Start image parameter for image-to-video endpoints. */
  imageParam?: string;
  /** Optional overrides for reference-list and setting parameter names. */
  referenceImageParam?: string;
  referenceVideoParam?: string;
  referenceAudioParam?: string;
  /** Used to continue a source clip into its next scene. */
  continuation?: string;
  /** Used to edit/restyle one or more input clips. */
  videoEdit?: string;
  settingParams?: Record<string, string>;
  /** Used for first/last frame workflows. */
  firstLast?: string;
  /** Used for reference/video/audio-driven workflows. */
  reference?: string;
}

export type VideoPricing = {
  /** USD per second of output at the base resolution. */
  perSecondUsd: number;
  /** Exact public rate for each resolution when the provider publishes one. */
  perSecondByResolution?: Record<string, number>;
  /** Exact public rate for a duration when pricing changes by clip length. */
  perSecondByDuration?: Record<string, number>;
  /** Mode-specific rates for image/first-frame driven requests. */
  imageInputPerSecondByResolution?: Record<string, number>;
  /** Output-second prices when the request includes a video reference. */
  videoInputPerSecondByResolution?: Record<string, number>;
  /** Additional price per second of each reference video, when billed separately. */
  videoReferenceInputPerSecondByResolution?: Record<string, number>;
  extraReferenceImageUsd?: { included: number; each: number };
  /** Multiplier per resolution id (defaults to 1). */
  resolutionMultiplier?: Record<string, number>;
  /** Extra USD per second when audio generation is enabled. */
  audioPerSecondUsd?: number;
};

export type ImagePricing = {
  /** USD per generated image. */
  perImageUsd: number;
  /** Exact public rate for each resolution when the provider publishes one. */
  perImageByResolution?: Record<string, number>;
};

export interface ModelDefinition extends MediaOptions {
  id: string;
  provider: string;
  label: string;
  /** Date the endpoint's pricing was last checked against provider docs. */
  pricingAsOf?: string;
  /** More specific price disclaimer for provider-specific billing. */
  pricingNote?: string;
  capabilities: ModelCapabilities;
  settings: Record<string, SettingField>;
  endpoints: ModelEndpoints;
  pricing: VideoPricing | ImagePricing;
  /**
   * How the outputs-count setting is sent to the platform, e.g. Soul's
   * integer `batch_size`. Unset = never sent (only used for estimates).
   */
  countParam?: { bodyKey: string };
  /** Short marketing line shown in the picker. */
  blurb: string;
}

export type GenerationPlane = {
  model: string;
  prompt: string;
  negativePrompt?: string;
  media: Partial<Record<MediaRole, Array<{ url: string }>>>;
  settings: Record<string, unknown>;
};
