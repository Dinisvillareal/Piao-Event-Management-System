import SaveButton from "../../../components/ui/SaveButton";
import FormDrawer, { FormSection } from "../../../components/ui/FormDrawer";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Home, Users, Plus, Pencil, Trash2, Star, UserPlus, X, AlertCircle, AlertTriangle, ChevronDown, Search, Check } from "lucide-react";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import StatusModal from "../../../components/ui/StatusModal";
import Skeleton from "../../../components/ui/Skeleton";
import { highlightMatches } from "../../../lib/highlight";
import { useLanguage } from "../../../i18n/LanguageContext";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import FilterBar from "../../../components/ui/FilterBar";
import GmailFilter from "../../../components/ui/GmailFilter";
import Portal from "../../../components/ui/Portal";
import PurokSelect from "../../../components/ui/PurokSelect";
import { useCappedLoading } from "../../../hooks/useCappedLoading";

/**
 * Real Household module -- staff pick an existing household (or create one)
 * instead of retyping a free-text household_code, so families stay grouped
 * correctly for household-head SMS notifications (see SmsService).
 */

interface Member {
  id: number;
  user_code: string;
  first_name: string;
  last_name: string;
  middle_name?: string | null;
  contact_number: string;
  is_household_head: boolean;
  role?: "Resident" | "Staff";
}

interface HouseholdAlert {
  id: number;
  code: string;
  address: string | null;
  members_count: number;
}

interface Household {
  id: number;
  code: string;
  address: string | null;
  contact_number: string | null;
  members_count: number;
  members: Member[];
  created_at?: string;
}

const csrfToken = () =>
  decodeURIComponent(
    document.cookie.split("; ").find((r) => r.startsWith("XSRF-TOKEN="))?.split("=")[1] ?? ""
  );

async function api(url: string, options: RequestInit = {}) {
  const res = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": csrfToken(),
      ...(options.headers || {}),
    },
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const message = body?.message || `HTTP ${res.status}`;
    throw new Error(message);
  }
  return body;
}

function fullName(m: Member) {
  return [m.first_name, m.middle_name, m.last_name].filter(Boolean).join(" ");
}

