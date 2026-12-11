import KpiCard from "../../../components/ui/KpiCard";
import { scrollListIntoView } from "../../../lib/scrollToList";
import SaveButton from "../../../components/ui/SaveButton";
import FormDrawer, { FormSection } from "../../../components/ui/FormDrawer";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import FormSelect from "../../../components/ui/FormSelect";
import { highlightMatches } from "../../../lib/highlight";
import React, { useEffect, useMemo, useState, useRef } from "react";
import { LayoutGrid, List as ListIcon, Package, Plus, X, MapPin, Trash2, Pencil, AlertTriangle, Search, Layers, RefreshCw, Eye, ImagePlus, Filter, ChevronLeft, ChevronRight, CheckCircle2, TrendingDown } from "lucide-react";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import { MailBottomNav, type MailChip } from "../../../components/ui/MailUI";
import FilterBar, { type ExtraChip } from "../../../components/ui/FilterBar";
import QuickTabs from "../../../components/ui/QuickTabs";
import SpeedDial from "../../../components/ui/SpeedDial";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import StatusModal from "../../../components/ui/StatusModal";
import NumberStepper from "../../../components/ui/NumberStepper";
import PhotoAttachment from "../../../components/ui/PhotoAttachment";
import { PhotoItem, photoItemsFromUrls, photoItemsChanged } from "../../../components/ui/PhotoGallery";
import Skeleton from "../../../components/ui/Skeleton";
import PhotoViewer from "../../../components/ui/PhotoViewer";
import api, { apiErrorMessage } from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";
import StatCardSkeleton, { usePageOpenSkeleton } from "../../../components/ui/StatCardSkeleton";

import { tc } from "../../../lib/contentTranslations";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import Portal from "../../../components/ui/Portal";
import UnitsModal from "../../../components/inventory/UnitsModal";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
// An item's condition covers the units still in use. Lost units are a separate
// counter on the item, so "Lost" is only a *filter*, not a condition.
type Condition = "New" | "Good" | "Fair" | "Poor";
type ConditionFilter = Condition | "Lost" | "Damaged";

interface InventoryItem {
  id: number;
  name: string;
  quantity: number;
  // Units reported lost -- separate from `condition`, so a few lost units
  // never mark the still-good ones as Lost.
  lost_quantity: number;
  // Broken units waiting for a repair (not in stock, not lost).
  damaged_quantity?: number;
  // Main condition (the one with the most units) -- kept for filters/reports.
  condition: Condition;
  // In-stock units per condition (they add up to `quantity`), so one item can
  // hold e.g. 45 Good + 15 New instead of needing a duplicate row.
  new_quantity: number;
  good_quantity: number;
  fair_quantity: number;
  poor_quantity: number;
  storage_location: string | null;
  notes: string | null;
  photo_url: string | null;
  // How many units are currently lent out to a still-active event (see
  // InventoryItem::borrows() on the backend). >0 means the item can't be
  // deleted yet -- it has to be returned to Inventory first.
  borrowed_quantity: number;
  // Set when this item is on loan to an event whose date has already
  // passed and nobody has archived it yet -- the item is effectively
  // stuck, since nothing returns it to Inventory automatically.
  overdue_borrow_event: { id: number; name: string; ended_at: string } | null;
}

// Dark-palette badges -- same semantic hue mapping as the light styles
// they replace (teal for good condition, gold for caution, rust/red for
// needing attention), matching the navy/gold/teal system used everywhere
// else (Dashboard, Residents, Households, Events).
const CONDITION_STYLES: Record<Condition, string> = {
  New: "bg-[#4FBEB0]/20 text-[#7DD8CB]",
  Good: "bg-[#4FBEB0]/10 text-[#7DD8CB]",
  Fair: "bg-gold-400/15 text-gold-300",
  Poor: "bg-[#8A3D2C]/25 text-[#E2A088]",
};

const CONDITIONS: Condition[] = ["New", "Good", "Fair", "Poor"];
const COUNT_KEY = { New: "new_quantity", Good: "good_quantity", Fair: "fair_quantity", Poor: "poor_quantity" } as const;

// In-stock units of one item per condition, non-empty ones only. An item with
// nothing in stock still shows its main condition (with 0 units).
const conditionUnits = (item: InventoryItem): { condition: Condition; units: number }[] => {
  const rows = CONDITIONS.map((c) => ({ condition: c, units: Number(item[COUNT_KEY[c]]) || 0 })).filter((r) => r.units > 0);
  return rows.length ? rows : [{ condition: item.condition, units: 0 }];
};

const emptyForm = {
  name: "",
  new_quantity: 0,
  good_quantity: 1,
  fair_quantity: 0,
  poor_quantity: 0,
  storage_location: "",
  notes: "",
};

const formFromItem = (item: InventoryItem) => ({
  name: item.name,
  new_quantity: Number(item.new_quantity) || 0,
  good_quantity: Number(item.good_quantity) || 0,
  fair_quantity: Number(item.fair_quantity) || 0,
  poor_quantity: Number(item.poor_quantity) || 0,
  storage_location: item.storage_location ?? "",
  notes: item.notes ?? "",
});

const CONDITION_LABEL_KEYS: Record<ConditionFilter, string> = {
  New: "conditionNew",
  Good: "conditionGood",
  Fair: "conditionFair",
  Poor: "conditionPoor",
  Lost: "conditionLost",
  Damaged: "conditionDamaged",
};

