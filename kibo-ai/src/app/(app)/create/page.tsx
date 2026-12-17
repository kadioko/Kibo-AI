"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api, ApiRequestError, applyBrand, formatUsd, generationCostSummary, uploadFile,
  type ApiBrand, type ApiGeneration, type ApiLibraryAsset, type ApiModel, type ApiProject,
} from "@/lib/api";
import { MediaInputs, mediaKey, type MediaSelection } from "@/components/media-inputs";
import { mediaError, needsPrompt, rolesForVideoMode, selectVideoMode, supportsVideoMode } from "@/lib/models/media";
import { MEDIA_ROLES, type MediaRole, type VideoMode } from "@/lib/models/types";
import type { CostEstimate } from "@/lib/providers/types";

const VIDEO_MODES: { id: VideoMode; label: string; hint: string }[] = [
  { id: "prompt", label: "Text prompt", hint: "Describe a new shot from scratch." },
  { id: "frames", label: "Keyframes", hint: "Animate a still or guide the shot with an end frame." },
  { id: "references", label: "Mixed references", hint: "Guide the shot with images, motion clips or audio." },
  { id: "continue", label: "Continue clip", hint: "Continue a clip from its final frame into the next scene." },
];

function inspectDuration(url: string, role: MediaRole): Promise<number | undefined> {
  if (role !== "video" && role !== "previous" && role !== "audio") return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const media = document.createElement(role === "video" || role === "previous" ? "video" : "audio");
    function finish(seconds?: number) {
      clearTimeout(timeout);
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute("src");
      media.load();
      resolve(seconds);
    }
    const timeout = setTimeout(() => finish(), 3500);
    media.preload = "metadata";
    media.onloadedmetadata = () => finish(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : undefined);
    media.onerror = () => finish();
    media.src = url;
  });
}

async function librarySelection(role: MediaRole, asset: ApiLibraryAsset): Promise<MediaSelection> {
  return {
    role,
    assetId: asset.id,
    previewUrl: asset.url,
    contentType: asset.mimeType,
    name: asset.name,
    durationSeconds: await inspectDuration(asset.url, role),
  };
}

/** Stop auto-polling a single generation after this long (it still lands). */
const POLL_DEADLINE_MS = 10 * 60_000;

/** Drop a previously injected brand block so reuse edits clean words. */
function stripBrandBlock(prompt: string): string {
  return prompt.replace(/^\[Brand:[^\]]*\]\s*\n\n/, "");
}

