import type { ReactNode } from "react";

// One card style for the account pages: icon chip + title + short description
// on a header row, a divider, then the content. Keeps every section the same.
export default function SectionCard({
  icon,
  title,
  desc,
  action,
  badge,
  children,
  className = "",
  flatOnPhone = false,
  plain = false,
  titleBold = false,
  contentClass = "",
}: {
  icon: ReactNode;
  title: string;
  desc?: string;
  action?: ReactNode;
  /** Small count pill shown right beside the title. */
  badge?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Phones: no box, no icon chip -- just the title, text and content. */
  flatOnPhone?: boolean;
  /** Every screen size: no box, no icon chip, plain title (the phone look). */
  plain?: boolean;
  /** Show the title in bold even in the plain look. */
  titleBold?: boolean;
  /** Extra classes for the content area. */
  contentClass?: string;
}) {
  return (
    <section className={`dash-card ${plain ? "" : "overflow-hidden "}rounded-[32px] ${plain ? "rep-plain " : ""}${flatOnPhone ? "phone-flat " : ""}${className}`}>
      <header className={`flex items-start gap-3.5 border-b border-white/10 px-5 py-5 sm:px-7${flatOnPhone ? " max-sm:border-b-0 max-sm:px-0 max-sm:pb-1 max-sm:pt-0" : ""}${plain ? " !border-b-0 !px-0 !pb-1 !pt-0" : ""}`}>
        <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82] text-white${flatOnPhone ? " max-sm:hidden" : ""}${plain ? " !hidden" : ""}`}>{icon}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className={`font-display font-extrabold text-white ${flatOnPhone ? "text-[18px] sm:text-[1.125rem] max-sm:!font-sans max-sm:!font-medium" : "text-lg"}${titleBold ? " !font-sans !font-bold max-sm:!font-bold" : plain ? " !font-sans !font-medium" : ""}`}>{title}</h2>
            {badge !== undefined && badge !== null && (
              <span className="inline-flex h-6 min-w-[1.5rem] items-center justify-center rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] px-2 text-xs font-bold !text-white">{badge}</span>
            )}
          </div>
          {desc && <p className="mt-0.5 text-sm text-white/60">{desc}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </header>
      <div className={`p-5 sm:p-7${flatOnPhone ? " max-sm:px-0 max-sm:pb-3 max-sm:pt-4" : ""}${plain ? " !px-0 !pb-3 !pt-4" : ""} ${contentClass}`}>{children}</div>
    </section>
  );
}
