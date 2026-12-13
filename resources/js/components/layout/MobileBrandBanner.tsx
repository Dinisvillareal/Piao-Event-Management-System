import { useEffect, useState } from "react";

/**
 * Phones only: a floating brand card just below the top bar (fixed, the page scrolls underneath it)
 * (logo + "Piao, Zamboanga del Norte / Piao Connect"), like the DOST SEI header.
 * With `autoHideMs` it only shows for that long, then fades up and away, so the page's own first row is not covered.
 */
let inlineStartedAt = 0;

/**
 * Same card, but in the page flow (used on the Overview pages, which have their own phone header instead of the top bar).
 * It shows for `autoHideMs`, then fades and folds its height away so the page closes the gap. A skeleton that is swapped
 * for the real page a moment later continues the same countdown instead of showing the card twice.
 */
export function InlineBrandBanner({ autoHideMs = 1000 }: { autoHideMs?: number }) {
  const [phase, setPhase] = useState<"in" | "out" | "gone">(() => {
    const now = Date.now();
    if (now - inlineStartedAt > autoHideMs + 500) inlineStartedAt = now;
    const elapsed = now - inlineStartedAt;
    return elapsed >= autoHideMs + 500 ? "gone" : elapsed >= autoHideMs ? "out" : "in";
  });

  useEffect(() => {
    const elapsed = Date.now() - inlineStartedAt;
    const out = window.setTimeout(() => setPhase((p) => (p === "gone" ? p : "out")), Math.max(0, autoHideMs - elapsed));
    const gone = window.setTimeout(() => setPhase("gone"), Math.max(0, autoHideMs + 500 - elapsed));
    return () => { window.clearTimeout(out); window.clearTimeout(gone); };
  }, [autoHideMs]);

  if (phase === "gone") return null;

  return (
    <div
      className={`mobile-brand-inline overflow-hidden transition-[max-height,opacity,margin] duration-[450ms] ease-in-out sm:hidden print:hidden ${phase === "out" ? "mb-0 max-h-0 opacity-0" : "mb-3 max-h-24 opacity-100"}`}
    >
      <BrandCard />
    </div>
  );
}

function BrandCard() {
  return (
    <div className="flex h-16 items-center justify-center gap-3 rounded-[22px] brand-banner-glass px-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/95 p-0.5">
        <img src="/logo-removebg-preview.png" alt="Piao Connect" className="h-full w-full object-contain" />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[10.5px] font-normal tracking-normal !text-white/85">Piao, Zamboanga del Norte</span>
        <span className="mt-0.5 block truncate text-[10.5px] font-semibold tracking-normal !text-white">Piao Connect</span>
      </span>
    </div>
  );
}

export default function MobileBrandBanner({ autoHideMs }: { autoHideMs?: number }) {
  const [phase, setPhase] = useState<"in" | "out" | "gone">("in");

  useEffect(() => {
    if (!autoHideMs) return;
    const out = window.setTimeout(() => setPhase("out"), autoHideMs);
    const gone = window.setTimeout(() => setPhase("gone"), autoHideMs + 500);
    return () => { window.clearTimeout(out); window.clearTimeout(gone); };
  }, [autoHideMs]);

  // While the card is up the page leaves room for it; once it is going, the page closes that gap (see app.css, `data-brand-banner`).
  useEffect(() => {
    if (!autoHideMs) return;
    const root = document.documentElement;
    root.setAttribute("data-brand-banner", phase === "in" ? "on" : "off");
    return () => root.removeAttribute("data-brand-banner");
  }, [autoHideMs, phase]);

  if (phase === "gone") return null;

  return (
    <div
      className={`mobile-brand-banner pointer-events-none fixed inset-x-0 top-[73px] z-30 px-4 pt-2 transition-[opacity,transform] duration-[450ms] ease-in-out sm:hidden print:hidden ${phase === "out" ? "-translate-y-4 opacity-0" : "translate-y-0 opacity-100"}`}
    >
      <div className="pointer-events-auto"><BrandCard /></div>
    </div>
  );
}
