import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/** The longest a loading skeleton is ever shown, in milliseconds. */
export const SKELETON_MAX_MS = 1000;

/**
 * Drop-in for `useState(true)` on a "loading" flag: works exactly the same, but the value it hands back turns false
 * once it has been true for SKELETON_MAX_MS, so a skeleton never stays on screen longer than that.
 * Each new loading round (setLoading(true) again) gets its own full second.
 */
export function useCappedLoading(initial = true, maxMs = SKELETON_MAX_MS): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [raw, setRaw] = useState<boolean>(initial);
  const [capped, setCapped] = useState(false);
  useEffect(() => {
    setCapped(false);
    if (!raw) return;
    const id = window.setTimeout(() => setCapped(true), maxMs);
    return () => window.clearTimeout(id);
  }, [raw, maxMs]);
  return [raw && !capped, setRaw];
}
