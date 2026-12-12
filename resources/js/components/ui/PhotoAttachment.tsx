import React, { useRef } from "react";
import { ImagePlus } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

interface PhotoAttachmentProps {
  /** A newly picked file (preferred for the name/size shown). */
  file?: File | null;
  /** The saved photo's URL -- shown as a link by its file name, not as a picture. */
  url?: string | null;
  onPick: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPreview: () => void;
  /** Omit when the photo is required and can only be replaced, never removed. */
  onDelete?: () => void;
  /** Overrides the Delete button text (e.g. "Undo change" when it only discards a newly picked photo). */
  deleteLabel?: string;
  /** Label for the pick button when nothing is attached yet. */
  chooseLabel?: string;
  /** "card" = stacked layout for a form's side column. */
  variant?: "row" | "card";
}

const BTN = "file-btn inline-flex items-center justify-center rounded-full px-5 py-2.5 text-base font-semibold transition";
const BTN_ATTACH = "attach-btn inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-base font-semibold transition";
const BTN_RED = "file-btn file-btn-red inline-flex items-center justify-center rounded-full px-5 py-2.5 text-base font-semibold transition";

function fileNameFromUrl(url: string): string {
  if (url.startsWith("data:") || url.startsWith("blob:")) return "photo";
  try {
    const clean = url.split("?")[0].split("#")[0];
    return decodeURIComponent(clean.substring(clean.lastIndexOf("/") + 1)) || "photo";
  } catch {
    return "photo";
  }
}

function formatSize(bytes: number): string {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";
}

/**
 * One consistent "attached photo" row used wherever a photo can be added,
 * replaced, previewed or removed: the photo is listed by its file name (a
 * link that opens the preview) -- no thumbnail, no icons -- with plain text
 * Preview / Replace buttons and a red Delete.
 */
export default function PhotoAttachment({ file, url, onPick, onPreview, onDelete, deleteLabel, chooseLabel, variant = "row" }: PhotoAttachmentProps) {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const has = !!file || !!url;
  const name = file ? file.name : url ? fileNameFromUrl(url) : "";
  const meta = file ? `${t("photoImageKind")} · ${formatSize(file.size)}` : t("savedPhotoLabel");
  const card = variant === "card";

  return (
    <div className={`rounded-2xl border border-white/10 bg-white/[0.03] ${card ? "p-4" : "px-4 py-3.5"}`}>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="hidden" onChange={onPick} />
      <div className={card ? "space-y-4" : "flex flex-wrap items-center gap-x-4 gap-y-3"}>
        <div className={card ? "min-w-0" : "min-w-0 flex-1 basis-56"}>
          {has ? (
            <>
              <button
                type="button"
                onClick={onPreview}
                title={t("photoPreviewBtn")}
                className="block max-w-full truncate text-left text-base font-semibold text-white hover:underline"
              >
                {name}
              </button>
              <p className="text-sm text-white/50">{meta}</p>
            </>
          ) : (
            <p className="text-base text-white/50">{t("noPhotoChosen")}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {has ? (
            <>
              <button type="button" onClick={onPreview} className={BTN}>
                {t("photoPreviewBtn")}
              </button>
              <button type="button" onClick={() => inputRef.current?.click()} className={BTN}>
                {t("photoReplaceBtn")}
              </button>
              {onDelete && (
                <button type="button" onClick={onDelete} className={BTN_RED}>
                  {deleteLabel ?? t("photoDeleteBtn")}
                </button>
              )}
            </>
          ) : (
            <button type="button" onClick={() => inputRef.current?.click()} className={BTN_ATTACH}>
              <ImagePlus className="h-4 w-4" /> {chooseLabel ?? t("choosePhotoLabel")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
