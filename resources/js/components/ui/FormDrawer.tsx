import type { FormEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronLeft } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";
import SlideOutGhost from "./SlideOutGhost";

// The shared shell for every staff form that slides in from the right: the
// same layout as Create New Event -- "Cancel" link, centred title and
// subtitle, sections with underlined headings -- but with the save button
// pinned to the bottom of the panel so it never floats mid-screen under a
// short form. Wrap the body in <FormSection> blocks.
// Phones: the back button is just a round arrow, like Facebook's.
const BTN_PHONE = " max-sm:mb-5 max-sm:h-10 max-sm:w-10 max-sm:min-h-0 max-sm:justify-center max-sm:gap-0 max-sm:!p-0";

export default function FormDrawer({
  title,
  subtitle,
  onClose,
  onSubmit,
  footer,
  children,
  z = "z-50",
  wide = false,
  noLogoOnPhone = false,
  flatOnPhone = false,
  facebookOnPhone = false,
  smallTitleOnPhone = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  footer?: ReactNode;
  children: ReactNode;
  z?: string;
  /** A wider content area (for two-column layouts such as the event budget). */
  wide?: boolean;
  /** Phones: leave out the faint logo behind the form. */
  noLogoOnPhone?: boolean;
  /** Phones: no shadows anywhere in the drawer. */
  flatOnPhone?: boolean;
  /** Phones: covers the whole screen (no app header above it), title and description sit left, in plain regular type. */
  facebookOnPhone?: boolean;
  /** Phones: a smaller title and description at the top. */
  smallTitleOnPhone?: boolean;
}) {
  const { t } = useLanguage();
  const panelClass = `resident-form-panel slide-over-in staff-drawer-panel fixed ${z} flex flex-col overflow-hidden bg-[#0A0E1A]${flatOnPhone ? " shadow-flat" : ""}${facebookOnPhone ? " max-sm:!top-0" : ""}${smallTitleOnPhone ? " drawer-title-sm" : ""}`;
  const inner = (
    <>
      <img
        src="/logo-removebg-preview.png"
        alt=""
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[-4rem] right-[-4rem] z-0 h-[28rem] w-[28rem] select-none object-contain opacity-[0.06] sm:h-[40rem] sm:w-[40rem]${noLogoOnPhone ? " max-sm:hidden" : ""}`}
      />
      <div className={`relative z-10 flex-1 overflow-y-auto px-6 py-10 sm:px-12 sm:py-14${wide ? " max-sm:px-8" : ""}${facebookOnPhone ? " max-sm:px-4 max-sm:py-4" : ""}`}>
        <div className={`mx-auto w-full ${wide ? "max-w-[1280px]" : "max-w-5xl"}`}>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("cancel")}
            className={`dash-tile inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 hover:text-white transition mb-8${BTN_PHONE}`}
          >
            <ChevronLeft className="h-4 w-4 max-sm:hidden" /><ArrowLeft className="hidden h-6 w-6 max-sm:block" aria-hidden="true" /><span className="max-sm:hidden">{t("cancel")}</span>
          </button>
          <h1 className={`text-center font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl${facebookOnPhone ? " max-sm:!text-left max-sm:!font-sans max-sm:!font-medium max-sm:!tracking-normal max-sm:!text-[22px]" : ""}`}>{title}</h1>
          {subtitle && <p className={`mx-auto mt-3 max-w-md text-center text-base text-white/60${facebookOnPhone ? " max-sm:mx-0 max-sm:mt-1.5 max-sm:max-w-none max-sm:text-left max-sm:!text-[13px] max-sm:!font-normal" : ""}`}>{subtitle}</p>}
          <div className={`mt-10 space-y-10${facebookOnPhone ? " max-sm:mt-6 max-sm:space-y-7" : ""}`}>{children}</div>
          {/* Phones: the Save button sits at the end of the form and scrolls with it (it is not pinned). */}
          {footer && <div className="mt-8 border-t border-white/10 pt-4 sm:hidden">{footer}</div>}
        </div>
      </div>
      {footer && (
        <div className="relative z-10 shrink-0 border-t border-white/10 bg-[#0A0E1A] px-6 py-4 sm:px-12 max-sm:hidden">
          <div className={`mx-auto w-full ${wide ? "max-w-[1280px]" : "max-w-5xl"}`}>{footer}</div>
        </div>
      )}
    </>
  );
  // Always rendered at the top of <body>, so the panel and its dimmed backdrop
  // cover the whole window from top to bottom no matter which page opened it
  // (a parent with a transform/animation would otherwise offset a "fixed" panel).
  const drawer = (
    <>
      <SlideOutGhost />
      <div className={`staff-drawer-backdrop ${z} bg-black/80${facebookOnPhone ? " max-sm:!top-0" : ""}`} />
      {onSubmit ? (
        <form onSubmit={onSubmit} noValidate className={panelClass}>{inner}</form>
      ) : (
        <div className={panelClass}>{inner}</div>
      )}
    </>
  );
  return typeof document === "undefined" ? drawer : createPortal(drawer, document.body);
}

export function FormSection({ title, children, className = "space-y-4", plainOnPhone = false }: { title: ReactNode; children: ReactNode; className?: string; plainOnPhone?: boolean }) {
  return (
    <section>
      <h2 className={`mb-6 border-b-2 border-white/40 pb-3 text-base font-bold uppercase tracking-wider text-white${plainOnPhone ? " max-sm:!mb-2 max-sm:!border-0 max-sm:!pb-0 max-sm:!text-base max-sm:!font-semibold max-sm:!normal-case max-sm:!tracking-normal" : ""}`}>{title}</h2>
      <div className={className}>{children}</div>
    </section>
  );
}
