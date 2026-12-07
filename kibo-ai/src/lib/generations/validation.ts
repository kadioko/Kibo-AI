import { z } from "zod";
import { mediaError, needsPrompt, selectVideoMode } from "../models/media";
import { getModel, MODELS, parseSettings } from "../models/registry";
import { MEDIA_ROLES } from "../models/types";

export const mediaRoleSchema = z.enum(MEDIA_ROLES);

const mediaDetails = z.object({
  role: mediaRoleSchema,
  contentType: z.string().max(128).optional(),
  name: z.string().max(180).optional(),
  durationSeconds: z.number().positive().max(3600).optional(),
});

export const inputAssetSchema = z.union([
  mediaDetails.extend({
    url: z.url({ protocol: /^https?$/ }).max(8192),
    assetId: z.never().optional(),
  }),
  mediaDetails.extend({ assetId: z.uuid(), url: z.never().optional() }),
]);

const generationInput = z.object({
  provider: z.enum(["higgsfield", "fal", "mock"]).default("higgsfield"),
  model: z.string().min(1).max(128),
  generationType: z.enum(["image", "video"]),
  prompt: z.string().trim().max(20000).default(""),
  negativePrompt: z.string().trim().max(2000).optional(),
  projectId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
  inputAssets: z.array(inputAssetSchema).max(70).default([]),
  settings: z.record(z.string(), z.unknown()).default({}),
});

export const estimateSchema = generationInput.omit({
  projectId: true,
  brandId: true,
  templateId: true,
}).refine(promptProvided, { message: "Write a prompt for this workflow.", path: ["prompt"] });

export const createGenerationSchema = generationInput.extend({
  maxPriceUsd: z.number().min(0).max(999999).optional(),
}).refine(promptProvided, { message: "Write a prompt for this workflow.", path: ["prompt"] });

export type EstimateBody = z.infer<typeof estimateSchema>;
export type CreateGenerationBody = z.infer<typeof createGenerationSchema>;

function promptProvided(input: z.infer<typeof generationInput>) {
  if (input.prompt) return true;
  const model = MODELS.find(({ id }) => id === input.model);
  return Boolean(model && !needsPrompt(model, selectVideoMode(input.inputAssets)));
}

export function validateGeneration(body: EstimateBody) {
  const model = getModel(body.model);
  if (model.capabilities.generationType !== body.generationType || model.provider !== body.provider) {
    throw inputError(`${model.label} is unavailable for the selected provider or media type.`);
  }
  const problem = mediaError(model, body.inputAssets, body.generationType === "video");
  if (problem) throw inputError(problem);
  if (body.prompt.length > (model.promptMaxLength ?? 5000)) {
    throw inputError(`Prompt exceeds ${model.promptMaxLength ?? 5000} characters.`);
  }
  const settings = parseSettings(model, body.settings);
  if (body.settings.duration !== undefined &&
      Number(body.settings.duration) !== Number(settings.duration)) {
    throw inputError("Choose a supported duration in whole seconds.");
  }
  return { model, settings };
}

function inputError(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

export const listQuerySchema = z.object({
  type: z.enum(["all", "image", "video", "favorites"]).default("all"),
  status: z
    .enum(["draft", "queued", "processing", "completed", "failed", "cancelled", "all"])
    .default("all"),
  model: z.string().max(128).optional(),
  projectId: z.string().uuid().optional(),
  search: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().optional(),
  days: z.coerce.number().int().min(1).max(365).optional(),
});
