import React, { useEffect, useRef, useState } from "react";
import SaveButton from "../../../components/ui/SaveButton";
import { Users2, Heart, Tag, Plus, Pencil, Trash2, AlertTriangle } from "lucide-react";
import { MailBottomNav } from "../../../components/ui/MailUI";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import StatusModal from "../../../components/ui/StatusModal";
import Skeleton from "../../../components/ui/Skeleton";
import NumberStepper from "../../../components/ui/NumberStepper";
import FormSelect from "../../../components/ui/FormSelect";
import { useLanguage } from "../../../i18n/LanguageContext";

import { tc } from "../../../lib/contentTranslations";
import Portal from "../../../components/ui/Portal";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
/**
 * Adviser example (Senior Citizen eligibility) — extended to Youth and
 * Solo Parent: this screen lets Staff manage the age brackets, civil
 * statuses, and current statuses used to gate membership eligibility,
 * instead of those being hardcoded in the backend.
 *
 * Civil Status (Single/Married/Widowed/Separated) and Current Status
 * (Solo Parent, etc.) are two independent taxonomies -- a resident's
 * civil status and current status are set separately, and either can be
 * used on its own as a membership eligibility gate.
 */

interface AgeBracket {
  id: number;
  label: string;
  min_age: number;
  max_age: number | null;
  sort_order: number;
}

interface CivilStatus {
  id: number;
  label: string;
  sort_order: number;
}

interface CurrentStatus {
  id: number;
  label: string;
  category?: string;
  sort_order: number;
}

const CS_CATEGORIES = ["employment", "household", "economic", "sector", "other"] as const;

const csrfToken = () =>
  decodeURIComponent(
    document.cookie.split("; ").find((r) => r.startsWith("XSRF-TOKEN="))?.split("=")[1] ?? ""
  );

