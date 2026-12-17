import { MEDIA_ROLES, type MediaDetails, type MediaOptions, type MediaRole, type VideoMode } from "./types";

export const ROLE_LABEL: Record<MediaRole, string> = {
  start: "Start frame",
  end: "End frame",
  reference: "Reference images",
  video: "Reference videos",
  previous: "Clip to continue",
  audio: "Reference audio",
};

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const VIDEO_TYPES = ["video/mp4", "video/quicktime"] as const;
export const AUDIO_TYPES = ["audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg"] as const;
export const VIDEO_REFERENCE_MAX_BYTES = 100_000_000;

export function mediaTypes(role: MediaRole): readonly string[] {
  if (role === "video" || role === "previous") return VIDEO_TYPES;
  if (role === "audio") return AUDIO_TYPES;
  return IMAGE_TYPES;
}

export function maxMediaBytes(role: MediaRole): number {
  if (role === "video" || role === "previous") return VIDEO_REFERENCE_MAX_BYTES;
  if (role === "audio") return 15_000_000;
  return 29_999_999;
}

export function selectVideoMode(assets: readonly MediaDetails[]): VideoMode {
  if (assets.some(({ role }) => role === "start" || role === "end")) return "frames";
  if (assets.some(({ role }) => role === "previous")) return "continue";
  return assets.length ? "references" : "prompt";
}

export function rolesForVideoMode(mode: VideoMode): readonly MediaRole[] {
  if (mode === "frames") return ["start", "end"];
  if (mode === "continue") return ["previous", "reference", "audio"];
  if (mode === "references") return ["reference", "video", "audio"];
  return [];
}

export function supportsVideoMode(model: MediaOptions, mode: VideoMode): boolean {
  if (mode === "continue") return Boolean(model.videoInputs?.continueVideo);
  return mode === "prompt" || rolesForVideoMode(mode).some((role) => Boolean(model.mediaRoles[role]));
}

export function needsPrompt(model: MediaOptions, mode: VideoMode): boolean {
  return mode === "prompt" || !model.videoInputs?.optionalMediaPrompt;
}

export function mediaError(model: MediaOptions, assets: readonly MediaDetails[], isVideo: boolean): string | null {
  for (const role of MEDIA_ROLES) {
    const selected = assets.filter((asset) => asset.role === role);
    if (selected.length === 0) continue;
    const limit = model.mediaRoles[role] ?? 0;
    if (!limit) return `${ROLE_LABEL[role]} are unavailable for this model.`;
    if (selected.length > limit) return `${ROLE_LABEL[role]} limit: ${limit}.`;
    if (selected.some(({ contentType }) => contentType && !mediaTypes(role).includes(contentType))) {
      return `${ROLE_LABEL[role]} contain an unsupported file type.`;
    }
  }

  if (!isVideo) return null;
  const mode = selectVideoMode(assets);
  if (mode === "frames") {
    if (assets.some(({ role }) => role !== "start" && role !== "end")) {
      return "Choose either keyframes or reference media for this clip.";
    }
    if (!model.videoInputs?.endFrameWithoutStart && !assets.some(({ role }) => role === "start")) {
      return "Add a start frame to use an end frame with this model.";
    }
  }
  for (const [role, limits] of [
    ["video", model.videoInputs?.videoSeconds],
    ["audio", model.videoInputs?.audioSeconds],
  ] as const) {
    if (!limits) continue;
    const selected = assets.filter((asset) => asset.role === role || (role === "video" && asset.role === "previous"));
    const lengths = selected
      .flatMap(({ durationSeconds }) => durationSeconds === undefined ? [] : [durationSeconds]);
    if (limits.requireDuration && lengths.length !== selected.length) {
      return `${ROLE_LABEL[role]} need a readable duration for this model's price and input limits.`;
    }
    if (lengths.some((seconds) => seconds < limits.min - 0.05 || seconds > limits.total + 0.05)) {
      return `${ROLE_LABEL[role]} must be ${limits.min}–${limits.total} seconds each.`;
    }
    if (lengths.reduce((sum, seconds) => sum + seconds, 0) > limits.total + 0.05) {
      return `${ROLE_LABEL[role]} may total up to ${limits.total} seconds.`;
    }
  }
  return null;
}
