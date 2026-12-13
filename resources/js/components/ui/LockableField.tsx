import React from "react";
import { Pencil, Undo2, Lock } from "lucide-react";

interface Props {
  id: string;
  label: string;
  /** What is shown and, once unlocked, edited. */
  value: string;
  /** The saved value: Reset puts it back and locks the field again. */
  original: string;
  /** Unlocked = the person pressed Edit. A locked field can be read and copied but not changed. */
  unlocked: boolean;
  onUnlock: () => void;
  onChange: (value: string) => void;
  onReset: () => void;
  multiline?: boolean;
  rows?: number;
  maxLength?: number;
  required?: boolean;
  optional?: boolean;
  placeholder?: string;
  /** Shown when the field is empty and locked (e.g. "No message"). */
  emptyText?: string;
  error?: string;
  editLabel: string;
  resetLabel: string;
  optionalLabel?: string;
  lockedLabel: string;
  /** Layout hook for the parent grid (e.g. "sm:col-span-2"). */
  className?: string;
}

/**
 * A detail that is shown as it is saved and stays locked until the person chooses to change it. Nothing is
 * sent to the server unless it was edited, so a field left alone can never be changed by accident.
 */
export default function LockableField({
  id, label, value, original, unlocked, onUnlock, onChange, onReset, multiline = false, rows = 3, maxLength,
  required = false, optional = false, placeholder, emptyText, error, editLabel, resetLabel, optionalLabel, lockedLabel, className = "",
}: Props) {
  const changed = unlocked && value.trim() !== original.trim();
  const shared =
    "w-full rounded-2xl border px-5 py-3 text-base transition focus:outline-none " +
    (unlocked
      ? "border-white/20 bg-white/10 text-white placeholder:text-white/40 focus:ring-2 focus:ring-[#A3C0BC]/40"
      : "cursor-not-allowed border-white/10 bg-white/[0.04] text-white/60");

  return (
    <div className={className}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <label htmlFor={id} className="flex flex-wrap items-center gap-x-2 text-base font-semibold text-white">
          {label}{required && <> <span className="req-star">*</span></>}
          {optional && optionalLabel && <span className="whitespace-nowrap text-xs font-medium text-white/45">({optionalLabel})</span>}
        </label>
        {unlocked ? (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 px-3 py-1 text-xs font-semibold text-white/70 transition hover:bg-white/10"
          >
            <Undo2 size={13} aria-hidden /> {resetLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={onUnlock}
            aria-controls={id}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border attach-btn border-white/40 px-3 py-1 text-xs font-semibold text-white transition "
          >
            <Pencil size={13} aria-hidden /> {editLabel}
          </button>
        )}
      </div>

      {multiline ? (
        <textarea
          id={id}
          value={value}
          readOnly={!unlocked}
          aria-readonly={!unlocked}
          rows={rows}
          maxLength={maxLength}
          placeholder={unlocked ? placeholder : emptyText}
          onChange={(e) => onChange(maxLength ? e.target.value.slice(0, maxLength) : e.target.value)}
          className={`${shared} resize-none`}
        />
      ) : (
        <input
          id={id}
          type="text"
          value={value}
          readOnly={!unlocked}
          aria-readonly={!unlocked}
          maxLength={maxLength}
          placeholder={unlocked ? placeholder : emptyText}
          onChange={(e) => onChange(maxLength ? e.target.value.slice(0, maxLength) : e.target.value)}
          className={shared}
        />
      )}

      <div className="mt-1 flex items-center justify-between gap-3 text-xs">
        {error ? (
          <p className="font-semibold text-gold-300">{error}</p>
        ) : (
          <p className="flex items-center gap-1.5 text-white/40">
            {!unlocked && <><Lock size={11} aria-hidden /> {lockedLabel}</>}
          </p>
        )}
        {unlocked && maxLength ? (
          <span className={`tabular-nums ${changed ? "text-[#A3C0BC]" : "text-white/40"}`}>{value.length}/{maxLength}</span>
        ) : null}
      </div>
    </div>
  );
}