/**
 * UC-9: Manage Barangay Inventory. Laid out like a live ops dashboard --
 * a KPI strip up top (total items, units on hand, on loan, needing
 * attention) driven by a quietly self-refreshing dataset, and a dense
 * sortable table below for the actual per-item browsing/editing, instead
 * of the card-grid layout this page used previously.
 */
export default function InventoryView() {
  const { t, language } = useLanguage();
  const [items, setItems] = useState<InventoryItem[]>([]);
  // Paging, filtering and sorting happen on the server; these come back with each page.
  const [meta, setMeta] = useState({ total: 0, last_page: 1 });
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});
  const fetchSeq = useRef(0);
  const [loading, setLoading] = useCappedLoading(true);
  // Page-open skeleton for the KPI strip (first load only -- never returns on polls).
  // The skeleton is capped at 1s, so on a slow first response it would give way to "No inventory items yet" and
  // zeros before any data had arrived. These two flags keep the skeletons up until the first real answers land.
  const [listLoadedOnce, setListLoadedOnce] = useState(false);
  const [statsLoadedOnce, setStatsLoadedOnce] = useState(false);
  const statsLoading = usePageOpenSkeleton(loading) || !statsLoadedOnce;
  const [search, setSearch] = useState("");
  const [conditionFilter, setConditionFilter] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  // Closing the Add/Edit Item modal (X, Cancel, or the backdrop) with
  // unsaved changes asks first instead of silently discarding them.
  const [showFormCancelConfirm, setShowFormCancelConfirm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  // Marks lost units as found for one item (see UnitsModal).
  const [unitsItem, setUnitsItem] = useState<InventoryItem | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  // Brief skeleton flash on every page switch, same as Activity Logs --
  // this list paginates client-side so there's nothing to actually wait
  // on, but the flash keeps page switches feeling consistent app-wide.
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  type InvTab = "all" | "on-loan" | "low" | "attention";
  const [invTab, setInvTab] = useState<InvTab>("all");
  const [sortKey, setSortKey] = useState("name-az");
  const filterSwitching = useFilterSwitching([search, conditionFilter, invTab, sortKey]);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listTopRef = useRef<HTMLSpanElement | null>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    setCurrentPage(updater as any);
    scrollListIntoView(listTopRef.current);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  // Phones show every item in one list (no pager); other screens keep 10 per page.
  const [itemsPerPage] = useState(() => (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches ? 100 : 10));
  const [rowView, setRowView] = useState<boolean>(() => {
    try { return window.localStorage.getItem("piao-inventory-view") === "row"; } catch { return false; }
  });
  const pickView = (row: boolean) => {
    setRowView(row);
    try { window.localStorage.setItem("piao-inventory-view", row ? "row" : "box"); } catch { /* ignore */ }
  };

  // Photo state for the Add/Edit form
  // One photo per item: the saved one or a newly picked file (kept as a list
  // of at most one so it shares the save format with the multi-photo fields).
  const [photoItems, setPhotoItems] = useState<PhotoItem[]>([]);

  // Full-size photo viewer (dark themed, matching the rest of the app).
  const [viewingPhoto, setViewingPhoto] = useState<{ url: string; name: string; urls?: string[] } | null>(null);

  // KPI strip data -- deliberately a SEPARATE, always-unfiltered fetch from
  // the search/condition-filtered `items` list below, so the summary
  // numbers at the top of the page stay stable while someone is typing
  // into the search box or narrowing the condition filter, and instead
  // update on their own short interval like a real live dashboard would.
  const [allItems, setAllItems] = useState<InventoryItem[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const fetchStats = async () => {
    try {
      const res = await api.get("/inventory");
      setAllItems(res.data);
      setLastUpdated(new Date());
      setStatsLoadedOnce(true);
    } catch (e) {
      setStatsLoadedOnce(true);
      // Silent -- the KPI strip just keeps showing its last good numbers.
      // The search/filter table below has its own fetchItems, which does
      // surface a real error modal if the API is actually unreachable.
    }
  };

  useEffect(() => {
    fetchStats();
    // Refreshes itself every 20s, but skips a tick while the Add/Edit or
    // Delete modal is open so the KPI numbers don't shift under a staff
    // member who's mid-edit.
    const poll = setInterval(() => {
      if (!showForm && deleteId === null) fetchStats();
    }, 20000);
    return () => clearInterval(poll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showForm, deleteId]);

  useEffect(() => {
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const secondsSinceUpdate = lastUpdated ? Math.max(0, Math.floor((nowTick - lastUpdated.getTime()) / 1000)) : null;
  const lastUpdatedLabel =
    secondsSinceUpdate === null
      ? ""
      : secondsSinceUpdate < 5
      ? t("updatedJustNowLabel")
      : secondsSinceUpdate < 60
      ? t("updatedSecondsAgoLabel").replace("{n}", String(secondsSinceUpdate))
      : t("updatedMinutesAgoLabel").replace("{n}", String(Math.floor(secondsSinceUpdate / 60)));

  const stats = useMemo(() => {
    const totalItems = allItems.length;
    const totalUnits = allItems.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
    const onLoanCount = allItems.filter((i) => i.borrowed_quantity > 0).length;
    const needsAttentionCount = allItems.filter(
      (i) => !!i.overdue_borrow_event || Number(i.poor_quantity) > 0 || (i.lost_quantity ?? 0) > 0 || (i.damaged_quantity ?? 0) > 0
    ).length;
    return { totalItems, totalUnits, onLoanCount, needsAttentionCount };
  }, [allItems]);

  const fetchItems = async () => {
    // Only the newest request may update the screen (typing fast fires several).
    const seq = ++fetchSeq.current;
    setLoading(true);
    try {
      const res = await api.get("/inventory", {
        params: { paged: 1, search, condition: conditionFilter, tab: invTab, sort: sortKey, page: currentPage, per_page: itemsPerPage },
      });
      if (seq !== fetchSeq.current) return;
      const { data, meta: m, counts } = res.data;
      // A page past the end (e.g. after the last row of a page was removed): go back.
      if (m.last_page < currentPage) {
        setCurrentPage(Math.max(1, m.last_page));
        return;
      }
      setItems(data);
      setMeta({ total: m.total, last_page: m.last_page });
      setTabCounts(counts ?? {});
    } catch (e) {
      if (seq === fetchSeq.current) setError(apiErrorMessage(e, t("loadInventoryFailed")));
    } finally {
      if (seq === fetchSeq.current) { setLoading(false); setListLoadedOnce(true); }
    }
  };

  // Any filter change starts again from page 1.
  useEffect(() => {
    setCurrentPage(1);
  }, [search, conditionFilter, invTab, sortKey]);

  useEffect(() => {
    const timer = setTimeout(fetchItems, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, conditionFilter, invTab, sortKey, currentPage]);

  // Keep the open Units drawer in step with fresh stock numbers after a save.
  useEffect(() => {
    setUnitsItem((cur) => (cur ? items.find((i) => i.id === cur.id) ?? cur : cur));
  }, [items]);

  // Quick tabs, sorting and paging are done by the server (see InventoryController::index);
  // each tab's count comes back with the page.
  const tabCount = (k: InvTab) => tabCounts[k] ?? 0;
  const viewItems = items;
  const tabLabels: Record<InvTab, string> = {
    all: t("tabAll"), "on-loan": t("tabOnLoan"), low: t("tabLowStock"), attention: t("tabNeedsAttention"),
  };
  const invTabChips: ExtraChip[] = invTab === "all" ? [] : [{ key: "tab", label: tabLabels[invTab], onRemove: () => setInvTab("all") }];

  const totalPages = Math.max(1, meta.last_page);
  const paginatedItems = viewItems;

  // Nothing to submit if editing an item and the form still matches its
  // original values -- keeps a no-op "Update Item" click (and its own
  // success popup) from firing for a change that never happened. A chosen
  // or removed photo counts as a change too.
  const isFormUnchanged = !!editing && (
    form.name === editing.name &&
    Number(form.new_quantity) === (Number(editing.new_quantity) || 0) &&
    Number(form.good_quantity) === (Number(editing.good_quantity) || 0) &&
    Number(form.fair_quantity) === (Number(editing.fair_quantity) || 0) &&
    Number(form.poor_quantity) === (Number(editing.poor_quantity) || 0) &&
    form.storage_location === (editing.storage_location ?? "") &&
    form.notes === (editing.notes ?? "") &&
    !photoItemsChanged(photoItems, editing.photo_url ? 1 : 0)
  );

  const hasFormChanges = editing
    ? !isFormUnchanged
    : JSON.stringify(form) !== JSON.stringify(emptyForm) || photoItems.length > 0;

  const handleCloseForm = () => {
    if (hasFormChanges) setShowFormCancelConfirm(true);
    else closeForm();
  };

  const baseQuantity = CONDITIONS.reduce((sum, c) => sum + (Number(form[COUNT_KEY[c]]) || 0), 0);
  // Main condition (only used in the saved-message wording): the one holding the most units.
  const mainCondition: Condition = baseQuantity > 0
    ? ([...CONDITIONS].reverse().reduce((best, c) => (Number(form[COUNT_KEY[c]]) > Number(form[COUNT_KEY[best]]) ? c : best), "Poor" as Condition))
    : (editing?.condition ?? "Good");
  const shownQuantity = baseQuantity;
  // Picking a photo replaces the current one -- an item holds exactly one.
  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setError(t("uploadImageOnly"));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(t("photoTooLarge"));
      return;
    }
    const old = photoItems[0];
    if (old?.file) URL.revokeObjectURL(old.url);
    setPhotoItems([{ id: `photo-${Date.now()}`, url: URL.createObjectURL(file), file, existingIndex: null }]);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
    setForm(emptyForm);
    setPhotoItems([]);
  };

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setPhotoItems([]);
    setError(null);
    setShowForm(true);
  };

  const openEdit = (item: InventoryItem) => {
    setEditing(item);
    setForm(formFromItem(item));
    setPhotoItems(photoItemsFromUrls(item.photo_url ? [item.photo_url] : []));
    setError(null);
    setShowForm(true);
  };

  // Form submit only opens the "are you sure" step -- the actual save
  // happens in performSave, once the user confirms. The form now carries
  // noValidate (see below), so this is the ONLY thing standing between a
  // bad value and the API -- the browser's own "please enter a valid
  // value" bubble no longer fires, on purpose, in favor of the app's own
  // error modal below.
  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // An item always keeps at least one photo -- a brand-new item with
    // nothing chosen yet, or an existing item whose photos were all removed
    // -- so this one check covers both the Add and Edit forms.
    if (photoItems.length === 0) {
      setError(t("photoRequiredError"));
      return;
    }
    if (!form.name.trim()) {
      setError(t("itemNameRequiredError"));
      return;
    }
    if (CONDITIONS.some((c) => !Number.isInteger(form[COUNT_KEY[c]]) || form[COUNT_KEY[c]] < 0)) {
      setError(t("invalidQuantityError"));
      return;
    }

    setShowConfirm(true);
  };

  const performSave = async () => {
    setShowConfirm(false);
    setError(null);
    const wasEditing = !!editing;

    try {
      const fd = new FormData();
      fd.append("name", form.name);
      // Units per condition; the server adds them up into the in-stock quantity.
      CONDITIONS.forEach((c) => fd.append(COUNT_KEY[c], String(form[COUNT_KEY[c]])));
      fd.append("quantity", String(baseQuantity));
      if (form.storage_location) fd.append("storage_location", form.storage_location);
      if (form.notes) fd.append("notes", form.notes);

      // An item holds one photo: only send it when a new file was picked.
      if (photoItems[0]?.file) fd.append("photo", photoItems[0].file);

      if (editing) {
        // The counts this form was opened with, so the server can tell if the stock moved meanwhile.
        CONDITIONS.forEach((c) => fd.append(`base_${COUNT_KEY[c]}`, String(Number(editing[COUNT_KEY[c]]) || 0)));
      }

      let archived = false;
      if (editing) {
        fd.append("_method", "PUT");
        const res = await api.post(`/inventory/${editing.id}`, fd);
        archived = !!res?.data?.archived;
      } else {
        await api.post("/inventory", fd);
      }

      closeForm();
      setSuccessMessage(
        archived
          ? t("itemArchivedSuccess").replace("{condition}", mainCondition)
          : wasEditing
          ? t("itemUpdatedSuccess")
          : t("itemAddedSuccess")
      );
      fetchItems();
      fetchStats();
    } catch (e) {
      setError(apiErrorMessage(e, t("saveItemFailed")));
      // Revert to the item's real values instead of leaving the
      // rejected edit sitting in the form.
      if (editing) {
        setForm(formFromItem(editing));
      }
    }
  };


  const [archivingItem, setArchivingItem] = useState(false);
  const handleDelete = async (reason: string) => {
    if (deleteId === null || archivingItem) return;
    setArchivingItem(true);
    try {
      await api.delete(`/inventory/${deleteId}`, { data: { reason } });
      setDeleteId(null);
      setSuccessMessage(t("itemDeletedSuccess"));
      fetchItems();
      fetchStats();
    } catch (e) {
      setDeleteId(null);
      setError(apiErrorMessage(e, t("deleteItemFailed")));
    } finally {
      setArchivingItem(false);
    }
  };

  return (
    <>
    {/* Full-bleed dark navy page -- same technique and palette as the
        Dashboard/Residents/Households/Events pages, so Inventory reads as
        part of the same system instead of the old light "paper" page.
        Confirm/success/error/delete modals further below stay on their
        original light theme, same scoping used on every other staff view. */}
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
    {/* Phones: All / On loan / Low / Needs attention as a tab row at the top (like Reports and Events). */}
    <MailBottomNav
      ariaLabel="Inventory"
      value={invTab}
      items={(["all", "on-loan", "low", "attention"] as InvTab[]).map((k) => ({
        key: k,
        label: tabLabels[k],
        icon: k === "all" ? Package : k === "on-loan" ? RefreshCw : k === "low" ? TrendingDown : AlertTriangle,
        count: listLoadedOnce ? tabCount(k) : 0,
        tone: "quiet" as const,
        onSelect: () => setInvTab(k),
      }))}
    />
    <div className="space-y-6">
      <div className="dash-card flex flex-col justify-between gap-4 rounded-[32px] p-5 max-sm:hidden sm:flex-row sm:items-center sm:p-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("barangayInventory")}</h1>
          <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("inventorySubtitle")}</p>
        </div>
        <div className="flex items-center gap-2.5 max-sm:w-full self-start sm:self-auto shrink-0">
          {/* Genuinely live -- fetchStats() re-polls /inventory every 20s
              (see effect above), this just renders how long ago that last
              landed, ticking every second off nowTick. */}
          <div className="hidden sm:dash-tile dash-mint inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-white/70" title={t("liveLabel")}>
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4FBEB0] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#4FBEB0]" />
            </span>
            {lastUpdatedLabel}
          </div>
          <button
            onClick={openAdd}
            disabled={loading || pageSwitching}
            className="btn-live-navy group inline-flex max-sm:w-full max-sm:justify-between items-center gap-3 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] pl-6 pr-2 py-2 text-base font-semibold text-white shadow-sm transition-all duration-500 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md shrink-0 disabled:pointer-events-none disabled:opacity-50"
          >
            {t("addItem")}
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors duration-500 ease-out group-hover:bg-white/25">
              <Plus className="h-5 w-5 text-white" />
            </span>
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={openAdd}
        disabled={loading || pageSwitching}
        aria-label={t("addItem")}
        className="fab-phone btn-live-navy sm:hidden"
      >
        <Plus className="h-6 w-6 shrink-0 text-white" /><span className="fab-label">{t("fabAdd")}</span>
      </button>

        <div className="report-stagger grid grid-cols-2 gap-3 max-sm:hidden sm:gap-4 lg:grid-cols-4">
          {[
            { value: stats.totalItems, label: t("totalItemsStatLabel"), description: t("totalItemsStatDesc"), icon: Package, gradient: "from-sage-400 to-sage-700" },
            { value: stats.totalUnits, label: t("unitsInStockStatLabel"), description: t("unitsInStockStatDesc"), icon: Layers, gradient: "from-sage-400 to-sage-700" },
            { value: stats.onLoanCount, label: t("onLoanStatLabel"), description: t("onLoanStatDesc"), icon: RefreshCw, gradient: "from-sage-400 to-sage-700" },
            { value: stats.needsAttentionCount, label: t("needsAttentionStatLabel"), description: t("needsAttentionStatDesc"), icon: AlertTriangle, gradient: "from-sage-400 to-sage-700" },
          ].map((card, idx) => statsLoading ? (
            <StatCardSkeleton key={idx} />
          ) : (
            <KpiCard key={idx} value={card.value} label={card.label} description={card.description} icon={card.icon} gradient={card.gradient} delay={idx * 70} />
          ))}
        </div>

      <div className="dash-card space-y-4 rounded-[32px] p-4 max-sm:hidden sm:p-5">
        <SpeedDial
          value={invTab}
          items={(["all", "on-loan", "low", "attention"] as InvTab[]).map((k) => ({
            key: k,
            label: tabLabels[k],
            count: listLoadedOnce ? tabCount(k) : undefined,
            icon: k === "all" ? Package : k === "on-loan" ? RefreshCw : k === "low" ? TrendingDown : AlertTriangle,
            onSelect: () => setInvTab(k),
          }))}
        />
        <PhonePageSearch
          value={search}
          onChange={setSearch}
          placeholder={t("searchInventoryPlaceholder")}
          recentKey="staff-inventory"
          resultCount={listLoadedOnce ? meta.total : undefined}
          chips={[
            {
              key: "condition", label: t("conditionColumn"), value: conditionFilter, defaultValue: "", onChange: (v: string) => setConditionFilter(v as ConditionFilter),
              options: [{ value: "", label: t("allConditions") }, ...(["New", "Good", "Fair", "Poor", "Lost", "Damaged"] as ConditionFilter[]).map((c) => ({ value: c, label: t(CONDITION_LABEL_KEYS[c]) }))],
            },
            {
              key: "sort", label: t("fltSortBy"), value: sortKey, defaultValue: "name-az", onChange: setSortKey,
              options: [
                { value: "name-az", label: t("sortNameAZ") },
                { value: "name-za", label: t("sortNameZA") },
                { value: "qty-high", label: t("sortQtyHigh") },
                { value: "qty-low", label: t("sortQtyLow") },
                { value: "recent", label: t("sortRecentlyAdded") },
              ],
            },
          ] as MailChip[]}
        />
        <FilterBar
          tabsOnPhone={false}
          tabs={
            <QuickTabs
              value={invTab}
              onChange={(k) => setInvTab(k as InvTab)}
              tabs={([
                ["all", false], ["on-loan", false], ["low", true], ["attention", true],
              ] as [InvTab, boolean][]).map(([k, alert]) => ({ key: k, label: tabLabels[k], count: listLoadedOnce ? tabCount(k) : undefined, alert, icon: k === "all" ? <Package /> : k === "on-loan" ? <RefreshCw /> : k === "low" ? <TrendingDown /> : <AlertTriangle /> }))}
            />
          }
          search={{ value: search, onChange: setSearch, placeholder: t("searchInventoryPlaceholder") }}
          filters={[{
            key: "condition", label: t("conditionColumn"), value: conditionFilter, defaultValue: "", onChange: setConditionFilter,
            options: [
              { value: "", label: t("allConditions") },
              ...(["New", "Good", "Fair", "Poor", "Lost", "Damaged"] as ConditionFilter[]).map((c) => ({ value: c, label: t(CONDITION_LABEL_KEYS[c]) })),
            ],
          }]}
          sort={{
            value: sortKey, onChange: setSortKey,
            options: [
              { value: "name-az", label: t("sortNameAZ") },
              { value: "name-za", label: t("sortNameZA") },
              { value: "qty-high", label: t("sortQtyHigh") },
              { value: "qty-low", label: t("sortQtyLow") },
              { value: "recent", label: t("sortRecentlyAdded") },
            ],
          }}
          count={listLoadedOnce ? { shown: meta.total, total: allItems.length || meta.total } : undefined}
          extraChips={invTabChips}
          onClearExtras={() => setInvTab("all")}
        />
      </div>

      {/* Phones: how many items, and the box / row switch (no pager). */}
      <div className="res-nogap flex items-center justify-between gap-3 sm:hidden">
        <p className="text-[12px] text-white/50">{t("fltResults").replace("{n}", String(listLoadedOnce ? meta.total : 0))}</p>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => pickView(true)} aria-label="Row view" aria-pressed={rowView} className={`flex h-10 w-12 items-center justify-center rounded-full transition ${rowView ? "bg-[#3B5B8F] text-white" : "bg-white/10 text-white/75"}`}>
            <ListIcon className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => pickView(false)} aria-label="Box view" aria-pressed={!rowView} className={`flex h-10 w-12 items-center justify-center rounded-full transition ${!rowView ? "bg-[#3B5B8F] text-white" : "bg-white/10 text-white/75"}`}>
            <LayoutGrid className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
      <span ref={listTopRef} className="block h-0 w-0 !m-0 scroll-mt-24" />
      {loading || pageSwitching || !listLoadedOnce ? (
        <div className="dash-card overflow-hidden rounded-[32px]">
          <div className="border-b border-white/10 px-4 py-3">
            <Skeleton className="h-3 w-24" />
          </div>
          <div className="divide-y divide-white/[0.06]">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-16 ml-auto" />
                <Skeleton className="h-4 w-14" />
                <Skeleton className="h-4 w-24 hidden sm:block" />
                <Skeleton className="h-6 w-16 rounded-full" />
              </div>
            ))}
          </div>
        </div>
      ) : viewItems.length === 0 ? (
        <div className="dash-tile rounded-[28px] border border-dashed border-white/15 p-10 text-center text-white/50">
          <Package size={40} className="mx-auto mb-3 text-white/20" />
          <p>{items.length === 0 && !search && !conditionFilter ? t("noInventoryItems") : t("fltNoMatches")}</p>
        </div>
      ) : (
        <>
        {rowView && (
          <ul className="space-y-3 sm:hidden">
            {paginatedItems.map((item) => (
              <li key={item.id} className="dash-card flex items-center gap-3 rounded-[24px] p-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-[#123A38] text-[#7DD8CB]">
                  {item.photo_url ? <img src={item.photo_url} alt="" className="h-full w-full object-cover" /> : <Package className="h-5 w-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-white">{highlightMatches(tc(item.name, language as any), search)}</p>
                  <p className="truncate text-[12px] text-white/50">{item.quantity} {t("inStock")}{item.storage_location ? ` · ${tc(item.storage_location, language as any)}` : ""}</p>
                </div>
                <button type="button" onClick={() => openEdit(item)} aria-label={t("unitEditBtn")} className="btn-live-navy edit-flat-phone flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white">
                  <Pencil className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={`dash-card inv-cards overflow-hidden rounded-[32px]${rowView ? " max-sm:hidden" : ""}`}>
          <div className="overflow-x-auto">
            <table className="rtable w-full text-sm">
              <thead>
                <tr className="border-b border-white/10">
                  <th className="py-3 px-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("itemColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("conditionColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("quantityColumn")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("storageLocationLabel")}</th>
                  <th className="py-3 px-4 text-left text-[11px] font-bold uppercase tracking-wider text-white/55">{t("statusColumn")}</th>
                  <th className="py-3 px-4 text-right text-[11px] font-bold uppercase tracking-wider text-white/55">{t("actionsColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {paginatedItems.map((item) => (
                  <tr key={item.id} className="border-b border-white/[0.06] last:border-0 hover:bg-[#4FBEB0]/[0.06] transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="relative shrink-0">
                          <div className="h-9 w-9 rounded-full bg-[#123A38] border border-white/10 text-[#7DD8CB] overflow-hidden flex items-center justify-center">
                            {item.photo_url ? (
                              <img src={item.photo_url} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <Package className="h-4 w-4" />
                            )}
                          </div>
                          {item.photo_url && (
                            <button
                              type="button"
                              onClick={() => setViewingPhoto({ url: item.photo_url as string, name: item.name })}
                              title={t("viewPhotoLabel")}
                              className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-[#0A0E1A] border border-white/20 text-white/60 hover:text-[#7DD8CB] hover:border-[#4FBEB0]/50 flex items-center justify-center transition"
                            >
                              <Eye className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>
                        <div className="min-w-0 max-w-[280px]">
                          <p className="text-[15px] font-semibold text-white truncate" title={tc(item.name, language as any)}>{highlightMatches(tc(item.name, language as any), search)}</p>
                          {item.notes && (
                            <p className="text-[13px] text-white/40 leading-snug mt-0.5 line-clamp-2" title={tc(item.notes, language as any)}>{highlightMatches(tc(item.notes, language as any), search)}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {conditionUnits(item).map((r) => (
                          <span key={r.condition} className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap [font-variant-numeric:tabular-nums] ${CONDITION_STYLES[r.condition]}`}>
                            {r.units} {t(CONDITION_LABEL_KEYS[r.condition])}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[15px] font-semibold text-white [font-variant-numeric:tabular-nums]">
                      <span className="inline-flex flex-wrap items-center justify-end gap-x-1 gap-y-1">
                      {item.quantity} <span className="font-normal text-[13px] text-white/45">{t("inStock")}</span>
                      {item.lost_quantity > 0 && (
                        <span
                          className="ml-2 inline-flex items-center rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-400 whitespace-nowrap"
                        >
                          {t("lostUnitsBadge").replace("{n}", String(item.lost_quantity))}
                        </span>
                      )}
                      {(item.damaged_quantity ?? 0) > 0 && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-500 whitespace-nowrap">
                          {t("damagedWaitingBadge").replace("{n}", String(item.damaged_quantity))}
                        </span>
                      )}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[15px] text-white/50">
                      {item.storage_location ? (
                        <span className="flex items-center gap-1">
                          <MapPin className="h-4 w-4 shrink-0 text-white/70" /> {tc(item.storage_location, language as any)}
                        </span>
                      ) : "—"}
                    </td>
                    <td className="py-3 px-4">
                      {item.overdue_borrow_event ? (
                        <span
                          className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-500/15 text-red-400 whitespace-nowrap"
                          title={t("overdueBorrowTooltip").replace("{event}", item.overdue_borrow_event.name)}
                        >
                          {t("overdueReturnBadge")}
                        </span>
                      ) : item.borrowed_quantity > 0 ? (
                        <span className="px-2.5 py-1 rounded-full text-xs font-semibold dash-tile text-white/60 whitespace-nowrap">{t("onLoanBadge")}</span>
                      ) : (
                        <span className="text-white/25">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {/* Neutral with a white hover for Edit, red hover for
                          Delete -- matches the icon-only Edit/Delete
                          pairing used elsewhere on the dark pages. Delete
                          is disabled while any units are out on loan --
                          deleting an item an active event still points to
                          would orphan its borrow record (see
                          InventoryController::destroy). */}
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => setUnitsItem(item)}
                          className="mono-phone inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 shadow-sm transition hover:bg-slate-50 sm:h-9 sm:w-9"
                          title={t("unitsButtonTitle")}
                        >
                          <Layers className="h-4 w-4" />
                        </button>
                        <button onClick={() => openEdit(item)} className="btn-live-navy mono-phone inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#1E3A5F] bg-[#1E3A5F] text-white shadow-sm transition hover:bg-[#274A77] sm:h-9 sm:w-9" title={t("editLabel")}>
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => item.borrowed_quantity === 0 && setDeleteId(item.id)}
                          disabled={item.borrowed_quantity > 0}
                          className={`mono-phone inline-flex h-10 w-10 items-center justify-center rounded-full transition sm:h-9 sm:w-9 ${
                            item.borrowed_quantity > 0
                              ? "bg-red-600 text-white cursor-not-allowed opacity-40"
                              : "bg-red-600 text-white shadow-sm hover:bg-red-700"
                          }`}
                          title={item.borrowed_quantity > 0 ? t("itemCurrentlyBorrowedTooltip") : t("removeLabel")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && ((pageSwitching || loading) ? <PagerSkeleton withLabel className="px-4 py-3 border-t border-white/10" /> : (
            <div className="flex flex-col sm:flex-row gap-3 justify-between items-center px-4 py-3 border-t border-white/10 max-sm:hidden">
              <p className="text-sm text-white/45 text-center sm:text-left">
                {t("pageOfLabel")} {currentPage} {t("ofPagesLabel")} {totalPages} • {loading || pageSwitching ? 0 : viewItems.length} {t("recordsShownLabel")}
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => goToPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition"
                >
                  ←
                </button>
                <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold">
                  {currentPage}
                </span>
                <button
                  onClick={() => goToPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition"
                >
                  →
                </button>
              </div>
            </div>
          ))}
        </div>
        </>
      )}
      </div>

      <aside className="space-y-5 max-xl:hidden xl:sticky xl:top-4">
        {([
          {
            key: "attention",
            title: t("needsAttentionStatLabel"),
            sub: t("needsAttentionStatDesc"),
            icon: AlertTriangle,
            rows: allItems.filter((i) => !!i.overdue_borrow_event || Number(i.poor_quantity) > 0 || (i.lost_quantity ?? 0) > 0 || (i.damaged_quantity ?? 0) > 0),
          },
          {
            key: "loan",
            title: t("onLoanStatLabel"),
            sub: t("onLoanStatDesc"),
            icon: RefreshCw,
            rows: allItems.filter((i) => i.borrowed_quantity > 0),
          },
        ] as const).map((sec) => (
          <div key={sec.key} className="dash-card rounded-[32px] p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#2E8E82]">
                <sec.icon className="h-5 w-5 text-white" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-base font-extrabold text-white">{sec.title}</h3>
                <p className="truncate text-xs text-white/50">{sec.sub}</p>
              </div>
              <span className="rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] px-2.5 py-1 text-xs font-bold text-white">{sec.rows.length}</span>
            </div>
            <div className="mt-4 space-y-2">
              {statsLoading ? (
                <Skeleton className="h-14 w-full rounded-2xl" />
              ) : sec.rows.length === 0 ? (
                <p className="dash-tile rounded-2xl px-4 py-5 text-center text-sm text-white/40">—</p>
              ) : (
                sec.rows.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSearch(tc(item.name, language as any))}
                    className="dash-tile flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#4FBEB0]/25 bg-[#4FBEB0]/10 text-[#2E8E82]">
                      {item.photo_url ? <img src={item.photo_url} alt="" className="h-full w-full object-cover" /> : <Package className="h-4 w-4" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-white">{tc(item.name, language as any)}</span>
                      <span className="block truncate text-xs text-white/45">{item.storage_location ? tc(item.storage_location, language as any) : "—"}</span>
                    </span>
                    {sec.key === "attention" ? (
                      <span className="shrink-0 rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-500">
                        {item.overdue_borrow_event
                          ? t("overdueReturnBadge")
                          : (item.lost_quantity ?? 0) > 0
                          ? t("lostUnitsBadge").replace("{n}", String(item.lost_quantity))
                          : (item.damaged_quantity ?? 0) > 0
                          ? t("damagedWaitingBadge").replace("{n}", String(item.damaged_quantity))
                          : `${item.poor_quantity} ${t(CONDITION_LABEL_KEYS.Poor)}`}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-[#4FBEB0]/15 px-2.5 py-1 text-[11px] font-bold text-[#2E8E82]">
                        {item.borrowed_quantity} · {t("onLoanBadge")}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        ))}
      </aside>
      </div>
      </div>
      </div>

      {/* Add/Edit Item modal -- dark navy card, same treatment as the
          Households Edit modal (centered card rather than a full-page
          takeover, since this form is small). */}
      {showForm && (
        <FormDrawer
          title={editing ? t("editItem") : t("addInventoryItem")}
          onClose={handleCloseForm}
          onSubmit={handleFormSubmit}
          footer={<SaveButton className="w-full" active={hasFormChanges} title={!hasFormChanges ? t("noChangesToSaveHint") : undefined}>{editing ? t("updateItem") : t("addItem")}</SaveButton>}
        >
          <div className="grid gap-8 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)] lg:items-start">
          <div className="lg:sticky lg:top-0">
            <label className="mb-2 block text-base font-semibold text-white">{t("photoRequiredLabel")}</label>
            <PhotoAttachment
              variant="card"
              file={photoItems[0]?.file ?? null}
              url={photoItems[0]?.url ?? null}
              onPick={handlePhotoChange}
              onPreview={() => photoItems[0] && setViewingPhoto({ url: photoItems[0].url, name: form.name || t("itemPhotoFallbackLabel") })}
              onDelete={() => setPhotoItems([])}
            />
            <p className="mt-2 text-sm text-white/50">{t("fileHintImage")}</p>
          </div>
          <div className="min-w-0 space-y-10">
          <FormSection title={t("secItemDetails")} className="space-y-5">
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">{t("itemNameRequired")}</label>
                <input required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50" placeholder={t("opsPlaceholderPlasticChairs")} />
              </div>
          </FormSection>
          <FormSection title={t("secStock")} className="space-y-5">
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">{t("conditionUnitsLabel")}</label>
                <div className="grid grid-cols-2 gap-3">
                  {CONDITIONS.map((c) => (
                    <div key={c} className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
                      <span className={`mb-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${CONDITION_STYLES[c]}`}>{t(CONDITION_LABEL_KEYS[c])}</span>
                      <NumberStepper
                        min={0}
                        fullWidth
                        value={String(form[COUNT_KEY[c]])}
                        onChange={(v) => setForm((p) => ({ ...p, [COUNT_KEY[c]]: Math.max(0, Math.floor(Number(v) || 0)) }))}
                        className="w-full rounded-full border border-white/25 bg-white/10 pl-4 pr-7 py-3 text-base font-sans text-white [font-variant-numeric:tabular-nums] placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50" />
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between rounded-2xl border border-[#4FBEB0]/25 bg-[#4FBEB0]/[0.07] px-4 py-3 [font-variant-numeric:tabular-nums]">
                  <span className="text-sm font-semibold text-white/70">{t("totalInStockLabel")}</span>
                  <span className="text-xl font-extrabold text-white">{shownQuantity}</span>
                </div>
              </div>
              {editing && (
                <p className="text-sm text-white/45">{t("editStockHint")}</p>
              )}
          </FormSection>
          <FormSection title={t("secAdditionalInfo")} className="space-y-5">
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">{t("storageLocationLabel")}</label>
                <input value={form.storage_location} onChange={(e) => setForm((p) => ({ ...p, storage_location: e.target.value }))} className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50" placeholder={t("storageLocationPlaceholder")} />
              </div>
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">{t("notesLabel")}</label>
                <textarea value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} className="w-full rounded-3xl border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/20 focus:border-[#4FBEB0]/50" rows={3} />
              </div>
          </FormSection>
          </div>
          </div>
        </FormDrawer>
      )}

      {/* Unsaved-changes guard for the Add/Edit Item modal */}
      {showFormCancelConfirm && (
        <Portal><div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[60] px-4">
          <div className="bg-[#0A0E1A] border border-white/10 rounded-[30px] w-full max-w-md p-6 shadow-2xl text-center max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 text-gold-300 flex justify-center"><AlertTriangle size={40} /></div>
            <h3 className="text-xl font-bold text-gold-300 mb-3">{t("unsavedChangesTitle")}</h3>
            <p className="text-white/50 mb-5">{t("unsavedChangesMessage")}</p>
            <div className="flex justify-center gap-4">
              <button onClick={() => setShowFormCancelConfirm(false)} className="px-5 py-2.5 rounded-full border border-white/15 text-white hover:bg-white/10 transition">{t("stayButton")}</button>
              <button
                onClick={() => {
                  setShowFormCancelConfirm(false);
                  closeForm();
                }}
                className="px-5 py-2.5 rounded-full bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm transition"
              >
                {t("discardCloseButton")}
              </button>
            </div>
          </div>
        </div></Portal>
      )}

      <StatusModal open={!!error} type="error" title={t("errorTitle")} message={error || ""} okLabel={t("okLabel")} onClose={() => setError(null)} z={65} />

      {/* Add / Update / Delete all land here on success, instead of just
          silently closing the form/confirm dialog. */}
      <StatusModal open={!!successMessage} type="success" title={t("successTitle")} message={successMessage || ""} okLabel={t("okLabel")} onClose={() => setSuccessMessage(null)} z={65} />

      {unitsItem && (
        <UnitsModal
          item={unitsItem}
          onClose={() => setUnitsItem(null)}
          onError={setError}
          onViewPhotos={setViewingPhoto}
          onDone={(msg) => {
            setSuccessMessage(msg);
            fetchItems();
            fetchStats();
          }}
        />
      )}

      <ArchiveReasonDialog
        open={deleteId !== null}
        mode="archive"
        module="inventory_item"
        busy={archivingItem}
        subject={items.find((i: any) => i.id === deleteId)?.name}
        z={10000}
        onCancel={() => setDeleteId(null)}
        onConfirm={handleDelete}
      />

      {/* Confirm-before-save step: shown on top of the open form when
          Add/Update is clicked, so the request only fires once the user
          confirms -- mirrors the delete-confirm pattern above. */}
      <ConfirmDialog
        open={showConfirm}
        icon={editing ? <Pencil size={32} /> : <Plus size={32} />}
        title={editing ? t("confirmUpdateItemTitle") : t("confirmAddItemTitle")}
        body={editing ? t("confirmUpdateItemBody") : t("confirmAddItemBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={editing ? t("yesUpdate") : t("yesAdd")}
        onCancel={() => setShowConfirm(false)}
        onConfirm={performSave}
      />

      {/* Full-size photo viewer -- dark themed, matching the rest of the
          app (same treatment as the Delete-confirm and Unsaved-changes
          modals: bg-[#0A0E1A] card, white/10 border, teal accents). */}
      <PhotoViewer
        url={viewingPhoto?.url ?? null}
        name={viewingPhoto ? tc(viewingPhoto.name, language as any) : ""}
        urls={viewingPhoto?.urls}
        onSelect={(u) => setViewingPhoto((cur) => (cur ? { ...cur, url: u } : cur))}
        onClose={() => setViewingPhoto(null)}
      />
    </>
  );
}