function CreateStudio() {
  const searchParams = useSearchParams();
  const [models, setModels] = useState<ApiModel[]>([]);
  const [type, setType] = useState<"image" | "video">("image");
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [settings, setSettings] = useState<Record<string, Record<string, unknown>>>({});
  const [assets, setAssets] = useState<MediaSelection[]>([]);
  const [videoMode, setVideoMode] = useState<VideoMode>("prompt");
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [brands, setBrands] = useState<ApiBrand[]>([]);
  const [brandId, setBrandId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [quote, setQuote] = useState<{ key: string; attempt: number; estimate?: CostEstimate; error?: string } | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reviewingRetry, setReviewingRetry] = useState(false);
  const [live, setLive] = useState<ApiGeneration | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [improving, setImproving] = useState(false);
  const [improveNote, setImproveNote] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollVersion = useRef(0);
  const uploadLock = useRef(false);
  const submitLock = useRef(false);
  const initRan = useRef(false);

  const model = useMemo(() => models.find((m) => m.id === modelId), [models, modelId]);
  const typeModels = useMemo(() => models.filter((m) => m.generationType === type), [models, type]);
  const values = settings[modelId] ?? {};
  const activeRoles = type === "video" ? rolesForVideoMode(videoMode) : MEDIA_ROLES;
  const activeAssets = assets.filter(({ role }) => activeRoles.includes(role));
  const promptRequired = !model || type === "image" || needsPrompt(model, videoMode);
  const brand = useMemo(() => brands.find((b) => b.id === brandId), [brands, brandId]);
  /** Prompt actually sent: user words wrapped with the brand's context. */
  const composedPrompt = useMemo(
    () => (brand && prompt.trim() ? applyBrand(prompt.trim(), brand) : prompt),
    [prompt, brand],
  );

  const stopPolling = useCallback(() => {
    pollVersion.current += 1;
    if (pollTimer.current) clearTimeout(pollTimer.current);
    pollTimer.current = null;
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  // Initial data + reuse / regenerate / template / model preselect.
  // submitAndWatch is invoked from .then continuations (async context),
  // never synchronously in the effect body.
  useEffect(() => {
    if (initRan.current) return;
    initRan.current = true;
    Promise.all([api.models(), api.projects(), api.brands()])
      .then(async ([m, p, b]) => {
        setModels(m.models);
        setProjects(p.projects);
        setBrands(b.brands);
        const reuseId = searchParams.get("reuse");
        const regenId = searchParams.get("regenerate");
        const templateParam = searchParams.get("template");
        const presetModel = searchParams.get("model");
        const useAsset = searchParams.get("useAsset");
        const sourceId = regenId ?? reuseId;
        if (useAsset) {
          try {
            const { asset } = await api.libraryAsset(useAsset);
            const isClip = asset.generationType === "video";
            const role = isClip ? "video" : "start";
            setAssets([await librarySelection(role, asset)]);
            setType("video");
            setModelId(isClip ? "wan-3" : "minimax-h3-lite");
            setVideoMode(isClip ? "references" : "frames");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not use this file.");
            setType("video");
            setModelId("minimax-h3-lite");
          }
        } else if (sourceId) {
          try {
            const { generation } = await api.getGeneration(sourceId);
            const restored = await Promise.all(generation.input_assets.map(async (asset) => {
              if (!asset.assetId) return asset;
              const restoredAsset = await api.libraryAsset(asset.assetId).catch(() => null);
              return restoredAsset ? { ...asset, previewUrl: restoredAsset.asset.url } : asset;
            }));
            setType(generation.generation_type);
            setModelId(generation.model);
            setAssets(restored);
            setVideoMode(selectVideoMode(restored));
            setPrompt(stripBrandBlock(generation.prompt));
            setNegativePrompt(generation.negative_prompt ?? "");
            const entry = m.models.find((x) => x.id === generation.model);
            const savedSettings = { ...generation.settings };
            if (entry?.settings.duration?.type === "range" && savedSettings.duration !== undefined) {
              savedSettings.duration = Number(savedSettings.duration);
            }
            setSettings((s) => ({ ...s, [generation.model]: savedSettings }));
            setProjectId(generation.project_id ?? "");
            if (generation.brand_id) setBrandId(generation.brand_id);
            if (generation.template_id) {
              setTemplateId(generation.template_id);
              void api.getTemplate(generation.template_id).then((r) => setTemplateName(r.template.name)).catch(() => {});
            }
            setReviewingRetry(Boolean(regenId));
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not load the generation.");
            setModelId(m.models[0]?.id ?? "");
          }
        } else if (templateParam) {
          try {
            const { template } = await api.getTemplate(templateParam);
            setTemplateId(template.id);
            setTemplateName(template.name);
            setPrompt(template.prompt_structure);
            const recommended = template.recommended_models.find((id) =>
              m.models.some((x) => x.id === id),
            );
            const entry = m.models.find((x) => x.id === recommended) ?? m.models[0];
            if (entry) {
              setType(entry.generationType);
              setModelId(entry.id);
              setSettings((s) => {
                const next = { ...(s[entry.id] ?? {}) };
                if (template.aspect_ratio && entry.settings.aspectRatio?.type === "enum") {
                  if (entry.settings.aspectRatio.values.includes(template.aspect_ratio)) {
                    next.aspectRatio = template.aspect_ratio;
                  }
                }
                if (
                  template.duration_seconds != null &&
                  entry.settings.duration?.type === "enum" &&
                  entry.settings.duration.values.includes(String(template.duration_seconds))
                ) {
                  next.duration = String(template.duration_seconds);
                }
                if (template.duration_seconds != null && entry.settings.duration?.type === "range" &&
                    Number.isInteger(template.duration_seconds) && template.duration_seconds >= entry.settings.duration.min &&
                    template.duration_seconds <= entry.settings.duration.max) {
                  next.duration = template.duration_seconds;
                }
                return { ...s, [entry.id]: next };
              });
            }
          } catch {
            // Unknown template — fall through to defaults.
          }
        } else if (presetModel && m.models.some((x) => x.id === presetModel)) {
          const found = m.models.find((x) => x.id === presetModel)!;
          setType(found.generationType);
          setModelId(found.id);
        } else {
          const first = m.models.find((x) => x.generationType === "image");
          if (first) setModelId(first.id);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep a valid model selected when switching type — handled in the
  // switcher below so no render-cascading effect is needed.
  function switchType(next: "image" | "video") {
    setType(next);
    const current = models.find((m) => m.id === modelId);
    if (!current || current.generationType !== next) {
      const first = models.find((m) => m.generationType === next);
      setModelId(first ? first.id : "");
      setAssets([]);
      setVideoMode("prompt");
      setError(null);
    }
  }

  function chooseModel(next: ApiModel) {
    setModelId(next.id);
    if (type === "video" && !supportsVideoMode(next, videoMode)) setVideoMode("prompt");
    setPickerOpen(false);
    setQuery("");
    setError(null);
  }

  const mediaProblem = model && mediaError(model, activeAssets, type === "video");
  const formProblem = mediaProblem ||
    (promptRequired && !composedPrompt.trim() ? "Write a prompt to generate." : null) ||
    (type === "video" && videoMode === "continue" && !activeAssets.some(({ role }) => role === "previous")
      ? "Add the clip you want to continue."
      : null) ||
    (type === "video" && videoMode !== "prompt" && activeAssets.length === 0
      ? videoMode === "frames" ? "Add a keyframe to continue." : videoMode === "continue" ? "Add a clip to continue." : "Add at least one reference to continue."
      : null) ||
    (composedPrompt.trim().length > (model?.promptMaxLength ?? 5000) ? "Shorten the prompt to fit this model." : null);
  const quoteKey = model && !formProblem ? JSON.stringify({
    provider: model.provider,
    model: model.id,
    generationType: type,
    prompt: composedPrompt.trim(),
    negativePrompt: model.capabilities.negativePrompt ? negativePrompt.trim() || undefined : undefined,
    inputAssets: activeAssets.map(({ previewUrl: _previewUrl, ...asset }) => {
      void _previewUrl;
      return asset;
    }),
    settings: values,
  }) : "";
  const currentQuote = quote?.key === quoteKey && quote.attempt === quoteAttempt ? quote : null;
  const estimate = currentQuote?.estimate;

  // Match a quote to the exact request. Discard a response for an older draft.
  useEffect(() => {
    if (!quoteKey || uploading) return;
    const controller = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await api.estimate(JSON.parse(quoteKey), controller.signal);
        if (!controller.signal.aborted) setQuote({ key: quoteKey, attempt: quoteAttempt, estimate: res.estimate });
      } catch (e) {
        if (!controller.signal.aborted) {
          setQuote({ key: quoteKey, attempt: quoteAttempt, error: e instanceof Error ? e.message : "Could not get a quote." });
        }
      }
    }, 600);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [quoteKey, quoteAttempt, uploading]);

  function setValue(key: string, value: unknown) {
    setSettings((s) => ({ ...s, [modelId]: { ...(s[modelId] ?? {}), [key]: value } }));
  }

  async function addFiles(role: MediaRole, files: File[]) {
    if (!files.length || !model || uploadLock.current) return;
    const cap = model.mediaRoles[role] ?? 0;
    const existing = activeAssets.filter((a) => a.role === role).length;
    const room = Math.max(0, cap - existing);
    if (room === 0) return;
    uploadLock.current = true;
    setUploading(true);
    setError(null);
    try {
      const additions: MediaSelection[] = [];
      for (const file of files.slice(0, room)) {
        const localUrl = URL.createObjectURL(file);
        let durationSeconds: number | undefined;
        try {
          durationSeconds = await inspectDuration(localUrl, role);
        } finally {
          URL.revokeObjectURL(localUrl);
        }
        const details = { role, name: file.name.slice(-180), durationSeconds };
        const problem = mediaError(model, [...activeAssets, ...additions, details], type === "video");
        // An end frame can be attached first, with the start added before submitting.
        if (problem && !(role === "end" && !activeAssets.some((asset) => asset.role === "start"))) {
          throw new Error(problem);
        }
        const uploaded = await uploadFile(file, role);
        const asset = { ...details, ...uploaded };
        additions.push(asset);
        setAssets((previous) => [...previous, asset]);
      }
      if (files.length > room) setError(`Added ${room} file${room === 1 ? "" : "s"}. This input is full.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  }

  async function addLibraryFile(role: MediaRole, file: ApiLibraryAsset) {
    if (!model || uploadLock.current) throw new Error("Wait for the other media to finish.");
    uploadLock.current = true;
    setUploading(true);
    try {
      const asset = await librarySelection(role, file);
      if (activeAssets.some((existing) => mediaKey(existing) === mediaKey(asset))) {
        throw new Error("This file is already attached.");
      }
      const media = [...activeAssets, asset];
      const problem = mediaError(model, media, type === "video");
      if (problem && !(role === "end" && !activeAssets.some((item) => item.role === "start"))) {
        throw new Error(problem);
      }
      setAssets((previous) => [...previous, asset]);
      setError(null);
    } finally {
      uploadLock.current = false;
      setUploading(false);
    }
  }

  function watchLive(id: string) {
    stopPolling();
    const version = pollVersion.current;
    const startedAt = Date.now();
    async function poll() {
      if (pollVersion.current !== version) return;
      if (Date.now() - startedAt > POLL_DEADLINE_MS) {
        stopPolling();
        submitLock.current = false;
        setSubmitting(false);
        setError("This job is still in progress. Open it in Library to check its status.");
        return;
      }
      try {
        const { generation: fresh } = await api.getGeneration(id);
        if (pollVersion.current !== version) return;
        setLive(fresh);
        if (fresh.status === "completed" || fresh.status === "failed" || fresh.status === "cancelled") {
          stopPolling();
          submitLock.current = false;
          setSubmitting(false);
          if (fresh.status === "failed") setError(fresh.error ?? "Generation failed");
          return;
        }
      } catch {
        // Keep polling.
      }
      if (pollVersion.current === version) pollTimer.current = setTimeout(poll, 4000);
    }
    pollTimer.current = setTimeout(poll, 4000);
  }

  async function improvePrompt() {
    if (!prompt.trim() || improving) return;
    setImproving(true);
    setImproveNote(null);
    setError(null);
    try {
      const res = await api.improvePrompt({
        prompt: prompt.trim(),
        generationType: type,
        brandId: brandId || undefined,
      });
      setPrompt(res.improved);
      setImproveNote(
        `${res.backend === "llm" ? "Improved with AI" : "Structured"} — ${res.notes.join(" ")}`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Improve failed");
    } finally {
      setImproving(false);
    }
  }
  async function generate() {
    if (!quoteKey || !estimate || uploadLock.current || submitLock.current) return;
    submitLock.current = true;
    setSubmitting(true);
    setError(null);
    setLive(null);
    try {
      const { generation } = await api.createGeneration({
        ...JSON.parse(quoteKey),
        projectId: projectId || undefined,
        brandId: brandId || undefined,
        templateId: templateId || undefined,
        maxPriceUsd: estimate.amountUsd,
      });
      setLive(generation);
      setReviewingRetry(false);
      watchLive(generation.id);
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 409) setQuoteAttempt((previous) => previous + 1);
      setError(e instanceof Error ? e.message : "Generation failed");
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  async function cancelLive() {
    if (!live || cancelling) return;
    setCancelling(true);
    setError(null);
    try {
      const { generation } = await api.cancelGeneration(live.id);
      stopPolling();
      submitLock.current = false;
      setSubmitting(false);
      setLive(generation);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not cancel the generation.");
    } finally {
      setCancelling(false);
    }
  }

  const filtered = query.trim()
    ? typeModels.filter((m) =>
        `${m.label} ${m.blurb}`.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : typeModels;
  const wan = typeModels.find(({ id }) => id === "wan-3");
  const mediaSlots = model ? activeRoles
    .map((role) => ({ role, limit: model.mediaRoles[role] ?? 0 }))
    .filter(({ role, limit }) => limit > 0 || activeAssets.some((asset) => asset.role === role)) : [];
  const cost = live ? generationCostSummary(live) : null;

  if (models.length === 0) {
    return (
      <div className="space-y-3">
        <div className="h-10 w-64 animate-pulse rounded-xl bg-panel" />
        <div className="h-64 animate-pulse rounded-2xl bg-panel" />
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Create</h1>
        <p className="mt-1 text-sm text-mute">Create from a prompt or guide the shot with media.</p>
      </div>

      {/* Image / Video toggle */}
      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-edge bg-panel p-1">
        {(["image", "video"] as const).map((t) => (
          <button
            key={t}
            type="button"
            disabled={uploading}
            onClick={() => switchType(t)}
            className={`rounded-xl px-4 py-2.5 text-sm font-medium capitalize transition ${
              type === t ? "bg-accent text-accent-ink" : "text-mute hover:text-ink"
            }`}
          >
            {t === "image" ? "🖼 Image" : "🎬 Video"}
          </button>
        ))}
      </div>

      {/* Model picker */}
      <div className="relative">
        <button
          type="button"
          disabled={uploading}
          onClick={() => setPickerOpen((v) => !v)}
          aria-expanded={pickerOpen}
          className="flex w-full items-center justify-between rounded-2xl border border-edge bg-panel px-4 py-3 text-left transition hover:border-faint"
        >
          <span>
            <span className="block text-[11px] uppercase tracking-wide text-faint">Model</span>
            <span className="block font-semibold">{model?.label ?? "Select a model"}</span>
          </span>
          <span className="text-mute">▾</span>
        </button>
        {pickerOpen && (
          <div className="absolute z-10 mt-2 w-full overflow-hidden rounded-2xl border border-edge bg-panel-2 shadow-2xl">
            <div className="p-2">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models…"
                className="w-full rounded-xl border border-edge bg-panel px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-accent"
              />
            </div>
            <div className="kibo-scroll max-h-72 overflow-y-auto p-2 pt-0">
              {filtered.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => chooseModel(m)}
                  className={`w-full rounded-xl px-3 py-2.5 text-left transition hover:bg-panel ${
                    m.id === modelId ? "bg-panel" : ""
                  }`}
                >
                  <span className="block text-sm font-medium">{m.label}</span>
                  <span className="block truncate text-xs text-mute">{m.blurb}</span>
                </button>
              ))}
              {filtered.length === 0 && (
                <p className="px-3 py-4 text-sm text-mute">No models match “{query}”.</p>
              )}
            </div>
          </div>
        )}
      </div>

      {type === "video" && model && (
        <section className="rounded-2xl border border-edge bg-panel p-4">
          <h2 className="mb-2 text-sm font-semibold">Video workflow</h2>
          <div className="grid gap-1 rounded-xl bg-panel-2 p-1 sm:grid-cols-4" aria-label="Video workflow">
            {VIDEO_MODES.filter(({ id }) => supportsVideoMode(model, id)).map(({ id, label }) => (
              <button
                key={id} type="button" aria-pressed={videoMode === id} disabled={uploading}
                onClick={() => { setVideoMode(id); setError(null); }}
                className={`rounded-lg px-2 py-2 text-sm font-medium transition disabled:opacity-50 ${videoMode === id ? "bg-accent text-accent-ink" : "text-mute hover:text-ink"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-mute">{VIDEO_MODES.find(({ id }) => id === videoMode)?.hint}</p>
        </section>
      )}

      {type === "video" && modelId === "magi-2" && (
        <aside className="rounded-2xl border border-accent/30 bg-accent/5 px-4 py-3 text-sm">
          <p className="font-semibold">MAGI-2 · 1080p · $0.08 per output second</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">
            Generated audio is included. If Higgsfield cannot quote MAGI-2 for this account, Kibo
            uses its published rate and checks account access when submitting.
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
            <a href="https://open.higgsfield.ai/models/sand/magi-2/text-to-video/api-reference" className="text-accent underline underline-offset-2">
              View MAGI-2 API docs
            </a>
          </div>
        </aside>
      )}

      {type === "video" && modelId === "muse-video-2" && (
        <aside className="rounded-2xl border border-accent/30 bg-accent/5 px-4 py-3 text-sm">
          <p className="font-semibold">Muse Video 2 · 720p with generated audio · from $0.08/s</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">
            Supports text, first-frame images, up to 20 image references, up to 5 video references,
            up to 5 audio references, clip editing and continuation. Editing and continuation also
            charge $0.08 per input-video second.
          </p>
        </aside>
      )}

      {/* Prompt */}
      <div className="rounded-2xl border border-edge bg-panel p-4">
        {reviewingRetry && (
          <p className="mb-3 rounded-xl bg-accent/10 px-3 py-2 text-sm">
            Review the settings and price before generating again.
          </p>
        )}
        {templateName && (
          <div className="mb-3 flex items-center justify-between rounded-xl bg-accent/10 px-3 py-2 text-sm">
            <span>
              📋 Template: <strong>{templateName}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setTemplateId("");
                setTemplateName("");
              }}
              className="text-mute transition hover:text-ink"
              aria-label="Clear template"
            >
              ✕
            </button>
          </div>
        )}
        <label className="mb-1 block text-sm font-medium" htmlFor="studio-prompt">
          Prompt {!promptRequired && <span className="font-normal text-mute">(optional)</span>}
        </label>
        <textarea
          id="studio-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={4}
          maxLength={model?.promptMaxLength ?? 5000}
          placeholder={
            type === "image"
              ? "Describe the image — subject, style, light, lens…"
              : "Describe the shot — subject, camera move, light, pacing…"
          }
          className="w-full resize-y bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-faint"
        />
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            disabled={!prompt.trim() || improving}
            onClick={improvePrompt}
            title="Turn this idea into a structured production prompt"
            className="rounded-lg border border-edge px-2.5 py-1 text-xs transition hover:border-accent hover:text-accent disabled:opacity-40"
          >
            {improving ? "✨ Improving…" : "✨ Improve prompt"}
          </button>
          {improveNote && <span className="text-xs text-faint">{improveNote}</span>}
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="ml-auto text-xs text-mute transition hover:text-ink"
          >
            {showAdvanced
              ? "▾ Hide advanced"
              : model?.capabilities.negativePrompt
                ? "▸ Negative prompt, project & brand"
                : "▸ Project & brand"}
          </button>
        </div>
        {showAdvanced && (
          <div className="mt-3 space-y-3 border-t border-edge pt-3">
            {model?.capabilities.negativePrompt && (
              <label className="block">
                <span className="mb-1 block text-xs text-mute">Negative prompt</span>
                <input
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder="What to avoid…"
                  className="w-full rounded-xl border border-edge bg-panel-2 px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-accent"
                />
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs text-mute">Project (optional)</span>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-xl border border-edge bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              >
                <option value="">No project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-mute">Brand (optional)</span>
              <select
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
                className="w-full rounded-xl border border-edge bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              >
                <option value="">No brand</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {brand && prompt.trim() && (
          <div className="mt-3 rounded-xl bg-panel-2 p-3 text-xs leading-relaxed text-mute">
            <span className="mb-1 block text-[11px] uppercase tracking-wide text-faint">
              Brand context sent with your prompt
            </span>
            {applyBrand("", brand).replace(/\n\n$/, "")}
          </div>
        )}
      </div>

      {mediaSlots.length > 0 && (
        <MediaInputs
          slots={mediaSlots} assets={activeAssets} uploading={uploading}
          onUpload={addFiles} onLibraryPick={addLibraryFile}
          onRemove={(asset) => setAssets((previous) => previous.filter((item) => mediaKey(item) !== mediaKey(asset)))}
        >
          {type === "video" && videoMode === "references" && !model?.mediaRoles.video && wan && (
            <button type="button" disabled={uploading} onClick={() => chooseModel(wan)}
              className="mt-3 text-sm font-medium text-accent hover:brightness-110 disabled:opacity-40">
              Switch to Wan 3.0 to use video references
            </button>
          )}
        </MediaInputs>
      )}

      {/* Dynamic model settings */}
      {model && (
        <div className="rounded-2xl border border-edge bg-panel p-4">
          <p className="mb-3 text-sm font-medium">{model.label} settings</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Object.entries(model.settings).map(([key, field]) => {
              const value = values[key] ?? (field.type === "integer" ? "" : field.default);
              const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
              if (field.type === "boolean") {
                return (
                  <button
                    key={key}
                    type="button"
                    role="switch"
                    aria-checked={value === true}
                    onClick={() => setValue(key, value !== true)}
                    className="flex items-center justify-between rounded-xl border border-edge bg-panel-2 px-3 py-2.5 text-sm"
                  >
                    {label}
                    <span
                      className={`relative h-5 w-9 rounded-full transition ${value === true ? "bg-accent" : "bg-edge"}`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${
                          value === true ? "left-[18px]" : "left-0.5"
                        }`}
                      />
                    </span>
                  </button>
                );
              }
              if (field.type === "enum" || (field.type === "range" && key === "duration")) {
                const choices = field.type === "enum"
                  ? field.values
                  : Array.from({ length: field.max - field.min + 1 }, (_, i) => String(field.min + i));
                return (
                  <label key={key} className="block rounded-xl border border-edge bg-panel-2 px-3 py-2">
                    <span className="block text-[11px] uppercase tracking-wide text-faint">{label}</span>
                    <select
                      value={String(value)}
                      onChange={(e) => setValue(key, field.type === "range" ? Number(e.target.value) : e.target.value)}
                      className="w-full bg-transparent py-1 text-sm outline-none"
                    >
                      {choices.map((v) => (
                        <option key={v} value={v} className="bg-panel-2">
                          {key === "duration" ? `${v}s` : v}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (field.type === "integer") {
                return (
                  <label key={key} className="block rounded-xl border border-edge bg-panel-2 px-3 py-2">
                    <span className="block text-[11px] uppercase tracking-wide text-faint">{label}</span>
                    <input
                      type="number"
                      min={field.min}
                      max={field.max}
                      step={1}
                      value={value === "" ? "" : Number(value)}
                      placeholder={field.optional ? "Random" : undefined}
                      onChange={(e) =>
                        setValue(key, e.target.value === "" ? "" : Number(e.target.value))
                      }
                      className="w-full bg-transparent py-1 text-sm outline-none placeholder:text-faint"
                    />
                  </label>
                );
              }
              return (
                <label key={key} className="block rounded-xl border border-edge bg-panel-2 px-3 py-2">
                  <span className="mb-1 flex justify-between text-[11px] uppercase tracking-wide text-faint">
                    {label}
                    <span className="text-ink">{String(value)}</span>
                  </span>
                  <input
                    type="range"
                    min={field.min}
                    max={field.max}
                    step={field.step ?? 1}
                    value={Number(value)}
                    onChange={(e) => setValue(key, Number(e.target.value))}
                    className="w-full accent-[#d1fe17]"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Cost + Generate */}
      <div className="rounded-2xl border border-edge bg-panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm text-mute">{estimate?.source === "higgsfield" ? "Higgsfield quote" : "Estimated provider cost"}</span>
          <span className="text-xl font-bold tabular-nums" aria-live="polite">
            {estimate ? formatUsd(estimate.amountUsd) : quoteKey && !currentQuote ? "…" : "—"}
          </span>
        </div>
        {estimate?.breakdown && <p className="mb-3 text-xs text-faint">{estimate.breakdown}</p>}
        {estimate?.pricingNote && (
          <p className="mb-3 text-xs text-faint">
            {estimate.pricingAsOf ? `Catalog checked ${estimate.pricingAsOf}. ` : ""}{estimate.pricingNote}
          </p>
        )}
        {formProblem && <p className="mb-3 text-xs text-mute">{formProblem}</p>}
        {currentQuote?.error && (
          <div className="mb-3 space-y-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300" role="alert">
            <p>{currentQuote.error}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {modelId === "magi-2" && wan && (
                <button type="button" onClick={() => chooseModel(wan)} className="font-medium text-accent">
                  Switch to Wan 3.0
                </button>
              )}
              <button type="button" onClick={() => setQuoteAttempt((n) => n + 1)} className="font-medium text-accent">
                Refresh quote
              </button>
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={!estimate || submitting || uploading}
          onClick={generate}
          className="w-full rounded-xl bg-accent px-4 py-3 text-sm font-bold text-accent-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitting ? "Generating…" : estimate ? `✦ Generate · ${formatUsd(estimate.amountUsd)}` : "Generate"}
        </button>
      </div>

      {/* Live progress */}
      {live && (
        <div className="kibo-rise overflow-hidden rounded-2xl border border-edge bg-panel">
          <div className="border-b border-edge px-4 py-3">
            <p className="text-sm font-medium">
              {live.status === "completed"
                ? "✓ Completed"
                : live.status === "failed"
                  ? "✕ Failed"
                  : live.status === "cancelled"
                    ? "Cancelled"
                    : live.status === "processing"
                      ? "Generating…"
                      : "Queued…"}
            </p>
            {submitting && (live.status === "queued" || live.status === "processing") && (
              <p className="mt-0.5 text-xs text-mute">This updates automatically — no refresh needed.</p>
            )}
          </div>
          {live.output_url && (
            <div className="bg-black">
              {live.generation_type === "video" ? (
                <video src={live.output_url} controls playsInline className="max-h-[480px] w-full" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={live.output_url} alt={live.prompt} className="max-h-[480px] w-full object-contain" />
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <span className="text-xs text-mute">
              {cost ? `${cost.label}${cost.amount !== null ? ` ${formatUsd(cost.amount)}` : ""}` : "Saved to your library"}
            </span>
            <div className="flex items-center gap-3">
              {live.status === "queued" && (
                <button type="button" disabled={cancelling} onClick={() => void cancelLive()}
                  className="rounded-lg border border-edge px-2 py-1 text-sm hover:border-faint disabled:opacity-40">
                  {cancelling ? "Cancelling…" : "Cancel queued job"}
                </button>
              )}
              <Link href="/library" className="text-sm font-medium text-accent hover:brightness-110">
                Open library →
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function CreatePage() {
  return (
    <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-panel" />}>
      <CreateStudio />
    </Suspense>
  );
}
