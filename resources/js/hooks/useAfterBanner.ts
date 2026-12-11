import { useEffect, useState } from "react";

/**
 * Heavy one-off work (drawing big canvases, building posters/ID cards) must not run while the phone's brand card is fading
 * out and the page is gliding up -- it would freeze that animation. On phones this turns true once the animation is over;
 * on tablets and desktops (no brand card) it is true straight away.
 */
export function useAfterBanner(delayMs = 1700): boolean {
  const [ready, setReady] = useState(() => typeof window === "undefined" || !window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    if (ready) return;
    const id = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(id);
  }, [ready, delayMs]);
  return ready;
}
