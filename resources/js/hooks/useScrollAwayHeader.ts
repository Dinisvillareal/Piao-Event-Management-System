import { useEffect } from "react";

/**
 * Phones: the top header is not pinned. Scrolling the page down moves it out of the way (like the Overview page)
 * and it comes back when you are at the very top again. Uses the same `data-hide-header` switch the
 * Notifications page already uses; Notifications keeps its own Gmail-style behaviour.
 */
export default function useScrollAwayHeader(resetKey: unknown) {
  // New page -> header is back (the new page starts at the top).
  useEffect(() => {
    document.documentElement.removeAttribute("data-hide-header");
  }, [resetKey]);

  useEffect(() => {
    const root = document.documentElement;
    const onScroll = (e: Event) => {
      if (typeof window === "undefined" || window.innerWidth >= 640) { root.removeAttribute("data-hide-header"); return; }
      const el = e.target as HTMLElement | Document | null;
      if (!el || el === document || !(el instanceof HTMLElement)) return;
      // Only the page itself (a big scroller), not menus, pop-ups or small lists.
      if (el.clientHeight < window.innerHeight * 0.5) return;
      if (el.closest(".notify-root, .member-notify-root, .fixed, [role='dialog']")) return;
      const top = el.scrollTop;
      if (top > 40) root.setAttribute("data-hide-header", "1");
      else if (top <= 4) root.removeAttribute("data-hide-header");
    };
    document.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("scroll", onScroll, true); root.removeAttribute("data-hide-header"); };
  }, []);
}
