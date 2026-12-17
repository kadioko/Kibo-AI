"use client";

import { useEffect, useState } from "react";
import { api, type ApiGeneration, type ApiLibraryAsset } from "@/lib/api";
import { ROLE_LABEL, maxMediaBytes, mediaTypes } from "@/lib/models/media";
import type { MediaInput, MediaRole } from "@/lib/models/types";

export type MediaSelection = MediaInput & { previewUrl?: string };

export function mediaKey(asset: MediaInput) {
  return `${asset.role}:${asset.assetId ?? asset.url}`;
}

export function MediaInputs({
  slots, assets, uploading, onUpload, onLibraryPick, onRemove, children,
}: {
  slots: ReadonlyArray<{ role: MediaRole; limit: number }>;
  assets: MediaSelection[];
  uploading: boolean;
  onUpload: (role: MediaRole, files: File[]) => Promise<void>;
  onLibraryPick: (role: MediaRole, asset: ApiLibraryAsset) => Promise<void>;
  onRemove: (asset: MediaSelection) => void;
  children?: React.ReactNode;
}) {
  const [libraryRole, setLibraryRole] = useState<MediaRole | null>(null);
  return (
    <section className="rounded-2xl border border-edge bg-panel p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Input media</h2>
        {uploading && <span role="status" className="text-xs text-mute">Adding media…</span>}
      </div>
      <div className="grid gap-3">
        {slots.map(({ role, limit }) => {
          const attached = assets.filter((asset) => asset.role === role);
          const canAdd = !uploading && attached.length < limit;
          return (
            <div key={role} className="rounded-xl border border-edge bg-panel-2 p-3"
              onDragOver={(event) => { if (canAdd) event.preventDefault(); }}
              onDrop={(event) => {
                event.preventDefault();
                if (canAdd) void onUpload(role, Array.from(event.dataTransfer.files));
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">
                    {ROLE_LABEL[role]} <span className="ml-1 text-xs text-faint">{attached.length}/{limit}</span>
                  </p>
                  {role === "video" || role === "previous" || role === "audio" ? (
                    <p className="mt-0.5 text-xs text-mute">
                      {role === "audio" ? "WAV or MP3" : "MP4 or MOV"} · up to {Math.round(maxMediaBytes(role) / 1_000_000)} MB each
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <label className={`relative rounded-lg border border-edge px-2.5 py-1 text-xs focus-within:ring-1 focus-within:ring-accent ${canAdd ? "cursor-pointer hover:border-faint" : "opacity-40"}`}>
                    Upload
                    <input
                      type="file" className="sr-only" disabled={!canAdd} multiple={limit > 1}
                      aria-label={`Upload ${ROLE_LABEL[role].toLowerCase()}`}
                      accept={mediaTypes(role).join(",")}
                      onChange={(event) => {
                        const files = Array.from(event.currentTarget.files ?? []);
                        event.currentTarget.value = "";
                        void onUpload(role, files);
                      }}
                    />
                  </label>
                  {role !== "audio" && (
                    <button
                      type="button" disabled={!canAdd} onClick={() => setLibraryRole(role)}
                      className="rounded-lg border border-edge px-2.5 py-1 text-xs hover:border-faint disabled:opacity-40"
                    >
                      From library
                    </button>
                  )}
                </div>
              </div>
              {attached.length > 0 && (
                <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                  {attached.map((asset) => {
                    const url = asset.previewUrl ?? asset.url;
                    return (
                      <li key={mediaKey(asset)} className="overflow-hidden rounded-lg border border-edge bg-panel">
                        {url && (role === "video" || role === "previous" ? (
                          <video src={url} controls playsInline preload="metadata" className="h-28 w-full bg-black object-contain" />
                        ) : role === "audio" ? (
                          <audio src={url} controls preload="none" className="w-full" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={asset.name ?? ROLE_LABEL[role]} loading="lazy" className="h-28 w-full bg-black object-contain" />
                        ))}
                        <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs">
                          <span className="truncate" title={asset.name}>{asset.name || (asset.assetId ? "Library file" : "Uploaded file")}</span>
                          {asset.durationSeconds && <span className="shrink-0 text-mute">{asset.durationSeconds.toFixed(1)}s</span>}
                          <button
                            type="button" disabled={uploading} onClick={() => onRemove(asset)}
                            className="shrink-0 rounded px-1 py-0.5 text-mute hover:text-ink disabled:opacity-40"
                            aria-label={`Remove ${asset.name || ROLE_LABEL[role]}`}
                          >
                            Remove
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {children}
      {libraryRole && (
        <LibraryPicker
          role={libraryRole} onClose={() => setLibraryRole(null)}
          onPick={async (asset) => {
            await onLibraryPick(libraryRole, asset);
            setLibraryRole(null);
          }}
        />
      )}
    </section>
  );
}

function LibraryPicker({
  role, onClose, onPick,
}: {
  role: MediaRole;
  onClose: () => void;
  onPick: (asset: ApiLibraryAsset) => Promise<void>;
}) {
  const type = role === "video" || role === "previous" ? "video" : "image";
  const [items, setItems] = useState<ApiGeneration[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<ApiGeneration | null>(null);
  const [files, setFiles] = useState<Array<{ id: string; url: string | null; mimeType: string | null }>>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.listGenerations({ status: "completed", type, limit: "12" })
      .then(({ generations, nextCursor }) => {
        if (!active) return;
        setItems(generations);
        setCursor(nextCursor);
      })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [type]);

  async function loadMore() {
    if (!cursor) return;
    setBusy(true);
    setError("");
    try {
      const page = await api.listGenerations({ status: "completed", type, limit: "12", cursor });
      setItems((previous) => [...previous, ...page.generations]);
      setCursor(page.nextCursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the library.");
    } finally {
      setBusy(false);
    }
  }

  async function select(item: ApiGeneration) {
    setSelected(item);
    setBusy(true);
    setError("");
    try {
      const { assets } = await api.getAssets(item.id);
      setFiles(assets.filter(({ url }) => url));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the files.");
    } finally {
      setBusy(false);
    }
  }

  async function pick(id: string) {
    setBusy(true);
    setError("");
    try {
      const { asset } = await api.libraryAsset(id);
      await onPick(asset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the file.");
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4"
      role="dialog" aria-modal="true" aria-label="Choose library media"
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
    >
      <div className="kibo-scroll max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-edge bg-panel p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{selected ? "Choose an output" : type === "video" ? "Choose a library video" : "Choose a library image"}</h3>
          <button autoFocus type="button" onClick={onClose} className="rounded-lg border border-edge px-3 py-1.5 text-sm">Close</button>
        </div>
        {error && <p className="mb-3 text-sm text-red-300" role="alert">{error}</p>}
        {selected ? (
          <>
            <button type="button" disabled={busy} onClick={() => { setSelected(null); setFiles([]); setError(""); }}
              className="mb-3 text-sm text-accent disabled:opacity-40">
              Back to library
            </button>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {files.map((file, index) => (
                <div key={file.id} className="overflow-hidden rounded-xl border border-edge">
                  {type === "video" ? (
                    <video src={file.url!} controls playsInline preload="metadata" className="h-32 w-full bg-black object-contain" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={file.url!} alt={`Output ${index + 1}`} className="h-32 w-full bg-black object-contain" />
                  )}
                  <button type="button" disabled={busy} onClick={() => void pick(file.id)}
                    className="w-full bg-accent px-3 py-2 text-xs font-semibold text-accent-ink disabled:opacity-40">
                    Use {files.length === 1 ? "this file" : `output ${index + 1}`}
                  </button>
                </div>
              ))}
            </div>
            {!busy && !files.length && !error && <p className="text-sm text-mute">This generation has no stored file.</p>}
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {items.map((item) => (
                <button key={item.id} type="button" disabled={busy} onClick={() => void select(item)}
                  className="overflow-hidden rounded-xl border border-edge bg-panel-2 text-left hover:border-accent disabled:opacity-60">
                  {item.thumbnail_url && type === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.thumbnail_url} alt="" loading="lazy" className="h-24 w-full object-cover" />
                  ) : (
                    <span className="grid h-24 place-items-center text-sm text-mute">{type === "video" ? "Video clip" : "Image"}</span>
                  )}
                  <span className="block truncate px-2 py-2 text-xs">{item.prompt || item.model}</span>
                </button>
              ))}
            </div>
            {!busy && !items.length && !error && <p className="text-sm text-mute">No completed {type === "video" ? "videos" : "images"} yet.</p>}
            {cursor && <button type="button" disabled={busy} onClick={() => void loadMore()} className="mt-3 text-sm text-accent">Load more</button>}
          </>
        )}
        {busy && <p className="mt-3 text-sm text-mute" role="status">Loading…</p>}
      </div>
    </div>
  );
}
