import React, { useRef } from "react";
import { ImagePlus } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

/**
 * One photo in a multi-photo field: either one that is already saved on the
 * server (existingIndex = its position in the saved list, cover first) or a
 * file just picked (file + a local blob URL).
 */
export interface PhotoItem {
  id: string;
  url: string;
  file: File | null;
  existingIndex: number | null;
}

export const MAX_PHOTOS = 5;
const MAX_BYTES = 5 * 1024 * 1024;

let uid = 0;
const nextId = () => `photo-${Date.now()}-${uid++}`;

/** Saved photo URLs (cover first) -> items for the field. */
export function photoItemsFromUrls(urls: (string | null | undefined)[] | null | undefined): PhotoItem[] {
  return (urls ?? [])
    .filter((u): u is string => !!u)
    .map((url, i) => ({ id: nextId(), url, file: null, existingIndex: i }));
}

/**
 * Writes the whole photo list into a FormData the way the server expects:
 * photos_sync=1, keep_photos[] = saved ones to keep (in order) and photos[] =
 * newly picked files. Anything saved but not listed gets removed.
 */
export function appendPhotoFields(fd: FormData, items: PhotoItem[]) {
  fd.append("photos_sync", "1");
  items.forEach((it) => {
    if (it.file) fd.append("photos[]", it.file);
    else if (it.existingIndex !== null) fd.append("keep_photos[]", String(it.existingIndex));
  });
}

/** True when the list differs from the saved one (added, removed or reordered by removal). */
export function photoItemsChanged(items: PhotoItem[], savedCount: number): boolean {
  if (items.some((i) => i.file)) return true;
  if (items.length !== savedCount) return true;
  return items.some((it, i) => it.existingIndex !== i);
}

interface PhotoGalleryProps {
  items: PhotoItem[];
  onChange: (items: PhotoItem[]) => void;
  onPreview: (item: PhotoItem, index: number) => void;
  /** Called with a ready-to-show message when a picked file is rejected. */
  onError?: (message: string) => void;
  max?: number;
  /** When false the last remaining photo can't be removed (e.g. a return needs evidence). */
  allowEmpty?: boolean;
  /** Small inline strip (48px thumbnails) for tight rows, e.g. each item in the Release modal. */
  compact?: boolean;
  /** Label for the empty-state button in compact mode. */
  emptyLabel?: string;
}

/**
 * Multi-photo field used by Inventory and Returns: a tidy grid of thumbnails
 * (first one is the cover), each with a clear X to remove it, plus an "Add"
 * tile until the limit is reached. Click a thumbnail to preview it.
 */
export default function PhotoGallery({ items, onChange, onPreview, onError, max = MAX_PHOTOS, allowEmpty = true, compact = false, emptyLabel }: PhotoGalleryProps) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const full = items.length >= max;

  const handlePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length === 0) return;

    const next = [...items];
    let rejected: string | null = null;
    for (const file of picked) {
      if (next.length >= max) {
        rejected = t("photosMaxReached").replace("{n}", String(max));
        break;
      }
      if (!["image/jpeg", "image/png"].includes(file.type)) {
        rejected = t("uploadImageOnly");
        continue;
      }
      if (file.size > MAX_BYTES) {
        rejected = t("photoTooLarge");
        continue;
      }
      next.push({ id: nextId(), url: URL.createObjectURL(file), file, existingIndex: null });
    }
    if (next.length !== items.length) onChange(next);
    if (rejected) onError?.(rejected);
  };

  const remove = (id: string) => {
    const gone = items.find((i) => i.id === id);
    if (gone?.file) URL.revokeObjectURL(gone.url);
    onChange(items.filter((i) => i.id !== id));
  };

  const input = (
    <input ref={inputRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" multiple className="hidden" onChange={handlePick} />
  );

  const BTN = "file-btn inline-flex items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition";
  const BTN_RED = "file-btn file-btn-red inline-flex items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition";
  const BTN_ATTACH = "attach-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition";
  const nameOf = (it: PhotoItem) => {
    if (it.file) return it.file.name;
    if (it.url.startsWith("data:") || it.url.startsWith("blob:")) return "photo";
    try {
      const clean = it.url.split("?")[0].split("#")[0];
      return decodeURIComponent(clean.substring(clean.lastIndexOf("/") + 1)) || "photo";
    } catch {
      return "photo";
    }
  };

  // Each attached photo is just its file name (a link that opens the preview)
  // with plain text Preview and Delete buttons -- no thumbnails, no icons.
  const list = (
    <ul className="w-full space-y-2">
      {items.map((it, i) => (
        <li key={it.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-40">
            <button
              type="button"
              onClick={() => onPreview(it, i)}
              title={t("photoPreviewBtn")}
              className="block max-w-full truncate text-left text-sm font-semibold text-white hover:underline"
            >
              {nameOf(it)}
            </button>
            {i === 0 && <p className="text-xs text-white/50">{t("coverPhotoLabel")}</p>}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => onPreview(it, i)} className={BTN}>
              {t("photoPreviewBtn")}
            </button>
            <button type="button" onClick={() => remove(it.id)} className={BTN_RED}>
              {t("photoDeleteBtn")}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );

  if (compact) {
    return (
      <div className="flex w-full min-w-0 flex-1 flex-col items-start gap-3">
        {input}
        {items.length > 0 && list}
        {!full && (
          <button type="button" onClick={() => inputRef.current?.click()} className={BTN_ATTACH}>
            <ImagePlus className="h-4 w-4" /> {items.length === 0 ? emptyLabel ?? t("choosePhotosLabel") : t("addMorePhotosLabel")}
          </button>
        )}
        {items.length > 0 && (
          <span className="text-xs text-white/45">
            {t("photosCountLabel").replace("{n}", String(items.length)).replace("{max}", String(max))}
          </span>
        )}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3.5">
        {input}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <p className="min-w-0 flex-1 basis-56 text-base text-white/50">{t("noPhotoChosen")}</p>
          <button type="button" onClick={() => inputRef.current?.click()} className="attach-btn inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-base font-semibold transition">
            <ImagePlus className="h-4 w-4" /> {t("choosePhotosLabel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4">
      {input}
      <p className="mb-3 text-sm font-semibold text-white/70">
        {t("photosCountLabel").replace("{n}", String(items.length)).replace("{max}", String(max))}
      </p>
      {list}
      {!full && (
        <button type="button" onClick={() => inputRef.current?.click()} className="attach-btn mt-4 inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-base font-semibold transition">
          <ImagePlus className="h-4 w-4" /> {t("addMorePhotosLabel")}
        </button>
      )}
    </div>
  );
}
