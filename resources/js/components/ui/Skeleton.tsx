// Shared loading placeholder -- a softly pulsing block shaped like the
// content it's standing in for (a bar of text, a circular avatar, a card),
// used everywhere the app used to show a plain spinner while data loads.
// A skeleton gives people a preview of the page's actual shape instead of
// a blank "spinner + nothing" moment, and avoids the layout jump that
// happens when a centered spinner is swapped for the real content.
//
// `dark` picks which surface it's meant to sit on: true (the default) for
// the app's dark navy pages (a light bg-white/10 pulse), false for the
// handful of views still on the original light "paper" background (a
// warm bg-[#E6E0D3]/60 pulse instead). Every caller should pass `dark`
// explicitly to match its own page rather than relying on the default.
export default function Skeleton({
  className = "",
  dark = true,
}: {
  className?: string;
  dark?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md ${dark ? "bg-white/10" : "bg-[#E6E0D3]/60"} ${className}`}
    />
  );
}

/**
 * Placeholder rows for every history / activity log (inventory units, expense
 * and return edit trails). Same card shape as a real log entry -- a pill on the
 * left, two lines of text on the right -- so nothing jumps when data lands.
 */
export function LogRowsSkeleton({ rows = 3, dark = true }: { rows?: number; dark?: boolean }) {
  return (
    <ul className="space-y-3" role="status" aria-busy="true">
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${dark ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-white"}`}>
          <Skeleton dark={dark} className="mt-0.5 h-6 w-20 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">
            <Skeleton dark={dark} className="h-3.5 w-2/3" />
            <Skeleton dark={dark} className="h-3 w-1/2" />
          </div>
        </li>
      ))}
    </ul>
  );
}