export default function ProfilingSettingsView() {
  const { t, language } = useLanguage();

  const [ageBrackets, setAgeBrackets] = useState<AgeBracket[]>([]);
  const [civilStatuses, setCivilStatuses] = useState<CivilStatus[]>([]);
  const [currentStatuses, setCurrentStatuses] = useState<CurrentStatus[]>([]);
  const [loading, setLoading] = useCappedLoading(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [bracketForm, setBracketForm] = useState({ id: null as number | null, label: "", min_age: "", max_age: "" });
  const [statusForm, setStatusForm] = useState({ id: null as number | null, label: "" });
  const [currentStatusForm, setCurrentStatusForm] = useState({ id: null as number | null, label: "", category: "other" });
  const [originalBracketForm, setOriginalBracketForm] = useState({ id: null as number | null, label: "", min_age: "", max_age: "" });
  const [originalStatusForm, setOriginalStatusForm] = useState({ id: null as number | null, label: "" });
  const [originalCurrentStatusForm, setOriginalCurrentStatusForm] = useState({ id: null as number | null, label: "", category: "other" });
  const [savingBracket, setSavingBracket] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [savingCurrentStatus, setSavingCurrentStatus] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ type: "bracket" | "civilStatus" | "currentStatus"; id: number; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmBracketSave, setConfirmBracketSave] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<"brackets" | "civil" | "current" | null>(null);
  const [confirmStatusSave, setConfirmStatusSave] = useState(false);
  const [confirmCurrentStatusSave, setConfirmCurrentStatusSave] = useState(false);
  // Section switcher -- three standalone pill buttons (see render below),
  // same "moduling" as the Returns page's Pending/Released/Undone tabs, so
  // only one taxonomy's card is on screen at a time instead of three
  // stacked light cards competing for attention on one long page.
  const [activeTab, setActiveTab] = useState<"brackets" | "civil" | "current">("brackets");
  // Which tab's add/edit pop-up is open (null = none).
  const [formTab, setFormTab] = useState<"brackets" | "civil" | "current" | null>(null);
  // Brief skeleton flash on every tab switch, same pattern as the Returns
  // page's Pending/Released/Undone tabs -- all three lists here are
  // already loaded together up front, so without this a tab click would
  // just swap content instantly instead of feeling like a transition.
  const [tabSwitching, setTabSwitching] = useState(false);
  const tabSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchTab = (tab: "brackets" | "civil" | "current") => {
    setActiveTab(tab);
    setTabSwitching(true);
    if (tabSwitchTimer.current) clearTimeout(tabSwitchTimer.current);
    tabSwitchTimer.current = setTimeout(() => setTabSwitching(false), 350);
  };
  useEffect(() => () => { if (tabSwitchTimer.current) clearTimeout(tabSwitchTimer.current); }, []);

  // Pagination -- each list shows PER_PAGE rows, with its own page number so
  // flipping between tabs keeps your place. A page change flashes the same
  // skeleton the tab switch does.
  const PER_PAGE = typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches ? 1000 : 6;
  const [pages, setPages] = useState({ brackets: 1, civil: 1, current: 1 });
  type ListTab = "brackets" | "civil" | "current";
  const pageCountOf = (n: number) => Math.max(1, Math.ceil(n / PER_PAGE));
  const safePageOf = (tab: ListTab, n: number) => Math.min(pages[tab], pageCountOf(n));
  const pageSlice = <T,>(tab: ListTab, list: T[]): T[] => {
    const start = (safePageOf(tab, list.length) - 1) * PER_PAGE;
    return list.slice(start, start + PER_PAGE);
  };
  const goPage = (tab: ListTab, page: number) => {
    setPages((prev) => ({ ...prev, [tab]: page }));
    setTabSwitching(true);
    if (tabSwitchTimer.current) clearTimeout(tabSwitchTimer.current);
    tabSwitchTimer.current = setTimeout(() => setTabSwitching(false), 350);
  };
  const renderPager = (tab: ListTab, total: number) => {
    const totalPages = pageCountOf(total);
    if (totalPages <= 1) return null;
    const current = safePageOf(tab, total);
    return (
      <div className="flex flex-col sm:flex-row gap-3 justify-between items-center pt-4">
        <p className="text-sm text-white/45 text-center sm:text-left">
          {t("pageOfLabel")} {current} {t("ofPagesLabel")} {totalPages} • {total} {t("recordsLabelShort")} • {PER_PAGE} {t("perPage")}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => goPage(tab, Math.max(1, current - 1))}
            disabled={current === 1}
            aria-label={t("previousPageLabel")}
            className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            ←
          </button>
          <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">{current}</span>
          <button
            type="button"
            onClick={() => goPage(tab, Math.min(totalPages, current + 1))}
            disabled={current === totalPages}
            aria-label={t("nextPageLabel")}
            className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed transition"
          >
            →
          </button>
        </div>
      </div>
    );
  };

  const load = async () => {
    setLoading(true);
    try {
      const [b, c, cs] = await Promise.all([
        fetch("/age-brackets", { headers: { Accept: "application/json" } }).then((r) => r.json()),
        fetch("/civil-statuses", { headers: { Accept: "application/json" } }).then((r) => r.json()),
        fetch("/current-statuses", { headers: { Accept: "application/json" } }).then((r) => r.json()),
      ]);
      setAgeBrackets(Array.isArray(b) ? b : []);
      setCivilStatuses(Array.isArray(c) ? c : []);
      setCurrentStatuses(Array.isArray(cs) ? cs : []);
    } catch (e) {
      console.error("profiling settings load:", e);
      setError(t("loadProfilingSettingsFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const resetBracketForm = () => {
    const empty = { id: null, label: "", min_age: "", max_age: "" };
    setBracketForm(empty);
    setOriginalBracketForm(empty);
    setFormTab(null);
  };
  const resetStatusForm = () => {
    const empty = { id: null, label: "" };
    setStatusForm(empty);
    setOriginalStatusForm(empty);
    setFormTab(null);
  };
  const resetCurrentStatusForm = () => {
    const empty = { id: null, label: "", category: "other" };
    setCurrentStatusForm(empty);
    setOriginalCurrentStatusForm(empty);
    setFormTab(null);
  };
  // Closing a form with typed-in changes asks first (yellow warning) instead of silently throwing them away.
  const requestCloseForm = (kind: "brackets" | "civil" | "current") => {
    const dirty =
      kind === "brackets"
        ? bracketForm.label !== originalBracketForm.label || bracketForm.min_age !== originalBracketForm.min_age || bracketForm.max_age !== originalBracketForm.max_age
        : kind === "civil"
        ? statusForm.label !== originalStatusForm.label
        : currentStatusForm.label !== originalCurrentStatusForm.label || currentStatusForm.category !== originalCurrentStatusForm.category;
    if (!dirty) {
      if (kind === "brackets") resetBracketForm();
      else if (kind === "civil") resetStatusForm();
      else resetCurrentStatusForm();
      return;
    }
    setDiscardTarget(kind);
  };
  const isBracketFormUnchanged =
    !!bracketForm.id &&
    bracketForm.label === originalBracketForm.label &&
    bracketForm.min_age === originalBracketForm.min_age &&
    bracketForm.max_age === originalBracketForm.max_age;
  const isStatusFormUnchanged =
    !!statusForm.id &&
    statusForm.label === originalStatusForm.label;
  const isCurrentStatusFormUnchanged =
    !!currentStatusForm.id &&
    currentStatusForm.label === originalCurrentStatusForm.label &&
    currentStatusForm.category === originalCurrentStatusForm.category;

  // The form now carries noValidate (see below), so the browser's own
  // "please enter a valid value" bubble never fires for the age fields --
  // this is the app's own replacement, with an actual message instead of
  // the old silent no-op when a field was missing.
  const submitBracket = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!bracketForm.label.trim()) {
      setError(t("bracketLabelRequiredError"));
      return;
    }
    if (!/^\d+$/.test(bracketForm.min_age.trim())) {
      setError(t("invalidMinAgeError"));
      return;
    }
    if (bracketForm.max_age.trim() !== "" && !/^\d+$/.test(bracketForm.max_age.trim())) {
      setError(t("invalidMaxAgeError"));
      return;
    }
    if (bracketForm.max_age.trim() !== "" && Number(bracketForm.max_age) < Number(bracketForm.min_age)) {
      setError(t("maxAgeLessThanMinError"));
      return;
    }

    setConfirmBracketSave(true);
  };

  const performSubmitBracket = async () => {
    setConfirmBracketSave(false);
    setSavingBracket(true);
    setError(null);
    try {
      const url = bracketForm.id ? `/age-brackets/${bracketForm.id}` : "/age-brackets";
      const method = bracketForm.id ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": csrfToken(),
        },
        body: JSON.stringify({
          label: bracketForm.label,
          min_age: Number(bracketForm.min_age),
          max_age: bracketForm.max_age === "" ? null : Number(bracketForm.max_age),
        }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. an overlapping age
        // range) instead of a generic message.
        const data = await res.json().catch(() => null);
        const fieldError = data?.errors ? Object.values(data.errors as Record<string, string[]>)[0]?.[0] : undefined;
        setError(data?.message || fieldError || t("saveAgeBracketFailed"));
        if (bracketForm.id) setBracketForm(originalBracketForm);
        return;
      }
      const wasEditing = !!bracketForm.id;
      resetBracketForm();
      load();
      setSuccessMessage(wasEditing ? t("ageBracketUpdatedSuccess") : t("ageBracketAddedSuccess"));
    } catch (e) {
      console.error("save age bracket:", e);
      setError(t("saveAgeBracketFailed"));
      // Revert to what's actually saved instead of leaving the rejected
      // edit sitting in the form.
      if (bracketForm.id) setBracketForm(originalBracketForm);
    } finally {
      setSavingBracket(false);
    }
  };

  const deleteBracket = async (id: number, reason: string) => {
    try {
      const res = await fetch(`/age-brackets/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrfToken() },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. "currently in use by
        // a membership's eligibility rule") instead of a generic message.
        const data = await res.json().catch(() => null);
        setError(data?.message || t("deleteAgeBracketFailed"));
        return;
      }
      load();
      setSuccessMessage(t("ageBracketDeletedSuccess"));
    } catch (e) {
      console.error("delete age bracket:", e);
      setError(t("deleteAgeBracketFailed"));
    }
  };

  const submitStatus = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!statusForm.label.trim()) {
      setError(t("civilStatusLabelRequiredError"));
      return;
    }
    setConfirmStatusSave(true);
  };

  const performSubmitStatus = async () => {
    setConfirmStatusSave(false);
    setSavingStatus(true);
    setError(null);
    try {
      const url = statusForm.id ? `/civil-statuses/${statusForm.id}` : "/civil-statuses";
      const method = statusForm.id ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": csrfToken(),
        },
        body: JSON.stringify({ label: statusForm.label }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. a duplicate label)
        // instead of a generic message.
        const data = await res.json().catch(() => null);
        const fieldError = data?.errors ? Object.values(data.errors as Record<string, string[]>)[0]?.[0] : undefined;
        setError(data?.message || fieldError || t("saveCivilStatusFailed"));
        if (statusForm.id) setStatusForm(originalStatusForm);
        return;
      }
      const wasEditing = !!statusForm.id;
      resetStatusForm();
      load();
      setSuccessMessage(wasEditing ? t("civilStatusUpdatedSuccess") : t("civilStatusAddedSuccess"));
    } catch (e) {
      console.error("save civil status:", e);
      setError(t("saveCivilStatusFailed"));
      // Revert to what's actually saved instead of leaving the rejected
      // edit sitting in the form.
      if (statusForm.id) setStatusForm(originalStatusForm);
    } finally {
      setSavingStatus(false);
    }
  };

  const deleteStatus = async (id: number, reason: string) => {
    try {
      const res = await fetch(`/civil-statuses/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrfToken() },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. "currently in use")
        // instead of a generic message.
        const data = await res.json().catch(() => null);
        setError(data?.message || t("deleteCivilStatusFailed"));
        return;
      }
      load();
      setSuccessMessage(t("civilStatusDeletedSuccess"));
    } catch (e) {
      console.error("delete civil status:", e);
      setError(t("deleteCivilStatusFailed"));
    }
  };

  const submitCurrentStatus = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!currentStatusForm.label.trim()) {
      setError(t("currentStatusLabelRequiredError"));
      return;
    }
    setConfirmCurrentStatusSave(true);
  };

  const performSubmitCurrentStatus = async () => {
    setConfirmCurrentStatusSave(false);
    setSavingCurrentStatus(true);
    setError(null);
    try {
      const url = currentStatusForm.id ? `/current-statuses/${currentStatusForm.id}` : "/current-statuses";
      const method = currentStatusForm.id ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": csrfToken(),
        },
        body: JSON.stringify({ label: currentStatusForm.label, category: currentStatusForm.category }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. a duplicate label)
        // instead of a generic message.
        const data = await res.json().catch(() => null);
        const fieldError = data?.errors ? Object.values(data.errors as Record<string, string[]>)[0]?.[0] : undefined;
        setError(data?.message || fieldError || t("saveCurrentStatusFailed"));
        if (currentStatusForm.id) setCurrentStatusForm(originalCurrentStatusForm);
        return;
      }
      const wasEditing = !!currentStatusForm.id;
      resetCurrentStatusForm();
      load();
      setSuccessMessage(wasEditing ? t("currentStatusUpdatedSuccess") : t("currentStatusAddedSuccess"));
    } catch (e) {
      console.error("save current status:", e);
      setError(t("saveCurrentStatusFailed"));
      // Revert to what's actually saved instead of leaving the rejected
      // edit sitting in the form.
      if (currentStatusForm.id) setCurrentStatusForm(originalCurrentStatusForm);
    } finally {
      setSavingCurrentStatus(false);
    }
  };

  const deleteCurrentStatus = async (id: number, reason: string) => {
    try {
      const res = await fetch(`/current-statuses/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrfToken() },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        // Surface the backend's specific reason (e.g. "currently in use")
        // instead of a generic message.
        const data = await res.json().catch(() => null);
        setError(data?.message || t("deleteCurrentStatusFailed"));
        return;
      }
      load();
      setSuccessMessage(t("currentStatusDeletedSuccess"));
    } catch (e) {
      console.error("delete current status:", e);
      setError(t("deleteCurrentStatusFailed"));
    }
  };

  const confirmPendingDelete = async (reason: string) => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.type === "bracket") {
        await deleteBracket(pendingDelete.id, reason);
      } else if (pendingDelete.type === "civilStatus") {
        await deleteStatus(pendingDelete.id, reason);
      } else {
        await deleteCurrentStatus(pendingDelete.id, reason);
      }
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  return (
    /* Dark-navy "moduling" to match the Returns page: a full-bleed page
       background instead of the old light "paper" cards, with the three
       taxonomies switched between via pill tabs rather than stacked
       vertically, so this reads as one more module of the same system
       instead of a leftover light-themed settings screen. */
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
      {/* Phones: the three lists as a tab row at the top (like Events and Reports). */}
      <MailBottomNav
        ariaLabel="Profiling"
        value={activeTab}
        items={[
            { key: "brackets", label: t("ageBracketsTitle"), icon: Users2, count: ageBrackets.length, tone: "quiet" as const, onSelect: () => switchTab("brackets") },
            { key: "civil", label: t("civilStatusesTitle"), icon: Heart, count: civilStatuses.length, tone: "quiet" as const, onSelect: () => switchTab("civil") },
            { key: "current", label: t("currentStatusesTitle"), icon: Tag, count: currentStatuses.length, tone: "quiet" as const, onSelect: () => switchTab("current") },
          ]}

      />
      <div className="space-y-6">
        <div className="dash-card rounded-[32px] p-5 sm:p-6 max-sm:hidden">
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("profilingSettingsTitle")}</h1>
          <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("profilingSettingsSubtitle")}</p>
        </div>

        {/* Section switcher -- three standalone pill buttons, same pattern
            as the Returns page's Pending/Released/Undone switcher. Only
            one card is rendered at a time, so each taxonomy gets its own
            focused screen instead of competing for space with the other
            two. */}
        <div className="flex flex-wrap gap-2.5 max-sm:hidden">
          <button
            type="button"
            onClick={() => switchTab("brackets")}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold transition ${
              activeTab === "brackets"
                ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm"
                : "dash-card text-white/60 hover:text-white"
            }`}
          >
            <Users2 className="h-4 w-4" />
            {t("ageBracketsTitle")}
            <span
              className={`inline-flex h-5 min-w-[1.375rem] items-center justify-center rounded-full px-1.5 text-xs font-bold ${
                activeTab === "brackets" ? "bg-black/25 text-white" : "bg-white/20 text-white/90"
              }`}
            >
              {ageBrackets.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("civil")}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold transition ${
              activeTab === "civil"
                ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm"
                : "dash-card text-white/60 hover:text-white"
            }`}
          >
            <Heart className="h-4 w-4" />
            {t("civilStatusesTitle")}
            <span
              className={`inline-flex h-5 min-w-[1.375rem] items-center justify-center rounded-full px-1.5 text-xs font-bold ${
                activeTab === "civil" ? "bg-black/25 text-white" : "bg-white/20 text-white/90"
              }`}
            >
              {civilStatuses.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchTab("current")}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold transition ${
              activeTab === "current"
                ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm"
                : "dash-card text-white/60 hover:text-white"
            }`}
          >
            <Tag className="h-4 w-4" />
            {t("currentStatusesTitle")}
            <span
              className={`inline-flex h-5 min-w-[1.375rem] items-center justify-center rounded-full px-1.5 text-xs font-bold ${
                activeTab === "current" ? "bg-black/25 text-white" : "bg-white/20 text-white/90"
              }`}
            >
              {currentStatuses.length}
            </span>
          </button>
        </div>

        {/* Age Brackets -- its own bordered card with a persistent header
            (icon + title + hint), only rendered while its pill above is
            active. Teal accent, matching the app's primary brand accent. */}
        {activeTab === "brackets" && (
        <div className="dash-card phone-flat rounded-[32px] overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-white/10 flex flex-wrap items-center gap-x-3.5 gap-y-4 max-sm:border-b-0 max-sm:px-0 max-sm:pb-3 max-sm:pt-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82] text-white max-sm:hidden">
              <Users2 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display font-extrabold text-white text-[22px] sm:text-[1.125rem]">{t("ageBracketsTitle")}</p>
              <p className="text-[13px] text-white/45">{t("ageBracketsDesc")}</p>
            </div>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetBracketForm(); setFormTab("brackets"); }} className="max-sm:hidden ml-auto inline-flex h-12 shrink-0 items-center gap-2.5 max-sm:ml-0 max-sm:w-full max-sm:basis-full max-sm:flex-row-reverse max-sm:justify-between rounded-full border border-slate-200 bg-white px-6 text-[15px] font-semibold text-slate-700 shadow-[0_10px_24px_rgba(15,23,42,0.18)] transition hover:-translate-y-0.5 hover:bg-slate-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:bg-white disabled:active:scale-100"><Plus className="h-5 w-5" />{t("addAgeBracketLabel")}</button>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetBracketForm(); setFormTab("brackets"); }} aria-label={t("addAgeBracketLabel")} className="fab-phone btn-live-navy sm:hidden print:hidden"><Plus className="h-6 w-6" /><span className="fab-label">{t("fabAdd")}</span></button>
          </div>

          {loading || tabSwitching ? (
            <div className="divide-y divide-white/[0.06]">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3.5 px-5 sm:px-6 py-3.5">
                  <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-2/5" />
                    <Skeleton className="h-3 w-1/4" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="min-w-0">
              {ageBrackets.length > 0 && (
                <ul className="space-y-3 max-sm:space-y-0 group-outline-phone">
                  {pageSlice("brackets", ageBrackets).map((b) => (
                    <li key={b.id} className="plain-row-phone dash-card !shadow-[0_8px_22px_rgba(15,23,42,0.09)] flex items-center justify-between gap-3.5 rounded-[22px] px-4 sm:px-5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="shrink-0 h-10 w-10 rounded-full bg-[#2E8E82]/12 text-[#2E8E82] flex items-center justify-center max-sm:bg-white/10 max-sm:text-white">
                          <Users2 className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[15px] font-semibold text-white truncate">{tc(b.label, language as any)}</p>
                          <p className="text-[13px] text-white/45">{b.min_age} - {b.max_age ?? "∞"} {t("yearsOldSuffix")}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const initial = { id: b.id, label: b.label, min_age: String(b.min_age), max_age: b.max_age === null ? "" : String(b.max_age) };
                            setBracketForm(initial);
                            setFormTab("brackets");
                            setOriginalBracketForm(initial);
                          }}
                          className="mono-phone btn-live-navy inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white shadow-sm transition hover:bg-[#274A77] active:scale-95"
                          title={t("editLabel")}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ type: "bracket", id: b.id, label: b.label })}
                          className="mono-phone inline-flex h-9 w-9 items-center justify-center rounded-full border border-red-600 bg-red-600 text-white shadow-sm transition hover:bg-red-700 active:scale-95"
                          title={t("deleteTitle")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {renderPager("brackets", ageBrackets.length)}
              </div>

              {formTab === "brackets" && (
              <Portal><div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
              <form onSubmit={submitBracket} noValidate className="w-full max-w-lg rounded-[30px] border border-white/10 bg-[#0A0E1A] p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
                <p className="font-display text-2xl font-extrabold text-white">
                  {bracketForm.id ? t("editAgeBracketLabel") : t("addAgeBracketLabel")}
                </p>
                <div className="grid grid-cols-1 gap-3">
                  <div>
                  <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("bracketLabelField")}</label>
                  <input
                    value={bracketForm.label}
                    onChange={(e) => setBracketForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder={t("bracketLabelExample")}
                    className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] rounded-full px-5 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50"
                    required
                  />
                  </div>
                  {/* Our own stepper instead of the browser's native
                      <input type="number"> spinner -- the native arrows
                      follow the OS's own light/dark setting rather than
                      this page's theme, which is why they showed up barely
                      visible against the dark field. */}
                  <div>
                  <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("minAgeField")}</label>
                  <NumberStepper
                    fullWidth
                    min={0}
                    value={bracketForm.min_age}
                    onChange={(v) => setBracketForm((p) => ({ ...p, min_age: v }))}
                    placeholder={t("minAgeExample")}
                    className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] rounded-full pl-5 pr-7 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50"
                  />
                  </div>
                  <div>
                  <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("maxAgeField")}</label>
                  <NumberStepper
                    fullWidth
                    min={0}
                    value={bracketForm.max_age}
                    onChange={(v) => setBracketForm((p) => ({ ...p, max_age: v }))}
                    placeholder={t("maxAgeExample")}
                    className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] rounded-full pl-5 pr-7 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50"
                  />
                  <p className="mt-1.5 px-2 text-xs text-white/45">{t("maxAgeHintText")}</p>
                  </div>
                </div>
                <div className="flex gap-2 justify-end [&>button]:flex-1">
                                      <button type="button" onClick={() => requestCloseForm("brackets")} className="dash-tile inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold text-white/80 hover:text-white transition">
                      {t("cancelLabel")}
                    </button>
                  <SaveButton size="sm" className="w-full whitespace-nowrap" active={!(savingBracket || isBracketFormUnchanged)} title={isBracketFormUnchanged ? t("noChangesToSaveHint") : undefined}>{bracketForm.id ? t("saveChanges") : t("addAgeBracketLabel")}</SaveButton>
                </div>
              </form>
              </div></Portal>
            )}
            </div>
          )}
        </div>
        )}

        {/* Civil Status -- same card/list/form pattern, gold accent to tell
            it apart from Age Brackets at a glance. */}
        {activeTab === "civil" && (
        <div className="dash-card phone-flat rounded-[32px] overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-white/10 flex flex-wrap items-center gap-x-3.5 gap-y-4 max-sm:border-b-0 max-sm:px-0 max-sm:pb-3 max-sm:pt-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82] text-white max-sm:hidden">
              <Heart className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display font-extrabold text-white text-[22px] sm:text-[1.125rem]">{t("civilStatusesTitle")}</p>
              <p className="text-[13px] text-white/45">{t("civilStatusesDesc")}</p>
            </div>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetStatusForm(); setFormTab("civil"); }} className="max-sm:hidden ml-auto inline-flex h-12 shrink-0 items-center gap-2.5 max-sm:ml-0 max-sm:w-full max-sm:basis-full max-sm:flex-row-reverse max-sm:justify-between rounded-full border border-slate-200 bg-white px-6 text-[15px] font-semibold text-slate-700 shadow-[0_10px_24px_rgba(15,23,42,0.18)] transition hover:-translate-y-0.5 hover:bg-slate-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:bg-white disabled:active:scale-100"><Plus className="h-5 w-5" />{t("addCivilStatusLabel")}</button>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetStatusForm(); setFormTab("civil"); }} aria-label={t("addCivilStatusLabel")} className="fab-phone btn-live-navy sm:hidden print:hidden"><Plus className="h-6 w-6" /><span className="fab-label">{t("fabAdd")}</span></button>
          </div>

          {loading || tabSwitching ? (
            <div className="divide-y divide-white/[0.06]">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3.5 px-5 sm:px-6 py-3.5">
                  <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                  <Skeleton className="h-4 w-2/5" />
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="min-w-0">
              {civilStatuses.length > 0 && (
                <ul className="space-y-3 max-sm:space-y-0 group-outline-phone">
                  {pageSlice("civil", civilStatuses).map((s) => (
                    <li key={s.id} className="plain-row-phone dash-card !shadow-[0_8px_22px_rgba(15,23,42,0.09)] flex items-center justify-between gap-3.5 rounded-[22px] px-4 sm:px-5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="shrink-0 h-10 w-10 rounded-full bg-[#2E8E82]/12 text-[#2E8E82] flex items-center justify-center max-sm:bg-white/10 max-sm:text-white">
                          <Heart className="h-4 w-4" />
                        </div>
                        <p className="text-[15px] font-semibold text-white truncate">{tc(s.label, language as any)}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const initial = { id: s.id, label: s.label };
                            setStatusForm(initial);
                            setFormTab("civil");
                            setOriginalStatusForm(initial);
                          }}
                          className="mono-phone btn-live-navy inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white shadow-sm transition hover:bg-[#274A77] active:scale-95"
                          title={t("editLabel")}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ type: "civilStatus", id: s.id, label: s.label })}
                          className="mono-phone inline-flex h-9 w-9 items-center justify-center rounded-full border border-red-600 bg-red-600 text-white shadow-sm transition hover:bg-red-700 active:scale-95"
                          title={t("deleteTitle")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {renderPager("civil", civilStatuses.length)}
              </div>

              {formTab === "civil" && (
              <Portal><div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
              <form onSubmit={submitStatus} noValidate className="w-full max-w-lg rounded-[30px] border border-white/10 bg-[#0A0E1A] p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
                <p className="font-display text-2xl font-extrabold text-white">
                  {statusForm.id ? t("editCivilStatusLabel") : t("addCivilStatusLabel")}
                </p>
                <div className="flex flex-col gap-3">
                  <div>
                  <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("statusLabelField")}</label>
                  <input
                    value={statusForm.label}
                    onChange={(e) => setStatusForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder={t("statusExampleDivorced")}
                    className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] rounded-full px-5 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-gold-400/20 focus:border-gold-400/50"
                    required
                  />
                  </div>
                  <div className="flex gap-2 justify-end [&>button]:flex-1">
                                          <button type="button" onClick={() => requestCloseForm("civil")} className="dash-tile inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold text-white/80 hover:text-white transition">
                        {t("cancelLabel")}
                      </button>
                    <SaveButton size="sm" className="w-full whitespace-nowrap" active={!(savingStatus || isStatusFormUnchanged)} title={isStatusFormUnchanged ? t("noChangesToSaveHint") : undefined}>{statusForm.id ? t("saveChanges") : t("addCivilStatusLabel")}</SaveButton>
                  </div>
                </div>
              </form>
              </div></Portal>
            )}
            </div>
          )}
        </div>
        )}

        {/* Current Status -- same pattern again, sage accent (the app's
            third brand color) so all three tabs are visually distinct. */}
        {activeTab === "current" && (
        <div className="dash-card phone-flat rounded-[32px] overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-white/10 flex flex-wrap items-center gap-x-3.5 gap-y-4 max-sm:border-b-0 max-sm:px-0 max-sm:pb-3 max-sm:pt-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82] text-white max-sm:hidden">
              <Tag className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display font-extrabold text-white text-[22px] sm:text-[1.125rem]">{t("currentStatusesTitle")}</p>
              <p className="text-[13px] text-white/45">{t("currentStatusesDesc")}</p>
            </div>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetCurrentStatusForm(); setFormTab("current"); }} className="max-sm:hidden ml-auto inline-flex h-12 shrink-0 items-center gap-2.5 max-sm:ml-0 max-sm:w-full max-sm:basis-full max-sm:flex-row-reverse max-sm:justify-between rounded-full border border-slate-200 bg-white px-6 text-[15px] font-semibold text-slate-700 shadow-[0_10px_24px_rgba(15,23,42,0.18)] transition hover:-translate-y-0.5 hover:bg-slate-50 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 disabled:hover:bg-white disabled:active:scale-100"><Plus className="h-5 w-5" />{t("addCurrentStatusLabel")}</button>
            <button type="button" disabled={loading || tabSwitching} onClick={() => { resetCurrentStatusForm(); setFormTab("current"); }} aria-label={t("addCurrentStatusLabel")} className="fab-phone btn-live-navy sm:hidden print:hidden"><Plus className="h-6 w-6" /><span className="fab-label">{t("fabAdd")}</span></button>
          </div>

          {loading || tabSwitching ? (
            <div className="divide-y divide-white/[0.06]">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3.5 px-5 sm:px-6 py-3.5">
                  <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                  <Skeleton className="h-4 w-2/5" />
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="min-w-0">
              {currentStatuses.length > 0 && (
                <ul className="space-y-3 max-sm:space-y-0 group-outline-phone">
                  {pageSlice("current", currentStatuses).map((s) => (
                    <li key={s.id} className="plain-row-phone dash-card !shadow-[0_8px_22px_rgba(15,23,42,0.09)] flex items-center justify-between gap-3.5 rounded-[22px] px-4 sm:px-5 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="shrink-0 h-10 w-10 rounded-full bg-[#2E8E82]/12 text-[#2E8E82] flex items-center justify-center max-sm:bg-white/10 max-sm:text-white">
                          <Tag className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[15px] font-semibold text-white truncate">{tc(s.label, language as any)}</p>
                          <p className="text-xs text-white/45 truncate">{t(`csGroup_${s.category ?? "other"}`)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const initial = { id: s.id, label: s.label, category: s.category ?? "other" };
                            setCurrentStatusForm(initial);
                            setFormTab("current");
                            setOriginalCurrentStatusForm(initial);
                          }}
                          className="mono-phone btn-live-navy inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white shadow-sm transition hover:bg-[#274A77] active:scale-95"
                          title={t("editLabel")}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ type: "currentStatus", id: s.id, label: s.label })}
                          className="mono-phone inline-flex h-9 w-9 items-center justify-center rounded-full border border-red-600 bg-red-600 text-white shadow-sm transition hover:bg-red-700 active:scale-95"
                          title={t("deleteTitle")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {renderPager("current", currentStatuses.length)}
              </div>

              {formTab === "current" && (
              <Portal><div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm">
              <form onSubmit={submitCurrentStatus} noValidate className="w-full max-w-lg rounded-[30px] border border-white/10 bg-[#0A0E1A] p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
                <p className="font-display text-2xl font-extrabold text-white">
                  {currentStatusForm.id ? t("editCurrentStatusLabel") : t("addCurrentStatusLabel")}
                </p>
                <div className="flex flex-col gap-3">
                  <div>
                  <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("statusLabelField")}</label>
                  <input
                    value={currentStatusForm.label}
                    onChange={(e) => setCurrentStatusForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder={t("statusExampleSolo")}
                    className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] rounded-full px-5 py-3.5 text-base text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-sage-400/20 focus:border-sage-400/50"
                    required
                  />
                  </div>
                  <div className="w-full">
                    <label className="mb-1.5 block px-2 text-sm font-semibold text-white/70">{t("statusCategoryField")}</label>
                    <FormSelect
                      value={currentStatusForm.category}
                      onChange={(e) => setCurrentStatusForm((p) => ({ ...p, category: e.target.value }))}
                      className="w-full dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] appearance-none rounded-full px-5 py-3.5 pr-11 text-base text-white focus:outline-none focus:ring-2 focus:ring-sage-400/20 focus:border-sage-400/50"
                    >
                      {CS_CATEGORIES.map((c) => (
                        <option key={c} value={c} className="bg-[#0A0E1A] text-white">{t(`csGroup_${c}`)}</option>
                      ))}
                    </FormSelect>
                  </div>
                  <div className="flex gap-2 justify-end [&>button]:flex-1">
                                          <button type="button" onClick={() => requestCloseForm("current")} className="dash-tile inline-flex min-h-11 items-center rounded-full px-5 text-sm font-semibold text-white/80 hover:text-white transition">
                        {t("cancelLabel")}
                      </button>
                    <SaveButton size="sm" className="w-full whitespace-nowrap" active={!(savingCurrentStatus || isCurrentStatusFormUnchanged)} title={isCurrentStatusFormUnchanged ? t("noChangesToSaveHint") : undefined}>{currentStatusForm.id ? t("saveChanges") : t("addCurrentStatusLabel")}</SaveButton>
                  </div>
                </div>
                <p className="text-xs text-white/45">{t("csCategoryHint")}</p>
              </form>
              </div></Portal>
            )}
            </div>
          )}
        </div>
        )}

        <StatusModal z={110} open={!!successMessage} type="success" title={t("successTitle")} message={successMessage || ""} okLabel={t("okLabel")} onClose={() => setSuccessMessage(null)} />
        <StatusModal z={110} open={!!error} type="error" title={t("errorTitle")} message={error || ""} okLabel={t("okLabel")} onClose={() => setError(null)} />

        <ConfirmDialog
          open={confirmBracketSave}
          z={105}
          icon={bracketForm.id ? <Pencil size={32} /> : <Plus size={32} />}
          title={bracketForm.id ? t("confirmUpdateAgeBracketTitle") : t("confirmAddAgeBracketTitle")}
          body={bracketForm.id ? t("confirmUpdateAgeBracketBody") : t("confirmAddAgeBracketBody")}
          cancelLabel={t("cancelLabel")}
          confirmLabel={bracketForm.id ? t("yesUpdate") : t("yesAdd")}
          onCancel={() => setConfirmBracketSave(false)}
          onConfirm={performSubmitBracket}
        />

        <ConfirmDialog
          open={confirmStatusSave}
          z={105}
          icon={statusForm.id ? <Pencil size={32} /> : <Plus size={32} />}
          title={statusForm.id ? t("confirmUpdateCivilStatusTitle") : t("confirmAddCivilStatusTitle")}
          body={statusForm.id ? t("confirmUpdateCivilStatusBody") : t("confirmAddCivilStatusBody")}
          cancelLabel={t("cancelLabel")}
          confirmLabel={statusForm.id ? t("yesUpdate") : t("yesAdd")}
          onCancel={() => setConfirmStatusSave(false)}
          onConfirm={performSubmitStatus}
        />

        <ConfirmDialog
          open={confirmCurrentStatusSave}
          z={105}
          icon={currentStatusForm.id ? <Pencil size={32} /> : <Plus size={32} />}
          title={currentStatusForm.id ? t("confirmUpdateCurrentStatusTitle") : t("confirmAddCurrentStatusTitle")}
          body={currentStatusForm.id ? t("confirmUpdateCurrentStatusBody") : t("confirmAddCurrentStatusBody")}
          cancelLabel={t("cancelLabel")}
          confirmLabel={currentStatusForm.id ? t("yesUpdate") : t("yesAdd")}
          onCancel={() => setConfirmCurrentStatusSave(false)}
          onConfirm={performSubmitCurrentStatus}
        />

        <ConfirmDialog
          open={discardTarget !== null}
          z={110}
          icon={<AlertTriangle size={36} />}
          title={t("unsavedChangesTitle")}
          body={t("profDiscardBody")}
          cancelLabel={t("fbRulesKeepEditing")}
          confirmLabel={t("fbRulesDiscardYes")}
          tone="warning"
          onCancel={() => setDiscardTarget(null)}
          onConfirm={() => {
            if (discardTarget === "brackets") resetBracketForm();
            else if (discardTarget === "civil") resetStatusForm();
            else if (discardTarget === "current") resetCurrentStatusForm();
            setDiscardTarget(null);
          }}
        />

        <ArchiveReasonDialog
          open={!!pendingDelete}
          mode="archive"
          module={pendingDelete?.type === "civilStatus" ? "civil_status" : pendingDelete?.type === "currentStatus" ? "current_status" : "age_bracket"}
          subject={pendingDelete?.label}
          busy={deleting}
          z={10000}
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmPendingDelete}
        />
      </div>
    </div>
  );
}
