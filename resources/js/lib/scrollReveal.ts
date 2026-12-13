// Phone only: cards and rows that are still below the screen fade in and move up a
// little when you scroll down to them. It plays once per item. Things already on
// screen when a page opens just show normally. Only the page body is touched
// (the staff #staff-content-scroll area and the member .dash-canvas area), so the
// sidebar, header, bottom bar and popups never animate. See the [data-rv] rules
// in app.css. It uses data attributes so React re-renders cannot wipe them.
const SCOPE = "#staff-content-scroll, .dash-canvas";
const ITEMS = ".dash-card, .dash-tile, .dash-row";
const SKIP = "aside, nav, header, [role='dialog'], .fixed, .phone-nav, [data-no-reveal]";

const phone = () => window.matchMedia("(max-width: 639px)").matches;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function startScrollReveal() {
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") return;

  const io = new IntersectionObserver(
    (entries) => {
      let n = 0;
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        el.style.transitionDelay = `${Math.min(n++, 4) * 60}ms`;
        el.setAttribute("data-rv", "in");
        window.setTimeout(() => {
          el.removeAttribute("data-rv");
          el.style.transitionDelay = "";
        }, 900);
      });
    },
    { rootMargin: "0px 0px -6% 0px", threshold: 0.01 },
  );

  const prepare = (el: HTMLElement) => {
    if (el.hasAttribute("data-rv") || el.hasAttribute("data-rv-done")) return;
    el.setAttribute("data-rv-done", "");
    if (!el.closest(SCOPE) || el.closest(SKIP)) return;
    const parent = el.parentElement?.closest(ITEMS);
    if (parent && parent.getAttribute("data-rv") === "hide") return; // it will come in with its parent
    const r = el.getBoundingClientRect();
    if (r.height === 0 || r.top < window.innerHeight) return; // already on screen
    el.setAttribute("data-rv", "hide");
    io.observe(el);
  };

  const scan = (root: ParentNode) => {
    if (!phone() || calm()) return;
    root.querySelectorAll<HTMLElement>(ITEMS).forEach(prepare);
  };

  let queued = false;
  const pending = new Set<Node>();
  const flush = () => {
    queued = false;
    pending.forEach((n) => {
      if (!(n instanceof HTMLElement) || !n.isConnected) return;
      if (n.matches(ITEMS)) prepare(n);
      scan(n);
    });
    pending.clear();
  };

  new MutationObserver((muts) => {
    muts.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) pending.add(n); }));
    if (!queued && pending.size) {
      queued = true;
      requestAnimationFrame(flush);
    }
  }).observe(document.body, { childList: true, subtree: true });

  requestAnimationFrame(() => scan(document));
}