// A resident picker backed by the server: the typed search is matched by the database
// (HouseholdController::unassigned, paged=1) and only the first matches come back.
function useUnassignedSearch(search: string, enabled: boolean, exclude: number | null = null, reloadKey: unknown = 0) {
  const [rows, setRows] = useState<Member[]>([]);
  const [total, setTotal] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(async () => {
      const id = ++seq.current;
      try {
        const qs = new URLSearchParams({ paged: "1", per_page: "30" });
        if (search.trim()) qs.set("search", search.trim());
        if (exclude) qs.set("exclude", String(exclude));
        const res = await api(`/households/unassigned?${qs.toString()}`);
        if (id !== seq.current) return;
        setRows(Array.isArray(res?.data) ? res.data : []);
        setTotal(res?.total ?? 0);
      } catch {
        if (id === seq.current) { setRows([]); setTotal(0); }
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [search, enabled, exclude, reloadKey]);
  return { rows, total };
}

export default function HouseholdsView() {
  const { t } = useLanguage();

  const [households, setHouseholds] = useState<Household[]>([]);
  const [loadTick, setLoadTick] = useState(0); // bumps after every reload so the pickers refetch
  const [addHeadPicked, setAddHeadPicked] = useState<Member | null>(null);
  const [loading, setLoading] = useCappedLoading(true);
  const [search, setSearch] = useState("");
  // Server-side size filter + sort (the list is paginated by the API).
  const [sizeFilter, setSizeFilter] = useState("all");
  const [sortKey, setSortKey] = useState("newest");
  const [matchTotal, setMatchTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);

  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [pickerFor, setPickerFor] = useState<number | null>(null);

  const [editRecord, setEditRecord] = useState<Household | null>(null);
  const [editForm, setEditForm] = useState({ address: "", contact_number: "" });
  // Closing the Edit Household modal (backdrop or Cancel) with unsaved
  // changes asks first instead of silently discarding them.
  const [showEditCancelConfirm, setShowEditCancelConfirm] = useState(false);

  const [deleteRecord, setDeleteRecord] = useState<Household | null>(null);
  const [saving, setSaving] = useState(false);

  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmAdd, setConfirmAdd] = useState(false);
  // Add Household modal: a head is required, extra members are optional.
  const [addOpen, setAddOpen] = useState(false);
  const [addHeadId, setAddHeadId] = useState<number | null>(null);
  const [addMemberIds, setAddMemberIds] = useState<number[]>([]);
  const [addHeadSearch, setAddHeadSearch] = useState("");
  const [addMemberSearch, setAddMemberSearch] = useState("");
  const [showAddCancelConfirm, setShowAddCancelConfirm] = useState(false);
  // Households with no head of household -- live warning for staff.
  const [alerts, setAlerts] = useState<HouseholdAlert[]>([]);
  const [confirmEdit, setConfirmEdit] = useState(false);
  // Pending household-member action waiting on an "Are you sure?" answer.
  const [memberAction, setMemberAction] = useState<
    | { kind: "add" | "remove" | "head"; household: Household; member: Member }
    | null
  >(null);

  const load = async (searchValue = search, pageValue = page) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(pageValue) });
      if (searchValue) qs.set("search", searchValue);
      if (sizeFilter !== "all") qs.set("size", sizeFilter);
      if (sortKey !== "newest") qs.set("sort", sortKey);
      const [list, warn] = await Promise.all([
        api(`/households?${qs.toString()}`),
        api(`/households/alerts`).catch(() => []),
      ]);
      setAlerts(Array.isArray(warn) ? warn : []);
      setHouseholds(Array.isArray(list?.data) ? list.data : []);
      setLastPage(list?.last_page ?? 1);
      setMatchTotal(typeof list?.total === "number" ? list.total : (Array.isArray(list?.data) ? list.data.length : 0));
      setLoadTick((n) => n + 1);
    } catch (e: any) {
      console.error("households load:", e);
      setErrorMessage(e?.message || t("loadHouseholdsFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(search, 1);
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, sizeFilter, sortKey]);

  useEffect(() => {
    load(search, page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // Keep the sidebar's red badge in sync the moment a head is added/removed.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("household-alerts", { detail: alerts.length }));
  }, [alerts]);

  const filteredUnassigned = useUnassignedSearch(memberSearch, pickerFor !== null, null, loadTick).rows;

  const resetAdd = () => {
    setAddOpen(false);
    setAddHeadId(null);
    setAddMemberIds([]);
    setAddHeadSearch("");
    setAddMemberSearch("");
    setShowAddCancelConfirm(false);
    setConfirmAdd(false);
  };

  const openAdd = () => {
    resetAdd();
    setAddOpen(true);
  };

  const isAddDirty = addHeadId !== null || addMemberIds.length > 0;

  const handleCloseAdd = () => {
    if (isAddDirty) setShowAddCancelConfirm(true);
    else resetAdd();
  };

  const addHead = addHeadId !== null ? addHeadPicked : null;

  const headPick = useUnassignedSearch(addHeadSearch, addOpen, null, loadTick);
  const headChoices = headPick.rows;
  const memberPick = useUnassignedSearch(addMemberSearch, addOpen && addHeadId !== null, addHeadId, loadTick);
  const memberChoices = memberPick.rows;

  const pickHead = (id: number) => {
    setAddHeadPicked(headChoices.find((m) => m.id === id) ?? null);
    setAddHeadId(id);
    // The head is always a member already -- never also list them twice.
    setAddMemberIds((prev) => prev.filter((x) => x !== id));
  };

  const toggleAddMember = (id: number) =>
    setAddMemberIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const performAdd = async () => {
    if (addHeadId === null) return;
    setConfirmAdd(false);
    setSaving(true);
    try {
      // Address/contact number come from the head's resident record
      // (Household::backfillFromHead on the backend).
      await api("/households", {
        method: "POST",
        body: JSON.stringify({ head_user_id: addHeadId, member_ids: [addHeadId, ...addMemberIds] }),
      });
      resetAdd();
      await load();
      setSuccessMessage(t("householdAddedSuccess"));
    } catch (e: any) {
      setConfirmAdd(false);
      setErrorMessage(e?.message || t("saveHouseholdFailed"));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (h: Household) => {
    setEditRecord(h);
    setEditForm({ address: h.address ?? "", contact_number: h.contact_number ?? "" });
  };

  // Nothing to submit if the form still matches the household being edited.
  const isEditFormUnchanged = !!editRecord &&
    editForm.address === (editRecord.address ?? "") &&
    editForm.contact_number === (editRecord.contact_number ?? "");

  const handleCloseEdit = () => {
    if (!isEditFormUnchanged) setShowEditCancelConfirm(true);
    else setEditRecord(null);
  };

  const submitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRecord) return;
    if (!editForm.contact_number.trim()) {
      setErrorMessage(t("hhContactRequired"));
      return;
    }
    setConfirmEdit(true);
  };

  const performEdit = async () => {
    if (!editRecord) return;
    setConfirmEdit(false);
    setSaving(true);
    try {
      await api(`/households/${editRecord.id}`, {
        method: "PUT",
        body: JSON.stringify(editForm),
      });
      setEditRecord(null);
      await load();
      setSuccessMessage(t("householdUpdatedSuccess"));
    } catch (e: any) {
      setErrorMessage(e?.message || t("saveHouseholdFailed"));
      // Revert the fields to the household as it actually is, rather
      // than leaving the rejected edit sitting in the form.
      if (editRecord) {
        setEditForm({ address: editRecord.address ?? "", contact_number: editRecord.contact_number ?? "" });
      }
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (reason: string) => {
    if (!deleteRecord) return;
    setSaving(true);
    try {
      await api(`/households/${deleteRecord.id}`, { method: "DELETE", body: JSON.stringify({ reason }) });
      setDeleteRecord(null);
      await load();
      setSuccessMessage(t("householdDeletedSuccess"));
    } catch (e: any) {
      setErrorMessage(e?.message || t("deleteHouseholdFailed"));
    } finally {
      setSaving(false);
    }
  };

  const addMember = async (householdId: number, userId: number) => {
    try {
      await api(`/households/${householdId}/members`, {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
      });
      setPickerFor(null);
      setMemberSearch("");
      await load(search, page);
      setSuccessMessage(t("hhMemberAddedSuccess"));
    } catch (e: any) {
      setErrorMessage(e?.message || t("addMemberFailed"));
    }
  };

  const removeMember = async (householdId: number, userId: number, wasHead: boolean) => {
    try {
      await api(`/households/${householdId}/members/${userId}`, { method: "DELETE" });
      await load(search, page);
      // The head badge on the card already flags a headless household
      // passively, but staff should also know it happened right when
      // they took the action that caused it, not just on next glance.
      setSuccessMessage(wasHead ? t("removedHeadNowUnassigned") : t("hhMemberRemovedSuccess"));
    } catch (e: any) {
      setErrorMessage(e?.message || t("removeMemberFailed"));
    }
  };

  const setHead = async (householdId: number, userId: number) => {
    try {
      await api(`/households/${householdId}/head`, {
        method: "PUT",
        body: JSON.stringify({ user_id: userId }),
      });
      await load(search, page);
      setSuccessMessage(t("hhHeadUpdatedSuccess"));
    } catch (e: any) {
      setErrorMessage(e?.message || t("setHeadFailed"));
    }
  };

  const runMemberAction = async () => {
    if (!memberAction) return;
    const { kind, household, member } = memberAction;
    setMemberAction(null);
    if (kind === "add") await addMember(household.id, member.id);
    else if (kind === "remove") await removeMember(household.id, member.id, member.is_household_head);
    else await setHead(household.id, member.id);
  };

  const memberActionCopy = (() => {
    if (!memberAction) return null;
    const { kind, household, member } = memberAction;
    const name = fullName(member);
    const currentHead = household.members.find((x) => x.is_household_head && x.id !== member.id);
    const fill = (key: string) =>
      t(key)
        .replace("{name}", name)
        .replace("{head}", currentHead ? fullName(currentHead) : "")
        .replace("{code}", household.code);
    if (kind === "add") {
      return { icon: <UserPlus size={32} />, tone: "brand" as const, title: fill("hhConfirmAddMemberTitle"), body: fill("hhConfirmAddMemberBody"), confirm: t("hhYesAddMember") };
    }
    if (kind === "remove") {
      return {
        icon: <X size={32} />,
        tone: "danger" as const,
        title: fill("hhConfirmRemoveMemberTitle"),
        body: fill(member.is_household_head ? "hhConfirmRemoveHeadBody" : "hhConfirmRemoveMemberBody"),
        confirm: t("hhYesRemoveMember"),
      };
    }
    return {
      icon: <Star size={32} />,
      tone: "brand" as const,
      title: fill(currentHead ? "hhConfirmReplaceHeadTitle" : "hhConfirmSetHeadTitle"),
      body: fill(currentHead ? "hhConfirmReplaceHeadBody" : "hhConfirmSetHeadBody"),
      confirm: t(currentHead ? "hhYesReplaceHead" : "hhYesSetHead"),
    };
  })();

  return (
    <div className="space-y-6">
      {/* Full-bleed dark navy wrapper -- matches the Dashboard/Residents
          background and palette. Modals further down stay in the original
          light theme, same scoping used on the Residents page. */}
      <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
      <div className="space-y-6">
      <div className="dash-card rep-plain flex flex-col justify-between gap-4 rounded-[32px] p-5 max-sm:hidden sm:flex-row sm:items-center sm:p-6">
        <div>
          <h1
            className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient"
          >
            {t("householdsTitle")}
          </h1>
          <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("householdsSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          disabled={loading}
          className="btn-live-navy rep-generate group inline-flex max-sm:w-full max-sm:justify-between items-center gap-3 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] pl-6 pr-2 py-2 text-base font-semibold text-white shadow-sm transition-all duration-500 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md shrink-0 disabled:pointer-events-none disabled:opacity-50"
        >
          {t("addHouseholdLabel")}
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors duration-500 ease-out group-hover:bg-white/25">
            <Plus className="h-5 w-5 text-white" />
          </span>
        </button>
      </div>
      {/* Phones: the add button floats (the title card is gone, like Residents). */}
      <button
        type="button"
        onClick={openAdd}
        disabled={loading}
        aria-label={t("addHouseholdLabel")}
        className="fab-phone btn-live-navy sm:hidden"
      >
        <Plus className="h-6 w-6 shrink-0 text-white" />
        <span className="fab-label">{t("fabAdd")}</span>
      </button>

      <div className="res-filter res-nogap rep-plain dash-card rounded-[32px] p-4 sm:p-6">
        <div className="sm:hidden">
        <FilterBar
          search={{ value: search, onChange: setSearch, placeholder: (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches) ? t("searchHouseholdsShort") : t("searchHouseholdsPlaceholder") }}
          filters={[{
            key: "size", label: t("hhSizeLabel"), value: sizeFilter, onChange: setSizeFilter,
            options: [
              { value: "all", label: t("hhSizeAll") },
              { value: "small", label: t("hhSizeSmall") },
              { value: "medium", label: t("hhSizeMedium") },
              { value: "large", label: t("hhSizeLarge") },
            ],
          }]}
          sort={{
            value: sortKey, onChange: setSortKey,
            options: [
              { value: "newest", label: t("sortNewest") },
              { value: "oldest", label: t("sortOldest") },
              { value: "code", label: t("hhSortCode") },
              { value: "members", label: t("sortMostMembers") },
              { value: "members_asc", label: t("hhSortFewest") },
            ],
          }}
          count={loading ? undefined : { shown: households.length, total: matchTotal }}
        />
        </div>
        {/* Desktop: same look as the phone -- the Gmail-style search bar with a filter panel (like Reports). */}
        <div className="max-sm:hidden space-y-4">
          <GmailFilter
            ariaLabel={t("mailFilters")}
            search={search}
            onSearch={setSearch}
            placeholder={t("search")}
            summary={[sizeFilter !== "all" ? t(({ small: "hhSizeSmall", medium: "hhSizeMedium", large: "hhSizeLarge" } as Record<string, string>)[sizeFilter] ?? "hhSizeAll") : "", sortKey !== "newest" ? t(({ oldest: "sortOldest", code: "hhSortCode", members: "sortMostMembers", members_asc: "hhSortFewest" } as Record<string, string>)[sortKey] ?? "sortNewest") : ""].filter(Boolean).join(" · ")}
            clearLabel={t("clearLabel")}
            applyLabel={t("applyLabel")}
            onReset={() => { setSizeFilter("all"); setSortKey("newest"); }}
            rows={[
              { key: "size", label: t("hhSizeLabel"), kind: "select" as const, value: sizeFilter, onChange: (v: string) => setSizeFilter(v as any), options: [
                { value: "all", label: t("hhSizeAll") }, { value: "small", label: t("hhSizeSmall") }, { value: "medium", label: t("hhSizeMedium") }, { value: "large", label: t("hhSizeLarge") },
              ] },
              { key: "sort", label: t("fltSortBy"), kind: "select" as const, value: sortKey, onChange: (v: string) => setSortKey(v as any), options: [
                { value: "newest", label: t("sortNewest") }, { value: "oldest", label: t("sortOldest") }, { value: "code", label: t("hhSortCode") }, { value: "members", label: t("sortMostMembers") }, { value: "members_asc", label: t("hhSortFewest") },
              ] },
            ]}
          />
          {!loading && <p className="px-1 text-xs text-white/60">{t("fltShowing").replace("{shown}", String(households.length)).replace("{total}", String(matchTotal))}</p>}
        </div>
      </div>



      {!loading && alerts.length > 0 && (
        <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 sm:p-5 flex gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-amber-300">{t("hhAlertBannerTitle").replace("{count}", String(alerts.length))}</p>
            <p className="mt-0.5 text-sm text-white/55">{t("hhAlertBannerBody")}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {alerts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => { setSearch(a.code); setExpandedId(a.id); }}
                  title={t("hhAlertAssign")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-black/20 px-3 py-2 text-xs sm:py-1 font-semibold text-amber-200 hover:bg-amber-400/20 transition"
                >
                  <Home className="h-3.5 w-3.5" /> {a.code}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="space-y-3 max-sm:pt-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="dash-card rounded-[28px] p-5 flex items-center gap-4">
              <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
          ))}
        </div>
      ) : households.length === 0 ? (
        <div className="dash-card rounded-[32px] p-10 text-center text-sm text-white/50 italic">
          {t("noHouseholdsFound")}
        </div>
      ) : (
        <div className="space-y-3 max-sm:pt-3">
          {households.map((h) => {
            const expanded = expandedId === h.id;
            const head = h.members?.find((m) => m.is_household_head);
            return (
              <div key={h.id} className="dash-card overflow-hidden rounded-[28px] transition-colors ">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedId(expanded ? null : h.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedId(expanded ? null : h.id);
                    }
                  }}
                  className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10">
                    <Home className="h-[18px] w-[18px] text-white" />
                  </div>
                  <div className="min-w-[140px]">
                    <p className="text-[14px] font-semibold leading-snug text-white">{highlightMatches(h.code, search)}</p>
                    <p className="mt-0.5 text-[12px] text-white/55">{h.address ? highlightMatches(h.address, search) : t("noAddressOnFile")}</p>
                  </div>
                  {/* Phones: the members count sits in the right corner, level with the household code. */}
                  <div className="flex items-center gap-1.5 ml-auto self-start text-[12px] sm:ml-0 sm:self-center text-[#A3C0BC] bg-[#A3C0BC]/10 rounded-full px-3 py-1">
                    <Users className="h-3.5 w-3.5" /> {h.members_count} {t("membersLabel")}
                  </div>
                  {head ? (
                    <span className="inline-flex items-center gap-1 text-[12px] font-normal text-gold-300 bg-gold-500/10 rounded-full px-3 py-1">
                      <Star className="h-3.5 w-3.5 fill-gold-300" /> {highlightMatches(fullName(head), search)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[12px] font-normal text-amber-300 bg-amber-400/10 border border-amber-400/25 rounded-full px-3 py-1">
                      <AlertCircle className="h-3.5 w-3.5" /> {t("noHeadAssigned")}
                    </span>
                  )}
                  {h.contact_number && (
                    <span className="text-[12px] text-white/50">{highlightMatches(h.contact_number, search)}</span>
                  )}

                  <div className="ml-auto flex items-center gap-1">
                    <ChevronDown
                      className={`h-4 w-4 text-white/30 transition-transform ${expanded ? "rotate-180" : ""}`}
                    />
                  </div>
                </div>

                {expanded && (
                  <div className="glass-subpanel border-t border-white/10 bg-black/20 px-5 py-4 space-y-3">
                    {h.members.length === 0 ? (
                      <p className="text-sm text-white/50 italic">{t("noMembersYet")}</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {h.members.map((m) => (
                          <div key={m.id} className="flex items-center gap-2 rounded-full bg-white/[0.05] border border-white/10 pl-3 pr-1.5 py-1.5 text-[13px]">
                            <span className="font-normal text-white">{highlightMatches(fullName(m), search)}</span>
                            {m.role === "Staff" && (
                              <span className="rounded-full bg-gold-400/15 text-gold-300 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">{t("staffBadge")}</span>
                            )}
                            <span className="text-white/40">{highlightMatches(m.user_code, search)}</span>
                            <button
                              type="button"
                              onClick={() => { if (!m.is_household_head) setMemberAction({ kind: "head", household: h, member: m }); }}
                              title={m.is_household_head ? t("headOfHouseholdTitle") : t("setAsHeadLabel")}
                              className={`p-1 rounded-full ${m.is_household_head ? "text-gold-300" : "text-white/25 hover:text-gold-300"}`}
                            >
                              <Star className={`h-3.5 w-3.5 ${m.is_household_head ? "fill-gold-300" : ""}`} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setMemberAction({ kind: "remove", household: h, member: m })}
                              title={t("removeMemberLabel")}
                              className="p-1 rounded-full text-white/25 hover:text-red-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {pickerFor === h.id && (
                      <Portal>
                      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 px-8 backdrop-blur-sm sm:px-4" onClick={() => { setPickerFor(null); setMemberSearch(""); }}>
                      <div className="relative w-full max-w-md space-y-3 rounded-[24px] border border-white/10 bg-[#0A0E1A] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-base font-semibold text-white">{t("addMemberLabel")}</h3>
                        <input
                          autoFocus
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          placeholder={t("searchResidentPlaceholder")}
                          className="gm-bar gm-input w-full rounded-full border-0 px-5 py-3.5 text-base focus:outline-none pr-[4.5rem]"
                        />
                        {memberSearch && (
                          <button
                            type="button"
                            onClick={() => setMemberSearch("")}
                            aria-label={t("clearSearchAria")}
                            title={t("clearLabel")}
                            className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border border-white/10 bg-[#0A0E1A] px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:bg-[#161C2E]"
                          >
                            {t("clearLabel")}
                          </button>
                        )}
                        <div className="max-h-64 overflow-y-auto space-y-1">
                          {filteredUnassigned.length === 0 ? (
                            <p className="text-sm text-white/40 px-2 py-1 italic">{t("noUnassignedResidents")}</p>
                          ) : (
                            filteredUnassigned.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => setMemberAction({ kind: "add", household: h, member: m })}
                                className="w-full text-left text-sm px-3 py-2 rounded-full hover:bg-white/[0.06] flex items-center justify-between gap-2"
                              >
                                <span className="flex items-center gap-1.5 text-white">
                                  {highlightMatches(fullName(m), memberSearch)}
                                  {m.role === "Staff" && (
                                    <span className="rounded-full bg-gold-400/15 text-gold-300 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide">{t("staffBadge")}</span>
                                  )}
                                </span>
                                <span className="text-white/40">{highlightMatches(m.user_code, memberSearch)}</span>
                              </button>
                            ))
                          )}
                        </div>
                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            onClick={() => { setPickerFor(null); setMemberSearch(""); }}
                            className="inline-flex min-h-10 items-center rounded-full border border-slate-300 bg-white px-6 text-sm font-semibold text-slate-900 shadow-sm transition hover:border-slate-400 hover:bg-slate-100 active:scale-95"
                          >
                            {t("cancelLabel")}
                          </button>
                        </div>
                      </div>
                      </div>
                      </Portal>
                    )}
                    {(
                      <div className="hh-acts flex items-center justify-between gap-3 max-sm:justify-end max-sm:gap-2 sm:flex-wrap">
                        <button
                          type="button"
                          onClick={() => setPickerFor(h.id)}
                          aria-label={t("addMemberLabel")}
                          title={t("addMemberLabel")}
                          className="mono-phone group inline-flex items-center gap-3 rounded-full border border-slate-300 bg-white py-1.5 pl-5 pr-1.5 text-[15px] font-semibold text-slate-900 shadow-md transition-all duration-500 ease-out hover:border-slate-400 hover:bg-slate-100 active:scale-95 max-sm:h-10 max-sm:w-10 max-sm:justify-center max-sm:gap-0 max-sm:p-0 max-sm:!border-white max-sm:!bg-white max-sm:!shadow-none"
                        >
                          <span className="max-sm:hidden">{t("addMemberLabel")}</span>
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900/10 transition-colors duration-500 ease-out group-hover:bg-slate-900/15 max-sm:h-auto max-sm:w-auto max-sm:!bg-transparent">
                            <UserPlus className="h-[18px] w-[18px] text-slate-900" />
                          </span>
                        </button>
                        <div className="flex items-center gap-2 shrink-0 sm:gap-1">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openEdit(h); }}
                            className="btn-live-navy mono-phone inline-flex items-center justify-center gap-1.5 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] px-4 py-2 text-sm font-semibold !text-white shadow-sm transition hover:border-[#274A77] active:scale-95 max-sm:h-10 max-sm:w-10 max-sm:p-0"
                            title={t("editLabel")}
                            aria-label={t("editLabel")}
                          >
                            <Pencil className="h-4 w-4" /> <span className="max-sm:hidden">{t("editLabel")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setDeleteRecord(h); }}
                            className="mono-phone inline-flex items-center justify-center gap-1.5 rounded-full border border-red-600 bg-red-600 px-4 py-2 text-sm font-semibold !text-white shadow-sm transition hover:border-red-700 hover:bg-red-700 active:scale-95 max-sm:h-10 max-sm:w-10 max-sm:p-0"
                            title={t("deleteTitle")}
                            aria-label={t("deleteTitle")}
                          >
                            <Trash2 className="h-4 w-4" /> <span className="max-sm:hidden">{t("deleteTitle")}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {lastPage > 1 && ((loading) ? <PagerSkeleton className="justify-center pt-2" /> : (
            <div className="flex justify-center gap-2 pt-2">
              {Array.from({ length: lastPage }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  className={`h-9 w-9 rounded-full text-sm ${p === page ? "bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm font-bold" : "dash-tile text-white/60"}`}
                >
                  {p}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
      </div>
      </div>

      {/* Add Household modal -- a head is required, members optional */}
      {addOpen && (
        <FormDrawer
          phoneLookAlways
          title={t("addHouseholdLabel")}
          subtitle={t("hhAddModalSubtitle")}
          onClose={handleCloseAdd}
          footer={<SaveButton className="w-full" type="button" onClick={() => setConfirmAdd(true)} active={!(saving || addHeadId === null)} title={addHeadId === null ? t("hhChooseHeadError") : undefined}>{t("hhCreateHousehold")}</SaveButton>}
        >
          <FormSection title={t("hhHeadSectionLabel")} className="space-y-3">
            <div><span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-red-300">{t("hhRequiredBadge")}</span></div>
                {addHead && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-500/10 border border-gold-400/25 pl-3.5 pr-2 py-1.5 text-base font-medium text-gold-300">
                    <Star className="h-3.5 w-3.5 fill-gold-300" /> {fullName(addHead)}
                    <button type="button" onClick={() => setAddHeadId(null)} className="p-1 rounded-full hover:text-white" aria-label={t("clearHeadAria")}><X className="h-3.5 w-3.5" /></button>
                  </span>
                )}
                <div className="gm-bar flex h-12 w-full items-center gap-3 rounded-full pl-4 pr-2 transition">
                  <Search className="h-5 w-5 shrink-0" />
                  <input
                    value={addHeadSearch}
                    onChange={(e) => setAddHeadSearch(e.target.value)}
                    placeholder={t("hhSearchHeadPlaceholder")}
                    className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none"
                  />
                  {addHeadSearch && (
                    <button type="button" onClick={() => setAddHeadSearch("")} aria-label={t("clearLabel")} className="gm-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="max-h-60 space-y-1 overflow-y-auto">
                  {headChoices.length === 0 ? (
                    <p className="px-4 py-2.5 text-base text-white/40">{headPick.total === 0 ? t("hhNoAvailableResidents") : t("noUnassignedResidents")}</p>
                  ) : headChoices.map((m) => {
                    const on = m.id === addHeadId;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => pickHead(m.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-full px-4 py-2.5 text-left text-base transition ${on ? "bg-gold-500/15 text-gold-300" : "text-white hover:bg-white/[0.06]"}`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {on ? <Star className="h-4 w-4 fill-gold-300 shrink-0" /> : <span className="h-4 w-4 shrink-0 rounded-full border border-white/25" />}
                          <span className="truncate">{highlightMatches(fullName(m), addHeadSearch)}</span>
                          {m.role === "Staff" && <span className="rounded-full bg-gold-400/15 text-gold-300 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">{t("staffBadge")}</span>}
                        </span>
                        <span className="text-white/40 shrink-0">{m.user_code}</span>
                      </button>
                    );
                  })}
                </div>
          </FormSection>
          <FormSection title={t("hhMembersSectionLabel")} className="space-y-3">
            <div className="flex items-center gap-2"><span className="rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white/60">{t("hhOptionalBadge")}</span>{addMemberIds.length > 0 && <span className="text-xs text-[#A3C0BC]">{addMemberIds.length} {t("hhSelectedCount")}</span>}</div>
                <div className="gm-bar flex h-12 w-full items-center gap-3 rounded-full pl-4 pr-2 transition opacity-50">
                  <Search className="h-5 w-5 shrink-0" />
                  <input
                    value={addMemberSearch}
                    onChange={(e) => setAddMemberSearch(e.target.value)}
                    placeholder={t("hhSearchMembersPlaceholder")}
                    disabled={addHeadId === null}
                    className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none"
                  />
                  {addMemberSearch && (
                    <button type="button" onClick={() => setAddMemberSearch("")} aria-label={t("clearLabel")} className="gm-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="max-h-60 space-y-1 overflow-y-auto">
                  {addHeadId === null ? (
                    <p className="px-1 py-2.5 text-[14px] text-white/40">{t("hhChooseHeadError")}</p>
                  ) : memberChoices.length === 0 ? (
                    <p className="px-4 py-2.5 text-base text-white/40 italic">{t("noUnassignedResidents")}</p>
                  ) : memberChoices.map((m) => {
                    const on = addMemberIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleAddMember(m.id)}
                        className={`w-full flex items-center justify-between gap-2 rounded-full px-4 py-2.5 text-left text-base transition ${on ? "bg-[#A3C0BC]/15 text-[#A3C0BC]" : "text-white hover:bg-white/[0.06]"}`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${on ? "border-[#A3C0BC] bg-[#4FBEB0]" : "border-white/25"}`}>
                            {on && <Check className="h-3 w-3 text-[#0A0E1A]" />}
                          </span>
                          <span className="truncate">{highlightMatches(fullName(m), addMemberSearch)}</span>
                          {m.role === "Staff" && <span className="rounded-full bg-gold-400/15 text-gold-300 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">{t("staffBadge")}</span>}
                        </span>
                        <span className="text-white/40 shrink-0">{m.user_code}</span>
                      </button>
                    );
                  })}
                </div>
            <p className="text-sm text-white/40">{t("hhAutoFillNote")}</p>
          </FormSection>
        </FormDrawer>
      )}

      <ConfirmDialog
        open={showAddCancelConfirm}
        icon={<AlertTriangle size={36} />}
        title={t("unsavedChangesTitle")}
        body={t("unsavedChangesMessage")}
        cancelLabel={t("stayButton")}
        confirmLabel={t("discardCloseButton")}
        tone="warning"
        onCancel={() => setShowAddCancelConfirm(false)}
        onConfirm={resetAdd}
        z={80}
      />

      {/* Edit modal */}
      {editRecord && (
        <FormDrawer
          phoneLookAlways
          title={<>{t("editHouseholdLabel")} -- {editRecord.code}</>}
          onClose={handleCloseEdit}
          onSubmit={submitEdit}
          footer={<SaveButton className="w-full" active={!(saving || isEditFormUnchanged)} title={isEditFormUnchanged ? t("noChangesToSaveHint") : undefined}>{t("saveChanges")}</SaveButton>}
        >
          <FormSection title={t("secHouseholdDetails")} className="space-y-5">
            <div>
              <label className="block text-base font-semibold text-white mb-1.5">{t("addressLabel")}</label>
              <PurokSelect
                value={editForm.address}
                onChange={(purok) => setEditForm((p) => ({ ...p, address: purok }))}
              />
            </div>
            <div>
              <label className="block text-base font-semibold text-white mb-1.5">{t("contactNumberLabel")} <span className="text-red-400">*</span></label>
              <input
                required
                value={editForm.contact_number}
                onChange={(e) => setEditForm((p) => ({ ...p, contact_number: e.target.value }))}
                placeholder={t("householdContactPlaceholder")}
                className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:border-white/40"
              />
            </div>
          </FormSection>
        </FormDrawer>
      )}

      {/* Unsaved-changes guard for the Edit Household modal */}
      {showEditCancelConfirm && (
        <Portal><div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[60] px-4">
          <div className="bg-[#0A0E1A] border border-white/10 rounded-[30px] w-full max-w-md p-6 shadow-2xl text-center max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 text-gold-300 flex justify-center"><AlertTriangle size={40} /></div>
            <h3 className="text-xl font-bold text-gold-300 mb-3">{t("unsavedChangesTitle")}</h3>
            <p className="text-white/50 mb-5">{t("unsavedChangesMessage")}</p>
            <div className="flex justify-center gap-4">
              <button onClick={() => setShowEditCancelConfirm(false)} className="px-5 py-2.5 rounded-full border border-white/15 text-white hover:bg-white/10 transition">{t("stayButton")}</button>
              <button
                onClick={() => {
                  setShowEditCancelConfirm(false);
                  setEditRecord(null);
                  setConfirmEdit(false);
                }}
                className="px-5 py-2.5 rounded-full bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm transition"
              >
                {t("discardCloseButton")}
              </button>
            </div>
          </div>
        </div></Portal>
      )}

      <ConfirmDialog
        open={confirmAdd}
        icon={<Plus size={32} />}
        title={t("confirmAddHouseholdTitle")}
        body={t("hhConfirmCreateBody")
          .replace("{head}", addHead ? fullName(addHead) : "")
          .replace("{count}", String(1 + addMemberIds.length))}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesAdd")}
        onCancel={() => setConfirmAdd(false)}
        onConfirm={performAdd}
        z={80}
      />

      <ConfirmDialog
        open={confirmEdit}
        icon={<Pencil size={32} />}
        title={t("confirmUpdateHouseholdTitle")}
        body={t("confirmUpdateHouseholdBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setConfirmEdit(false)}
        onConfirm={performEdit}
      />

      <ConfirmDialog
        open={!!memberAction && !!memberActionCopy}
        icon={memberActionCopy?.icon ?? <UserPlus size={32} />}
        tone={memberActionCopy?.tone}
        title={memberActionCopy?.title ?? ""}
        body={memberActionCopy?.body ?? ""}
        cancelLabel={t("cancelLabel")}
        confirmLabel={memberActionCopy?.confirm}
        onCancel={() => setMemberAction(null)}
        onConfirm={runMemberAction}
      />

      {/* Delete confirm modal */}
      <ArchiveReasonDialog
        open={!!deleteRecord}
        mode="archive"
        module="household"
        subject={deleteRecord?.code}
        busy={saving}
        z={10000}
        onCancel={() => setDeleteRecord(null)}
        onConfirm={confirmDelete}
      />

      <StatusModal open={!!successMessage} type="success" title={t("successTitle")} message={successMessage || ""} okLabel={t("okLabel")} onClose={() => setSuccessMessage(null)} />
      <StatusModal open={!!errorMessage} type="error" title={t("errorTitle")} message={errorMessage || ""} okLabel={t("okLabel")} onClose={() => setErrorMessage(null)} />
    </div>
  );
}
