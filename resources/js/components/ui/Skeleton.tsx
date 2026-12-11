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

/**
 * Loading placeholder for the event card lists (Events in the member and staff portals). Each placeholder is the same
 * bordered card as a real event (`dash-row dash-row-white`), so the page keeps its shape in both themes instead of
 * showing bare grey bars: a "This week" style heading, then cards with a status pill, title, date, place, a line of
 * description, a tag and a footer action.
 */
export function EventCardsSkeleton({ count = 4, withImage = false, cols = "md:grid-cols-2" }: { count?: number; withImage?: boolean; cols?: string }) {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <div className="flex items-center gap-3 border-b border-white/10 pb-3">
        <Skeleton className="h-6 w-1.5 rounded-full" />
        <Skeleton className="h-5 w-32" />
      </div>
      <div className={`grid grid-cols-1 gap-5 ${cols}`}>
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="dash-row dash-row-white relative flex gap-5 rounded-[28px] p-5 sm:p-6">
            {withImage && <Skeleton className="h-20 w-20 shrink-0 rounded-2xl" />}
            <div className="min-w-0 flex-1">
              <Skeleton className="absolute right-4 top-4 h-6 w-16 rounded-full" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="mt-3 h-3 w-2/5" />
              <Skeleton className="mt-2 h-3 w-1/3" />
              <Skeleton className="mt-4 h-3 w-4/5" />
              <Skeleton className="mt-4 h-6 w-40 rounded-full" />
              <div className="mt-4 border-t border-white/10 pt-4">
                <Skeleton className="h-9 w-48 rounded-full" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
