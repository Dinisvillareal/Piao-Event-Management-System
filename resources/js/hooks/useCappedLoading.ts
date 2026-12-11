import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/** The longest a loading skeleton is ever shown on a later round (filter, page switch, refresh), in milliseconds. */
export const SKELETON_MAX_MS = 1000;

/**
 * The longest the FIRST load may show a skeleton. A slow first response must keep the skeleton up -- cutting it at one
 * second used to reveal "No ... yet" empty states and zero counts before any data had arrived. This ceiling only exists
 * so a request that never answers cannot spin forever.
 */
export const SKELETON_FIRST_LOAD_MAX_MS = 20000;

/**
 * Drop-in for `useState(true)` on a "loading" flag: works exactly the same, but the value it hands back turns false
 * once a LATER loading round has been true for SKELETON_MAX_MS, so a skeleton never lingers on filters or page
 * switches. The first load is different: it stays true until the data has really arrived (or the long ceiling above).
 */
export function useCappedLoading(initial = true, maxMs = SKELETON_MAX_MS): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [raw, setRaw] = useState<boolean>(initial);
  const [capped, setCapped] = useState(false);
  // Has a load finished at least once? Until then the short cap does not apply.
  const [settledOnce, setSettledOnce] = useState(!initial);
  useEffect(() => {
    setCapped(false);
    if (!raw) {
      setSettledOnce(true);
      return;
    }
    const id = window.setTimeout(() => setCapped(true), settledOnce ? maxMs : Math.max(maxMs, SKELETON_FIRST_LOAD_MAX_MS));
    return () => window.clearTimeout(id);
  }, [raw, maxMs]); // eslint-disable-line react-hooks/exhaustive-deps
  return [raw && !capped, setRaw];
}
