import React, { useEffect, useMemo, useRef, useState } from "react";
import SaveButton from "../ui/SaveButton";
import FormDrawer, { FormSection } from "../ui/FormDrawer";
import { Wallet, Plus, X, AlertTriangle, CheckCircle, Lock, Trash2, Pencil, Paperclip, FileText, Download, FileSpreadsheet, Banknote, PiggyBank, Search, Eye, RefreshCw, History, Check, ChevronLeft, ChevronRight } from "lucide-react";
import StatusModal from "../ui/StatusModal";
import api, { apiErrorMessage } from "../../lib/api";
import ArchiveReasonDialog from "../../components/ui/ArchiveReasonDialog";
import { exportExpenseReportXlsx } from "../../lib/expenseReportExport";
import ConfirmDialog from "../ui/ConfirmDialog";
import NumberStepper from "../ui/NumberStepper";
import ActivityLog, { type ActivityEntry } from "../ui/ActivityLog";
import PhotoViewer from "../ui/PhotoViewer";
import ReceiptField, { ReceiptItem, receiptItemsFromUrls, appendReceiptFields, receiptItemsChanged } from "../ui/ReceiptField";
import Skeleton from "../ui/Skeleton";
import { useLanguage } from "../../i18n/LanguageContext";
import { makeEventTiming, STATUS_META, type EventTimingInput } from "../../lib/eventTiming";

import { tc } from "../../lib/contentTranslations";
import Portal from "../ui/Portal";
import ChangeHistoryModal, { fetchChangeHistory, formatChangeDate, type ChangeRow } from "./ChangeHistoryModal";
export type EventOption = EventTimingInput;

/** The money columns hold up to PHP 99,999,999.99 and two decimal places. */
const MAX_MONEY = 99999999.99;
const hasMoreThanTwoDecimals = (raw: string) => /\.\d{3,}/.test(raw.trim());
/** An expense must be more than zero, within the limit, with at most two decimals. */
const isValidExpenseAmount = (raw: string, value: number) =>
  raw.trim() !== "" && Number.isFinite(value) && value >= 0.01 && value <= MAX_MONEY && !hasMoreThanTwoDecimals(raw);

export interface ExpenseSummary {
  approved_budget: number | null;
  total_expenses: number;
  is_over_budget: boolean;
  remaining?: number | null;
  over_by?: number;
  expenses: { id: number; item: string; amount: string | number; notes: string | null; recorded_by?: string | null; created_at: string; receipt_url: string | null; receipt_urls?: string[]; activity_log_urls?: ActivityEntry[] }[];
}

// ---- budget helpers -------------------------------------------------------
// approved_budget is a soft cap: going over is allowed, but it is always
// flagged -- in the event list, the summary, the add/edit preview, the
// confirm step, the ledger and the activity log.
export const NEAR_LIMIT_PCT = 80;
export const roundCents = (n: number) => Math.round(n * 100) / 100;
export const money = (n: number) => `${n < 0 ? "-" : ""}₱${Math.abs(roundCents(n)).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export type BudgetState = "none" | "ok" | "near" | "over";
export const budgetStateOf = (approved: number | null, spent: number): BudgetState => {
  if (approved === null) return "none";
  if (spent > approved) return "over";
  if (approved > 0 && (spent / approved) * 100 >= NEAR_LIMIT_PCT) return "near";
  return "ok";
};
const fmtLedgerDate = (value?: string | null, locale?: string) => {
  if (!value) return "";
  const d = new Date(value.includes("T") ? value : value.replace(" ", "T"));
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
};

interface EventBudgetWorkspaceProps {
  event: EventOption;
  /** Called after anything changes (expense added/edited/removed, budget changed). */
  onChanged?: () => void;
  /** Called with the latest figures each time they are (re)loaded. */
  onSummary?: (summary: ExpenseSummary) => void;
  /** Show the event title / date / status header (hide it where the page already shows it). */
  showHeader?: boolean;
  /** Tells the parent drawer whether the Add Expense form has unsaved typing, so closing can ask first. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Change this to make the workspace quietly re-read the numbers. */
  reloadToken?: string | number;
  /** View only: no editing the budget, no adding / editing / deleting expenses. Records and Excel export still work. */
  readOnly?: boolean;
  /** The approved budget cannot be changed here (view only), but expenses can still be added. */
  budgetViewOnly?: boolean;
  /** Raise this number to open the "Edit budget" pop-up from outside (the event page's Edit menu). */
  openEditToken?: number;
  /** No "Edit budget" button on the card (the event page edits it from its Edit menu instead). */
  hideBudgetEditButton?: boolean;
}

/**
 * The one place an event's budget is managed: approved budget, live
 * spending, add / edit / delete expenses with receipts, the running-total
 * ledger and the Excel export. Used by BOTH the Budget & Expenses page and
 * an event's own Budget tab, so the two can never drift apart and every
 * change made in one shows up in the other.
 */
/** Phones: wraps the add-expense form in a bottom sheet. Elsewhere it renders the form as is. */
function AddSheet({ on, title, onClose, children }: { on: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <Portal>
      <div className="fixed inset-0 z-[80] flex items-end bg-black/60" onClick={onClose}>
        <div className="max-h-[90dvh] w-full overflow-y-auto rounded-t-3xl bg-[#0A0E1A] px-6 pb-8 pt-5" onClick={(e) => e.stopPropagation()}>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-[16px] font-semibold text-white">{title}</h3>
            <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-white/70"><X className="h-5 w-5" /></button>
          </div>
          {children}
        </div>
      </div>
    </Portal>
  );
}

export default function EventBudgetWorkspace({ event, onChanged, onSummary, showHeader = true, reloadToken, onDirtyChange, readOnly = false, budgetViewOnly = false, openEditToken = 0, hideBudgetEditButton = false }: EventBudgetWorkspaceProps) {
  const { t, locale, language } = useLanguage();
  const { formatTimeFriendly, parseEventDateTime, getEventStatus, eventStatusLabel, relativeLabel } = makeEventTiming(t);
  const selectedEventId = String(event.id);
  const selectedEvent = event;

  // Approved-budget editing (works from the Budget page and an event's own
  // Budget tab). budgetEdit === null means the dialog is closed.
  const [budgetEdit, setBudgetEdit] = useState<string | null>(null);
  const [showBudgetConfirm, setShowBudgetConfirm] = useState(false);
  // Why the approved budget is being changed (kept in the event's budget history), and who changed it last.
  const [reasonChoice, setReasonChoice] = useState<string>("");
  const [reasonText, setReasonText] = useState("");
  const [showBudgetHistory, setShowBudgetHistory] = useState(false);
  const [lastBudgetChange, setLastBudgetChange] = useState<ChangeRow | null>(null);
  const openTokenSeen = useRef(0);
  const [savingBudget, setSavingBudget] = useState(false);
  // When the numbers were last read from the server (drives the live pill).
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  const onSummaryRef = useRef(onSummary);
  onSummaryRef.current = onSummary;

  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [form, setForm] = useState({ item: "", amount: "", notes: "" });
  const [error, setError] = useState<string | null>(null);
  // Right panel: the Add Expense form, or the list of recorded expenses.
  const [expenseTabState, setExpenseTab] = useState<"add" | "records">("add");
  // Phones: "Budget" / "Records" options + a small floating + that opens the add form as a sheet.
  const [isPhone, setIsPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  const [phoneView, setPhoneView] = useState<"budget" | "records">("budget");
  const [addOpen, setAddOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const expenseTab = readOnly ? "records" : expenseTabState;
  // Recording an expense that pushes an event over budget is allowed
  // (approved_budget is a soft cap, not a hard wall -- see
  // EventExpenseController::store) but staff should find out right when
  // it happens, not only by later noticing a red progress bar.
  const [budgetWarning, setBudgetWarning] = useState<string | null>(null);
  const [deleteExpense, setDeleteExpense] = useState<{ id: number; item: string; amount: number } | null>(null);
  const [deletingExpense, setDeletingExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<{ id: number; item: string } | null>(null);
  const [editForm, setEditForm] = useState({ item: "", amount: "", notes: "" });
  const [originalEditForm, setOriginalEditForm] = useState({ item: "", amount: "", notes: "" });
  const [savingEdit, setSavingEdit] = useState(false);
  // Receipt attachments -- required proof-of-purchase image/PDF per
  // expense (see EventExpenseController::store's "receipt" => "required"
  // rule). A picked File sits here until the expense is actually saved;
  // existingEditReceiptUrl tracks what's already attached to the expense
  // being edited -- it can only ever be *replaced*, never removed outright
  // (see the update() guard), so there's no "remove" state to track.
  // A receipt is up to 5 photos or one PDF (see ReceiptField).
  const [receiptItems, setReceiptItems] = useState<ReceiptItem[]>([]);
  const [editReceiptItems, setEditReceiptItems] = useState<ReceiptItem[]>([]);
  const [editReceiptSavedCount, setEditReceiptSavedCount] = useState(0);
  const [editHistory, setEditHistory] = useState<ActivityEntry[]>([]);
  // Read-only history of one expense -- reachable even when the event is finished and editing is locked.
  const [historyExpense, setHistoryExpense] = useState<{ item: string; amount: number; notes: string | null; receipts: string[]; entries: ActivityEntry[] } | null>(null);
  // Receipt viewer -- "View receipt" opens this instead of a raw new-tab
  // link, so images preview inline and PDFs render in an embedded viewer
  // rather than dumping the visitor onto a bare file URL.
  // `local` = a just-picked file shown via a blob: URL (not uploaded yet), so
  // it has no file extension (use `mime`) and nothing to download.
  const [viewingReceipt, setViewingReceipt] = useState<{ url: string; item: string; mime?: string; local?: boolean; files?: { url: string; name: string; mime?: string }[] } | null>(null);
  // One shared success modal for Add/Update/Delete expense -- mirrors the
  // confirm-before / success-after pattern used elsewhere in the app
  // (e.g. Returns), so a completed action is never silent.
  const [expenseSuccessMessage, setExpenseSuccessMessage] = useState<string | null>(null);
  const [showAddExpenseConfirm, setShowAddExpenseConfirm] = useState(false);
  // Confirm-before / success-after around the CSV export button, same
  // pattern already used below for a receipt download.
  const [confirmExportCsv, setConfirmExportCsv] = useState(false);
  const [exportIncludeMessage, setExportIncludeMessage] = useState(true);
  const [exportCsvSuccess, setExportCsvSuccess] = useState(false);
  const [showEditExpenseConfirm, setShowEditExpenseConfirm] = useState(false);
  // Closing the Edit Expense modal (X, Cancel, or the backdrop) with
  // unsaved changes asks first instead of silently discarding them.
  const [showEditCancelConfirm, setShowEditCancelConfirm] = useState(false);
  // Same guard for the Add Expense modal -- closing it (X, Cancel, or the
  // backdrop) after typing anything into the form asks first instead of
  // silently throwing the draft away.


  // Receipt file-type detection, purely from the URL's own extension --
  // the backend already only ever accepts jpg/jpeg/png/pdf (see
  // EventExpenseController::store/update), so this is just telling the
  // two apart to pick a preview, not re-validating the upload.
  const receiptExt = (url: string) => {
    const clean = url.split("?")[0].split("#")[0];
    const dot = clean.lastIndexOf(".");
    return dot === -1 ? "" : clean.slice(dot + 1).toLowerCase();
  };
  const isImageReceipt = (ext: string) => ["jpg", "jpeg", "png", "gif", "webp"].includes(ext);
  const isPdfReceipt = (ext: string) => ext === "pdf";

  // Preview a receipt that's been picked but not submitted yet.
  // (The field owns the blob URLs, so closing the viewer must not revoke them.)
  const previewReceiptItem = (item: ReceiptItem, all: ReceiptItem[], eventItem: string) =>
    setViewingReceipt({
      url: item.url,
      item: item.file ? item.name : eventItem,
      mime: item.file?.type,
      local: !!item.file,
      files: all.map((f) => ({ url: f.url, name: f.file ? f.name : eventItem, mime: f.file?.type })),
    });
  // Open a saved expense's receipt (all of its files).
  const openSavedReceipt = (urls: string[], eventItem: string) =>
    setViewingReceipt({ url: urls[0], item: eventItem, files: urls.map((u) => ({ url: u, name: eventItem })) });
  // Opens one of an expense's earlier (replaced) receipt files.
  const openEarlierReceipt = (url: string, urls: string[], eventItem: string) =>
    setViewingReceipt({ url, item: eventItem, files: urls.map((u) => ({ url: u, name: eventItem })) });
  const closeReceiptViewer = () => setViewingReceipt(null);
  const viewerKind: "image" | "pdf" | "other" = !viewingReceipt
    ? "other"
    : viewingReceipt.mime
      ? viewingReceipt.mime.startsWith("image/") ? "image" : viewingReceipt.mime === "application/pdf" ? "pdf" : "other"
      : isImageReceipt(receiptExt(viewingReceipt.url)) ? "image" : isPdfReceipt(receiptExt(viewingReceipt.url)) ? "pdf" : "other";


  const selectedEventStatus = selectedEvent ? getEventStatus(selectedEvent) : null;
  const isExpenseLocked = selectedEventStatus?.label === "Past";

  // Which event the right-hand tab was last auto-picked for, so it is chosen
  // once per event (records if any, else the Add form) and never flips while
  // someone is working or the background refresh runs.
  const tabPickedFor = useRef<string | null>(null);

  const loadSummary = async (eventId: string | number, silent = false) => {
    if (!silent) setLoadingSummary(true);
    try {
      const res = await api.get(`/events/${eventId}/expenses`);
      if (tabPickedFor.current !== String(eventId)) {
        tabPickedFor.current = String(eventId);
        setExpenseTab(Array.isArray(res.data?.expenses) && res.data.expenses.length > 0 ? "records" : "add");
      }
      setSummary(res.data);
      setLastSynced(Date.now());
      onSummaryRef.current?.(res.data);
    } catch (e) {
      if (!silent) setError(apiErrorMessage(e, t("loadBudgetFailed")));
    } finally {
      if (!silent) setLoadingSummary(false);
    }
  };

  // Switching event: drop the old ledger and load the new one.
  useEffect(() => {
    setSummary(null);
    setBudgetEdit(null);
    loadSummary(selectedEventId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId]);

  // The host page changed something about this event (e.g. the event was
  // edited) -- quietly re-read the numbers.
  useEffect(() => {
    if (reloadToken !== undefined) loadSummary(selectedEventId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadToken]);

  // Real-time: re-read this event's budget every 15s and the moment the tab
  // is shown again -- paused while any dialog is open so numbers never shift
  // under someone mid-action.
  const modalOpen =
    !!editingExpense || deleteExpense !== null || showAddExpenseConfirm || showEditExpenseConfirm || showEditCancelConfirm || budgetEdit !== null || showBudgetConfirm;
  useEffect(() => {
    const refresh = () => {
      if (document.hidden || modalOpen) return;
      loadSummary(selectedEventId, true);
    };
    const poll = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId, modalOpen]);

  // Nothing typed yet -- an untouched form (or a receipt already cleared
  // back out) can close without asking, same idea as isEditExpenseUnchanged
  // above but against a blank slate instead of a saved expense.
  const isAddExpenseEmpty =
    !form.item.trim() && !form.amount.trim() && !form.notes.trim() && receiptItems.length === 0;

  useEffect(() => {
    onDirtyChange?.(!isAddExpenseEmpty);
    return () => onDirtyChange?.(false);
  }, [isAddExpenseEmpty]);

  const resetAddExpenseForm = () => {
    setForm({ item: "", amount: "", notes: "" });
    setReceiptItems([]);
  };

  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEventId || isExpenseLocked) return;
    setError(null);

    if (!form.item.trim()) {
      setError(t("itemNameRequiredError"));
      return;
    }
    const amountValue = Number(form.amount);
    if (!isValidExpenseAmount(form.amount, amountValue)) {
      setError(t("invalidExpenseAmountError"));
      return;
    }
    if (receiptItems.length === 0) {
      setError(t("receiptRequiredError"));
      return;
    }

    setShowAddExpenseConfirm(true);
  };

  const performAddExpense = async () => {
    setShowAddExpenseConfirm(false);
    if (!selectedEventId || receiptItems.length === 0) return;
    try {
      const fd = new FormData();
      fd.append("item", form.item);
      fd.append("amount", form.amount);
      if (form.notes) fd.append("notes", form.notes);
      appendReceiptFields(fd, receiptItems);

      const result = await api.post(`/events/${selectedEventId}/expenses`, fd);
      setForm({ item: "", amount: "", notes: "" });
      setAddOpen(false);
      setReceiptItems([]);
      loadSummary(selectedEventId);
      onChanged?.();
      if (result?.data?.is_over_budget) {
        setBudgetWarning(
          t("expenseAddedOverBudgetWarning")
            .replace("{total}", money(totalFromResponse(result.data)))
            .replace("{over}", money(overFromResponse(result.data)))
        );
      } else {
        setExpenseSuccessMessage(t("expenseAddedWithReceiptSuccess"));
      }
    } catch (e) {
      setError(apiErrorMessage(e, t("recordExpenseFailed")));
    }
  };

  // Exports a real, styled .xlsx workbook (see lib/expenseReportExport.ts)
  // rather than a raw CSV row dump -- a colored title/event banner, an
  // event-details block (status, date, budget figures), then the expense
  // table with zebra striping and real currency formatting, and a totals
  // row, so the file is presentable as soon as it's opened. Left enabled
  // once an event is locked -- staff still need to pull a finished event's
  // numbers for reporting, only *adding* new expenses is what a finished
  // event should block.
  const performExportExpensesCsv = async () => {
    setConfirmExportCsv(false);
    if (!selectedEventId || !selectedEvent || !summary || summary.expenses.length === 0) return;
    const approved = summary.approved_budget !== null ? Number(summary.approved_budget) : null;
    const spent = Number(summary.total_expenses);
    const timeLabel = formatTimeFriendly(selectedEvent.event_start || selectedEvent.date);
    // event_start/date is a full "YYYY-MM-DD HH:MM:SS" timestamp -- take
    // just the date portion here, since timeLabel above already carries
    // the time. Appending the raw value and the formatted time was
    // showing both ("2026-07-28 09:00:00 9:00 AM").
    const datePart = (selectedEvent.event_start || selectedEvent.date || "").split(" ")[0].split("T")[0];

    try {
      await exportExpenseReportXlsx({
        eventTitle: selectedEvent.title,
        statusLabel: selectedEventStatus ? eventStatusLabel(selectedEventStatus.label) : "",
        dateLabel: `${datePart}${timeLabel ? ` ${timeLabel}` : ""}`,
        approvedBudget: approved,
        totalSpent: spent,
        expenses: summary.expenses,
        includeMessage: exportIncludeMessage,
      });
      setExportCsvSuccess(true);
    } catch (e) {
      setError(apiErrorMessage(e, t("expenseReportExportFailed")));
    }
  };

  const openEditExpense = (exp: { id: number; item: string; amount: string | number; notes: string | null; receipt_url: string | null; receipt_urls?: string[]; activity_log_urls?: ActivityEntry[] }) => {
    setEditHistory(exp.activity_log_urls ?? []);
    const initial = { item: exp.item, amount: String(exp.amount), notes: exp.notes ?? "" };
    setEditingExpense({ id: exp.id, item: exp.item });
    setEditForm(initial);
    setOriginalEditForm(initial);
    const saved = exp.receipt_urls?.length ? exp.receipt_urls : exp.receipt_url ? [exp.receipt_url] : [];
    setEditReceiptItems(receiptItemsFromUrls(saved));
    setEditReceiptSavedCount(saved.length);
  };

  // Nothing to submit if the form still matches the expense being edited
  // -- including whether a replacement receipt was picked. A receipt can
  // no longer be removed outright (see the update() guard), so there's
  // nothing else receipt-related to track here.
  const isEditExpenseUnchanged =
    editForm.item === originalEditForm.item &&
    editForm.amount === originalEditForm.amount &&
    editForm.notes === originalEditForm.notes &&
    !receiptItemsChanged(editReceiptItems, editReceiptSavedCount);

  const handleCloseEditExpense = () => {
    if (!isEditExpenseUnchanged) setShowEditCancelConfirm(true);
    else setEditingExpense(null);
  };

  const handleUpdateExpense = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense || !selectedEventId) return;
    setError(null);

    if (!editForm.item.trim()) {
      setError(t("itemNameRequiredError"));
      return;
    }
    const amountValue = Number(editForm.amount);
    if (!isValidExpenseAmount(editForm.amount, amountValue)) {
      setError(t("invalidExpenseAmountError"));
      return;
    }
    if (editReceiptItems.length === 0) {
      setError(t("receiptRequiredError"));
      return;
    }

    setShowEditExpenseConfirm(true);
  };

  const performUpdateExpense = async () => {
    setShowEditExpenseConfirm(false);
    if (!editingExpense || !selectedEventId) return;
    setSavingEdit(true);
    try {
      const fd = new FormData();
      fd.append("_method", "PUT");
      fd.append("item", editForm.item);
      fd.append("amount", editForm.amount);
      if (editForm.notes) fd.append("notes", editForm.notes);
      appendReceiptFields(fd, editReceiptItems);

      const wasOver = !!summary?.is_over_budget;
      const result = await api.post(`/events/${selectedEventId}/expenses/${editingExpense.id}`, fd);
      setEditingExpense(null);
      loadSummary(selectedEventId);
      onChanged?.();
      if (result?.data?.is_over_budget) {
        setBudgetWarning(
          t("expenseUpdatedOverBudgetWarning")
            .replace("{total}", money(totalFromResponse(result.data)))
            .replace("{over}", money(overFromResponse(result.data)))
        );
      } else if (wasOver) {
        setExpenseSuccessMessage(t("expenseBackWithinBudget").replace("{message}", t("expenseUpdatedSuccess")));
      } else {
        setExpenseSuccessMessage(t("expenseUpdatedSuccess"));
      }
    } catch (e) {
      setError(apiErrorMessage(e, t("updateExpenseFailed")));
      // Revert to what's actually saved instead of leaving the rejected
      // edit sitting in the form.
      setEditForm(originalEditForm);
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmDeleteExpense = async (reason: string) => {
    if (!deleteExpense || !selectedEventId) return;
    setDeletingExpense(true);
    try {
      const wasOver = !!summary?.is_over_budget;
      const result = await api.delete(`/events/${selectedEventId}/expenses/${deleteExpense.id}`, { data: { reason } });
      setDeleteExpense(null);
      loadSummary(selectedEventId);
      onChanged?.();
      setExpenseSuccessMessage(
        wasOver && !result?.data?.is_over_budget
          ? t("expenseBackWithinBudget").replace("{message}", t("expenseDeletedSuccess"))
          : t("expenseDeletedSuccess")
      );
    } catch (e) {
      setError(apiErrorMessage(e, t("deleteExpenseFailed")));
      setDeleteExpense(null);
    } finally {
      setDeletingExpense(false);
    }
  };

  // ---- this event's budget standing, derived once and reused by the
  // summary card, the add/edit impact preview, the confirm dialogs and
  // the ledger so every number on the page agrees.
  const approvedNum = summary && summary.approved_budget !== null && summary.approved_budget !== undefined ? Number(summary.approved_budget) : null;
  const spentNum = summary ? roundCents(Number(summary.total_expenses) || 0) : 0;
  const budgetState = budgetStateOf(approvedNum, spentNum);
  const usedPctRaw = approvedNum ? (spentNum / approvedNum) * 100 : spentNum > 0 ? 100 : 0;
  const spentPct = Math.min(100, usedPctRaw);
  const selectedDateLine = (() => {
    if (!selectedEvent) return "";
    const raw = selectedEvent.event_start || selectedEvent.date;
    const d = parseEventDateTime(raw);
    if (!d) return "";
    const time = formatTimeFriendly(raw);
    return `${d.toLocaleDateString(locale, { weekday: "short", month: "long", day: "numeric", year: "numeric" })}${time ? ` · ${time}` : ""}`;
  })();
  const selectedRelLabel = selectedEvent && selectedEventStatus ? relativeLabel(selectedEvent, selectedEventStatus.label) : "";
  const selectedStatusMeta = selectedEventStatus ? STATUS_META[selectedEventStatus.label] : null;
  const remainingNum = approvedNum !== null ? roundCents(approvedNum - spentNum) : null;
  const overByNum = approvedNum !== null ? roundCents(Math.max(0, spentNum - approvedNum)) : 0;

  // What the budget looks like after changing the total by `delta`
  // (new amount for an add, new minus old for an edit, minus the amount
  // for a delete).
  const computeImpact = (delta: number) => {
    if (approvedNum === null || !Number.isFinite(delta)) return null;
    const after = roundCents(spentNum + delta);
    const leftAfter = roundCents(approvedNum - after);
    const pctAfter = approvedNum > 0 ? (after / approvedNum) * 100 : after > 0 ? 100 : 0;
    const wasOver = spentNum > approvedNum;
    const kind: "over" | "within" = after > approvedNum ? "over" : "within";
    return { after, leftAfter, overAfter: Math.max(0, -leftAfter), pctAfter, wasOver, kind, near: kind === "within" && pctAfter >= NEAR_LIMIT_PCT };
  };

  const impactTone = (imp: NonNullable<ReturnType<typeof computeImpact>>) =>
    imp.kind === "over" ? "over" : imp.wasOver ? "back" : imp.near ? "near" : "ok";

  const impactMessage = (imp: NonNullable<ReturnType<typeof computeImpact>>, delta: number) => {
    if (imp.kind === "over") {
      if (!imp.wasOver) return t("impactWillExceed").replace("{over}", money(imp.overAfter));
      return t(delta > 0 ? "impactAlreadyOver" : "impactStillOver").replace("{over}", money(imp.overAfter));
    }
    if (imp.wasOver) return t("impactBackWithin").replace("{left}", money(imp.leftAfter));
    if (imp.near) return t("impactNearAfter").replace("{left}", money(imp.leftAfter)).replace("{pct}", String(Math.round(imp.pctAfter)));
    return t("impactWithin").replace("{left}", money(imp.leftAfter));
  };

  // Live "budget impact" card shown under the amount field (add + edit).
  const renderImpact = (delta: number) => {
    if (approvedNum === null) {
      return <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/50 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-0">{t("impactNoBudget")}</p>;
    }
    const imp = computeImpact(delta);
    if (!imp) return null;
    const tone = impactTone(imp);
    const box =
      tone === "over" ? "border-red-500/40 bg-red-500/10 text-red-200"
      : tone === "near" ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
      : "border-[#A3C0BC]/30 bg-[#A3C0BC]/10 text-[#9BE3D8]";
    const Icon = tone === "over" || tone === "near" ? AlertTriangle : CheckCircle;
    return (
      <div className={`rounded-2xl border px-4 py-3 ${box}`} role="status" aria-live="polite">
        <div className="flex items-start gap-2 text-sm font-semibold">
          <Icon className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{impactMessage(imp, delta)}</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
          <div>
            <p className="font-semibold uppercase tracking-wide text-white/45">{t("impactSpentLabel")}</p>
            <p className="mt-0.5 text-sm text-white/80">{money(spentNum)} → <span className="font-bold text-white">{money(imp.after)}</span></p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-white/45">{t("impactRemainingLabel")}</p>
            <p className="mt-0.5 text-sm text-white/80">
              {money(remainingNum ?? 0)} → <span className={`font-bold ${imp.leftAfter < 0 ? "text-red-300" : "text-white"}`}>{money(imp.leftAfter)}</span>
            </p>
          </div>
        </div>
      </div>
    );
  };

  const addAmount = Number(form.amount);
  const addDelta = form.amount.trim() !== "" && Number.isFinite(addAmount) && addAmount > 0 ? roundCents(addAmount) : 0;
  const addImpact = computeImpact(addDelta);
  const editAmount = Number(editForm.amount);
  const editDelta =
    editForm.amount.trim() !== "" && Number.isFinite(editAmount) && editAmount >= 0
      ? roundCents(editAmount - Number(originalEditForm.amount || 0))
      : 0;
  const editImpact = computeImpact(editDelta);

  // Chronological ledger (the list itself stays newest-first): a running
  // total per expense, so it is obvious which one first pushed the event
  // over its approved budget and which ones landed after that.
  const ledger = useMemo(() => {
    const map = new Map<number, { running: number; over: boolean; crossing: boolean }>();
    if (!summary) return map;
    const asc = [...summary.expenses].sort(
      (a, b) => new Date(String(a.created_at).replace(" ", "T")).getTime() - new Date(String(b.created_at).replace(" ", "T")).getTime() || a.id - b.id
    );
    let running = 0;
    let crossed = false;
    asc.forEach((e) => {
      running = roundCents(running + (Number(e.amount) || 0));
      const over = approvedNum !== null && running > approvedNum;
      map.set(e.id, { running, over, crossing: over && !crossed });
      if (over) crossed = true;
    });
    return map;
  }, [summary, approvedNum]);

  const totalFromResponse = (data: any) => Number(data?.total_expenses) || 0;
  const overFromResponse = (data: any) => Number(data?.over_by) || (approvedNum !== null ? Math.max(0, totalFromResponse(data) - approvedNum) : 0);


  // ---- approved budget editing ----
  const canEditBudget = !readOnly && !budgetViewOnly && selectedEventStatus?.label !== "Past";
  const syncedSeconds = lastSynced ? Math.max(0, Math.floor((tick - lastSynced) / 1000)) : 0;
  const syncedLabel =
    syncedSeconds < 5
      ? t("updatedJustNowLabel")
      : syncedSeconds < 60
      ? t("updatedSecondsAgoLabel").replace("{n}", String(syncedSeconds))
      : t("updatedMinutesAgoLabel").replace("{n}", String(Math.floor(syncedSeconds / 60)));

  const openBudgetEdit = () => {
    setReasonChoice("");
    setReasonText("");
    setBudgetEdit(approvedNum !== null ? String(approvedNum) : "");
  };
  const reasonChips = [t("reasonCorrection"), t("reasonExtraCost"), t("reasonApprovedByCaptain"), t("reasonOther")];
  const budgetReason = reasonChoice === t("reasonOther") ? reasonText.trim() : reasonChoice;

  // Who changed the approved budget last (shown under the Edit button, with a link to the full history).
  const loadLastBudgetChange = () => {
    if (!selectedEventId) return;
    fetchChangeHistory(selectedEventId, "budget").then((rows) => setLastBudgetChange(rows[0] ?? null)).catch(() => setLastBudgetChange(null));
  };
  useEffect(() => {
    loadLastBudgetChange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId, summary?.approved_budget]);

  // Opened from the event page's Edit menu: wait until the figures are loaded, then open the pop-up once.
  useEffect(() => {
    if (openEditToken > 0 && openEditToken !== openTokenSeen.current && summary && canEditBudget) {
      openTokenSeen.current = openEditToken;
      openBudgetEdit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openEditToken, summary]);
  const newBudgetValue = budgetEdit === null || budgetEdit.trim() === "" ? null : Number(budgetEdit);
  const budgetEditInvalid =
    budgetEdit !== null &&
    budgetEdit.trim() !== "" &&
    (!Number.isFinite(Number(budgetEdit)) || Number(budgetEdit) < 0 || Number(budgetEdit) > MAX_MONEY || hasMoreThanTwoDecimals(budgetEdit));
  const budgetEditUnchanged =
    budgetEdit !== null &&
    ((newBudgetValue === null && approvedNum === null) ||
      (newBudgetValue !== null && approvedNum !== null && roundCents(newBudgetValue) === roundCents(approvedNum)));

  const handleBudgetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (budgetEditInvalid) {
      setError(t("invalidBudgetAmountError"));
      return;
    }
    if (budgetEditUnchanged || !budgetReason) return;
    setShowBudgetConfirm(true);
  };

  const performBudgetSave = async () => {
    setShowBudgetConfirm(false);
    setSavingBudget(true);
    try {
      const res = await api.put(`/events/${selectedEventId}/budget`, { approved_budget: newBudgetValue, reason: budgetReason });
      setBudgetEdit(null);
      await loadSummary(selectedEventId, true);
      loadLastBudgetChange();
      onChanged?.();
      if (res.data?.is_over_budget) {
        setBudgetWarning(t("budgetUpdatedOverWarning").replace("{over}", money(Number(res.data.over_by) || 0)));
      } else {
        setExpenseSuccessMessage(t("budgetUpdatedSuccess"));
      }
    } catch (e) {
      setError(apiErrorMessage(e, t("budgetSaveFailed")));
    } finally {
      setSavingBudget(false);
    }
  };

  // What the event looks like at the budget typed into the dialog.
  const budgetPreview = (() => {
    if (budgetEdit === null || budgetEditInvalid) return null;
    if (newBudgetValue === null) return <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/50 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-0">{t("budgetWillBeNone")}</p>;
    const left = roundCents(newBudgetValue - spentNum);
    const over = left < 0;
    const pct = newBudgetValue > 0 ? (spentNum / newBudgetValue) * 100 : spentNum > 0 ? 100 : 0;
    const near = !over && pct >= NEAR_LIMIT_PCT;
    const box = over ? "border-red-500/40 bg-red-500/10 text-red-200" : near ? "border-amber-400/40 bg-amber-400/10 text-amber-200" : "border-[#A3C0BC]/30 bg-[#A3C0BC]/10 text-[#9BE3D8]";
    const Icon = over || near ? AlertTriangle : CheckCircle;
    return (
      <div className={`rounded-2xl border px-4 py-3 ${box}`} role="status" aria-live="polite">
        <div className="flex items-start gap-2 text-sm font-semibold">
          <Icon className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            {over
              ? t("budgetWillBeOver").replace("{over}", money(-left)).replace("{spent}", money(spentNum))
              : t("budgetWillBeWithin").replace("{left}", money(left)).replace("{pct}", String(Math.round(pct)))}
          </span>
        </div>
      </div>
    );
  })();

  return (
    <>
      {loadingSummary || !summary ? (
            <div className="space-y-5">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-2.5 w-full rounded-full" />
              </div>
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
                    <Skeleton className="h-4 w-2/5" />
                    <Skeleton className="h-4 w-16" />
                  </div>
                ))}
              </div>
            </div>
      ) : (
            <div className="space-y-8">
              {showHeader && (
              <>
              {/* Event header: which event this ledger belongs to, and its status. */}
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0">
                  <h2 className="font-display text-xl sm:text-2xl font-normal text-white break-words">{selectedEvent?.title}</h2>
                  {selectedDateLine && (
                    <p className="mt-1.5 text-sm text-white/50">
                      {selectedDateLine}
                      {selectedRelLabel && <span className="text-white/35"> · </span>}
                      {selectedRelLabel && <span className={selectedStatusMeta?.text}>{selectedRelLabel}</span>}
                    </p>
                  )}
                </div>
                {selectedEventStatus && (
                  <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${selectedEventStatus.color}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${selectedEventStatus.dot}`} />
                    {eventStatusLabel(selectedEventStatus.label)}
                  </span>
                )}
              </div>
              </>
              )}
              {/* Two columns on a wide screen (like the resident profile): the budget summary on the left, the work
                  (add an expense / records) on the right. One column on a narrow screen. */}
              <div className="hidden w-fit items-center gap-1 rounded-full p-1.5 max-sm:mx-auto max-sm:flex dash-card">
                {(["budget", "records"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setPhoneView(v)}
                    className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-bold transition ${phoneView === v ? "flat-gray-phone bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white" : "text-white/60"}`}
                  >
                    {v === "budget" ? t("budgetTabLabel") : t("recordsTab")}
                    {v === "records" && <span className={`rounded-full px-2 py-0.5 text-[11px] ${phoneView === v ? "bg-white/20" : "bg-white/10"}`}>{summary.expenses.length}</span>}
                  </button>
                ))}
              </div>
              <div className="grid gap-6 xl:grid-cols-[minmax(320px,380px)_minmax(0,1fr)] xl:items-start">
              <aside className={`space-y-4 xl:sticky xl:top-0 ${phoneView === "records" ? "max-sm:hidden" : ""}`}>
              <div className={`rounded-3xl border p-6 ${budgetState === "over" ? "border-red-500/40 bg-red-500/[0.05]" : "dash-card rep-plain res-filter"}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-normal uppercase tracking-wider text-white/60">{t("budgetSpentLabel")}</p>
                  {budgetState === "over" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-1 text-xs font-normal text-red-300">
                      <AlertTriangle className="h-3.5 w-3.5" /> {t("overBudget")}
                    </span>
                  )}
                  {budgetState === "near" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2.5 py-1 text-xs font-normal text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" /> {t("budgetNearLimit")}
                    </span>
                  )}
                  {budgetState === "ok" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#A3C0BC]/15 px-2.5 py-1 text-xs font-normal text-[#A3C0BC]">
                      <CheckCircle className="h-3.5 w-3.5" /> {t("budgetOnTrack")}
                    </span>
                  )}
                </div>
                <p className="mt-2 font-display text-4xl font-normal text-white [font-variant-numeric:tabular-nums]">{money(spentNum)}</p>
                <p className="mt-1 text-base text-white/70">
                  {t("spentOf")}
                  {approvedNum !== null && ` ${t("ofLabel")} ${money(approvedNum)}`}
                </p>

                {approvedNum !== null ? (
                  <>
                    <div className="mt-5 h-2.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className={`h-full rounded-full transition-all ${budgetState === "over" ? "bg-red-500" : budgetState === "near" ? "bg-amber-400" : "bg-white/70"}`}
                        style={{ width: `${spentPct}%` }}
                      />
                    </div>
                    <p className="mt-2 text-right text-sm font-normal text-white/65">{t("budgetUsedPct").replace("{pct}", String(Math.round(usedPctRaw)))}</p>

                    <dl className="mt-4 divide-y divide-white/10 overflow-hidden">
                      {[
                        { label: t("budgetApprovedLabel"), value: money(approvedNum), cls: "text-white" },
                        { label: t("budgetSpentLabel"), value: money(spentNum), cls: budgetState === "over" ? "text-red-300" : "text-white" },
                        budgetState === "over"
                          ? { label: t("budgetOverByLabel"), value: money(overByNum), cls: "text-red-300" }
                          : { label: t("budgetRemainingLabel"), value: money(remainingNum ?? 0), cls: budgetState === "near" ? "text-amber-300" : "text-white" },
                      ].map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-3 px-0 py-3">
                          <dt className="text-sm font-normal text-white/70">{row.label}</dt>
                          <dd className={`text-lg font-normal [font-variant-numeric:tabular-nums] ${row.cls}`}>{row.value}</dd>
                        </div>
                      ))}
                    </dl>

                    {budgetState === "over" && (
                      <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3.5 text-sm leading-relaxed text-red-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{t("budgetOverBanner").replace("{over}", money(overByNum)).replace("{pct}", String(Math.round(usedPctRaw)))}</span>
                      </div>
                    )}
                    {budgetState === "near" && (
                      <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3.5 text-sm leading-relaxed text-amber-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{t("budgetNearBanner").replace("{pct}", String(Math.round(usedPctRaw))).replace("{left}", money(remainingNum ?? 0))}</span>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="mt-4 text-sm italic text-white/45">{t("noApprovedBudgetYet")}</p>
                )}

                {canEditBudget && !hideBudgetEditButton && (
                  <button
                    type="button"
                    onClick={openBudgetEdit}
                    className="profile-glass-btn budget-edit-flat mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-normal"
                  >
                    <Pencil className="h-4 w-4" /> {approvedNum === null ? t("budgetSetLabel") : t("budgetEditLabel")}
                  </button>
                )}
                <p className="mt-3 text-center text-[11px] leading-snug text-white/55 sm:text-[13px]">
                  {lastBudgetChange && (
                    <>
                      {t("lastEditedBy").replace("{name}", lastBudgetChange.by || "—").replace("{date}", formatChangeDate(lastBudgetChange.created_at, language === "en" ? undefined : (language as string)))}
                      {" · "}
                    </>
                  )}
                  <button type="button" onClick={() => setShowBudgetHistory(true)} className="underline underline-offset-2 hover:text-white">{t("viewHistoryLabel")}</button>
                </p>
                {lastSynced !== null && (
                  <p className="mt-4 flex items-center justify-center gap-1.5 text-sm font-normal text-white/65" title={t("liveLabel")}>
                    {syncedLabel}
                  </p>
                )}
              </div>

              </aside>

              {isPhone && !readOnly && !isExpenseLocked && !addOpen && (
                <Portal>
                  <button type="button" onClick={() => setAddOpen(true)} aria-label={t("addExpenseTitle")} className="fab-phone btn-live-navy sm:hidden">
                    <Plus className="h-6 w-6 shrink-0 text-white" /><span className="fab-label">{t("fabAdd")}</span>
                  </button>
                </Portal>
              )}
              <section className="min-w-0 space-y-5">
              {/* Add an expense / the records of what was already spent. The form is the default view. */}
              <div className="flex flex-wrap items-center justify-between gap-3 max-sm:justify-start max-sm:gap-x-4 max-sm:gap-y-3">
                <div className={`mx-auto inline-flex max-w-full items-center gap-2 rounded-full max-sm:hidden sm:mx-0`}>
                  <button
                    type="button"
                    onClick={() => setExpenseTab("add")}
                    className={`inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-normal transition sm:gap-2 sm:px-5 sm:text-[15px] ${
                      expenseTab === "add" ? "inv-gray-on" : "text-white hover:bg-white/10"
                    }`}
                  >
                    <Plus className="h-4 w-4" /> {t("addExpenseTitle")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpenseTab("records")}
                    className={`inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-normal transition sm:gap-2 sm:px-5 sm:text-[15px] ${
                      expenseTab === "records" ? "inv-gray-on" : "text-white hover:bg-white/10"
                    }`}
                  >
                    <FileText className="h-4 w-4" /> {t("recordsTab")}
                    <span className="mail-pill rounded-full px-2 py-0.5 text-[12px] font-normal">
                      {summary.expenses.length}
                    </span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => { setExportIncludeMessage(true); setConfirmExportCsv(true); }}
                  disabled={summary.expenses.length === 0}
                  title={t("exportCsvLabel")}
                  className={`file-btn inline-flex h-10 items-center justify-center gap-2 rounded-full px-5 text-[13px] font-normal text-white transition disabled:cursor-not-allowed disabled:opacity-40${phoneView === "budget" ? " max-sm:hidden" : ""}`}
                >
                  <FileSpreadsheet className="h-4 w-4" /> {t("exportCsvLabel")}
                </button>
              </div>

              {isExpenseLocked && (
                <p className="text-sm font-medium text-gold-300 bg-gold-400/10 border border-gold-400/25 rounded-full px-5 py-2.5">
                  {t("expenseAddLockedHint")}
                </p>
              )}
              {(isPhone ? addOpen : expenseTab === "add") && (
              <AddSheet on={isPhone} title={t("addExpenseTitle")} onClose={() => setAddOpen(false)}>
              <form
                onSubmit={handleAddExpense}
                noValidate
                className={`dash-card rep-plain res-filter rounded-2xl p-5 space-y-4 ${isExpenseLocked ? "opacity-60" : ""}`}
              >
                <fieldset disabled={isExpenseLocked} className="space-y-4 min-w-0">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[13px] font-normal text-white mb-1.5">{t("itemExpenseDescPlaceholder")}</label>
                      <input
                        required
                        value={form.item}
                        onChange={(e) => setForm((p) => ({ ...p, item: e.target.value }))}
                        placeholder={t("itemExpenseDescPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3 text-[13px] bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                      />
                    </div>
                    <div>
                      <label className="block text-[13px] font-normal text-white mb-1.5">{t("amountPlaceholder")}</label>
                      <NumberStepper
                        required
                        fullWidth
                        min={0.01}
                        max={MAX_MONEY}
                        step={0.01}
                        value={form.amount}
                        onChange={(v) => setForm((p) => ({ ...p, amount: v }))}
                        placeholder={t("amountPlaceholder")}
                        className="w-full rounded-full border border-white/25 bg-white/10 pl-5 pr-8 py-3 text-[13px] font-sans text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                      />
                    </div>
                  </div>
                  {addDelta > 0 && renderImpact(addDelta)}
                  <div>
                    <label className="block text-[13px] font-normal text-white mb-1.5">{t("notesLabel")}</label>
                    <textarea
                      value={form.notes}
                      onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                      className="w-full rounded-3xl border border-white/25 px-5 py-3 text-[13px] bg-white/10 text-white placeholder:text-white/40 resize-none focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                      rows={2}
                    />
                  </div>
                  <div>
                    <label className="block text-[13px] font-normal text-white mb-1.5">{t("receiptLabel")}</label>
                    <ReceiptField
                      items={receiptItems}
                      onChange={setReceiptItems}
                      onPreview={(item, all) => previewReceiptItem(item, all, form.item || t("receiptLabel"))}
                      onError={setError}
                      emptyLabel={t("attachReceiptRequiredLabel")}
                    />
                    {receiptItems.length === 0 && <p className="mt-1.5 text-[12px] text-white/60">{t("receiptRequiredHint")}</p>}
                    <p className="mt-1.5 text-[12px] text-white/50">{t("fileHintReceipts")}</p>
                  </div>
                  <div className="flex gap-3 pt-1">
                    <SaveButton size="sm" className="flex-1 ev-flat-blue" active={form.item.trim() !== "" || form.amount.trim() !== "" || form.notes.trim() !== "" || receiptItems.length > 0}>{t("addLabel")}</SaveButton>
                  </div>
                </fieldset>
              </form>
              </AddSheet>
              )}

              {(isPhone ? phoneView === "records" : expenseTab === "records") && (
              <div className="space-y-4">
                {summary.expenses.length > 0 && (
                  <div className="dash-card rep-plain res-filter flex items-center justify-between gap-3 flex-wrap rounded-2xl px-5 py-4 text-[13px]">
                    <span className="text-white/75">{t("ledgerCount").replace("{n}", String(summary.expenses.length))}</span>
                    <span className="text-white/75">
                      {t("ledgerTotalSpent")}:{" "}
                      <span className={`font-normal ${budgetState === "over" ? "text-red-300" : "text-white"}`}>{money(spentNum)}</span>
                      {approvedNum !== null && <span className="text-white/60"> / {money(approvedNum)}</span>}
                    </span>
                  </div>
                )}
                <div className="max-h-none space-y-0 divide-y divide-white/10 pr-0">
                  {summary.expenses.length === 0 ? (
                    <div className="py-8 text-center max-sm:py-4">
                      <p className="text-sm text-white/40 italic">{t("noExpensesRecorded")}</p>
                      {!isExpenseLocked && (
                        <button
                          type="button"
                          onClick={() => setExpenseTab("add")}
                          className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-sage-700 hover:bg-sage-800 text-white px-5 py-2 text-sm font-bold transition max-sm:hidden"
                        >
                          <Plus className="h-4 w-4" /> {t("ledgerAddFirst")}
                        </button>
                      )}
                    </div>
                  ) : (
                    summary.expenses.map((exp) => {
                      const meta = ledger.get(exp.id);
                      const amt = Number(exp.amount) || 0;
                      const share = approvedNum ? (amt / approvedNum) * 100 : null;
                      const receipts = exp.receipt_urls?.length ? exp.receipt_urls : exp.receipt_url ? [exp.receipt_url] : [];
                      const dateLabel = fmtLedgerDate(exp.created_at, locale);
                      return (
                        <div
                          key={exp.id}
                          className="px-0 py-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                <p className="text-base font-normal text-white truncate">{tc(exp.item, language as any)}</p>
                                {receipts.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => openSavedReceipt(receipts, exp.item)}
                                    title={t("viewReceiptLabel")}
                                    className="inline-flex items-center gap-0.5 text-white/50 transition shrink-0"
                                  >
                                    <Paperclip className="h-3.5 w-3.5" />
                                    {receipts.length > 1 && <span className="text-[11px] font-semibold">{receipts.length}</span>}
                                  </button>
                                )}
                                {meta?.crossing && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                                    <AlertTriangle className="h-3 w-3" /> {t("ledgerPushedOver")}
                                  </span>
                                )}
                                {meta?.over && !meta.crossing && (
                                  <span className="rounded-full border border-red-400/40 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-red-300">{t("ledgerOverBudgetTag")}</span>
                                )}
                              </div>
                              {exp.notes && <p className="mt-1 text-sm text-white/70 whitespace-pre-wrap break-words">{tc(exp.notes, language as any)}</p>}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span className={`mr-2 text-lg font-normal [font-variant-numeric:tabular-nums] ${meta?.over ? "text-red-300" : "text-white"}`}>{money(amt)}</span>
                              {(exp.activity_log_urls?.length ?? 0) > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setHistoryExpense({ item: exp.item, amount: amt, notes: exp.notes, receipts, entries: exp.activity_log_urls ?? [] })}
                                  title={t("expenseHistoryButton").replace("{n}", String(exp.activity_log_urls?.length ?? 0))}
                                  aria-label={t("expenseHistoryButton").replace("{n}", String(exp.activity_log_urls?.length ?? 0))}
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-white/60 transition hover:bg-white/10 "
                                >
                                  <History className="h-3.5 w-3.5" />
                                  <span className="text-[11px] font-semibold">{exp.activity_log_urls?.length}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditExpense(exp)}
                                disabled={isExpenseLocked}
                                title={isExpenseLocked ? t("expenseEventLockedHint") : t("editLabel")}
                                className="p-2 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-white/60"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteExpense({ id: exp.id, item: exp.item, amount: amt })}
                                disabled={isExpenseLocked}
                                title={isExpenseLocked ? t("expenseEventLockedHint") : t("deleteTitle")}
                                className="p-2 rounded-full text-white/70 hover:text-red-400 hover:bg-red-500/10 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-white/60"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/65">
                            {dateLabel && <span>{dateLabel}</span>}
                            {exp.recorded_by && <span>{t("ledgerRecordedBy").replace("{name}", exp.recorded_by)}</span>}
                            {share !== null && <span>{t("ledgerShareOfBudget").replace("{pct}", String(Math.round(share)))}</span>}
                            {meta && <span>{t("ledgerRunningTotal")}: <span className={meta.over ? "text-red-300 font-semibold" : "text-white/85 font-semibold"}>{money(meta.running)}</span></span>}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              )}
              </section>
              </div>
            </div>
      )}
      <StatusModal open={!!error} type="error" title={t("errorTitle")} message={error || ""} okLabel={t("okLabel")} onClose={() => setError(null)} z={60} />
      <StatusModal open={!!budgetWarning} type="warning" title={t("overBudgetTitle")} message={budgetWarning || ""} okLabel={t("okLabel")} onClose={() => setBudgetWarning(null)} z={60} />

      {/* Edit Expense modal -- dark navy card, same treatment as the
          Households/Inventory Edit modals (this page's own core edit
          form, as opposed to the confirm/success/error/receipt modals
          further below which stay on their original light theme). */}
      {editingExpense && (
        <FormDrawer
          title={t("editExpenseTitle")}
          onClose={() => !savingEdit && handleCloseEditExpense()}
          onSubmit={handleUpdateExpense}
          footer={<SaveButton className="w-full ev-flat-blue" active={!(savingEdit || isEditExpenseUnchanged)} title={isEditExpenseUnchanged ? t("noChangesToSaveHint") : undefined}>{savingEdit ? t("savingLabel") : t("saveChanges")}</SaveButton>}
        >
          <FormSection title={t("secExpenseDetails")} className="space-y-5">
          <div>
            <label className="block text-[13px] font-normal text-white mb-1.5">{t("itemExpenseDescPlaceholder")}</label>
            <input required value={editForm.item} onChange={(e) => setEditForm((p) => ({ ...p, item: e.target.value }))} className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50" />
          </div>
          <div>
            <label className="block text-[13px] font-normal text-white mb-1.5">{t("amountPlaceholder")}</label>
            {/* Our own up/down buttons instead of the browser's native
                spinner -- see NumberStepper.tsx for why. */}
            <NumberStepper
              required
              fullWidth
              min={0.01}
              max={MAX_MONEY}
              step={0.01}
              value={editForm.amount}
              onChange={(v) => setEditForm((p) => ({ ...p, amount: v }))}
              className="w-full rounded-full border border-white/25 bg-white/10 pl-5 pr-8 py-3.5 text-base font-sans text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
            />
          </div>
          {Math.abs(editDelta) > 0.004 && renderImpact(editDelta)}
          <div>
            <label className="block text-[13px] font-normal text-white mb-1.5">{t("notesLabel")}</label>
            <textarea value={editForm.notes} onChange={(e) => setEditForm((p) => ({ ...p, notes: e.target.value }))} className="w-full rounded-3xl border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50" rows={3} />
          </div>
          </FormSection>
          <FormSection title={t("receiptLabel")} className="space-y-5">
          <div>
            <label className="block text-[13px] font-normal text-white mb-1.5">{t("receiptLabel")}</label>
            <ReceiptField
              items={editReceiptItems}
              onChange={setEditReceiptItems}
              onPreview={(item, all) => previewReceiptItem(item, all, editForm.item || t("receiptLabel"))}
              onError={setError}
            />
            <p className="mt-2 text-sm text-white/50">{t("fileHintReceipts")}</p>
          </div>
          </FormSection>
          <ActivityLog entries={editHistory} onOpen={(url, urls) => openEarlierReceipt(url, urls, editForm.item || t("receiptLabel"))} />
        </FormDrawer>
      )}

      {/* Read-only history: works for finished events too, where Edit is locked. */}
      {historyExpense && (
        <FormDrawer
          z="z-[55]"
          title={t("expenseHistoryTitle")}
          subtitle={tc(historyExpense.item, language as any)}
          onClose={() => setHistoryExpense(null)}
          footer={<button type="button" onClick={() => setHistoryExpense(null)} className="w-full rounded-full border border-white/15 bg-white/[0.06] px-6 py-3 text-[15px] font-semibold text-white transition hover:bg-white/10">{t("closeLabel")}</button>}
        >
          <FormSection title={t("secExpenseDetails")} className="space-y-3">
            <p className="flex items-start gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/60 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-0">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-white/45" />
              {isExpenseLocked
                ? t("expenseHistoryLocked")
                : t("expenseHistoryOpen")}
            </p>
            <div className="flex items-baseline justify-between gap-3 text-[15px]">
              <span className="font-semibold text-white">{tc(historyExpense.item, language as any)}</span>
              <span className="font-bold text-[#A3C0BC] [font-variant-numeric:tabular-nums]">{money(historyExpense.amount)}</span>
            </div>
            {historyExpense.notes && <p className="whitespace-pre-wrap break-words text-sm text-white/55">{tc(historyExpense.notes, language as any)}</p>}
            {historyExpense.receipts.length > 0 && (
              <button
                type="button"
                onClick={() => openSavedReceipt(historyExpense.receipts, historyExpense.item)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
              >
                <Paperclip className="h-4 w-4" /> {t("expenseHistoryCurrent")} ({historyExpense.receipts.length})
              </button>
            )}
          </FormSection>
          <ActivityLog defaultOpen entries={historyExpense.entries} onOpen={(url, urls) => openEarlierReceipt(url, urls, historyExpense.item || t("receiptLabel"))} />
        </FormDrawer>
      )}

      {/* Unsaved-changes guard for the Edit Expense modal */}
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
                  setEditingExpense(null);
                }}
                className="px-5 py-2.5 rounded-full bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm transition"
              >
                {t("discardCloseButton")}
              </button>
            </div>
          </div>
        </div></Portal>
      )}

      {/* Confirm steps spell out the budget consequence: what remains, or
          exactly how far over budget the change leaves the event. */}
      <ConfirmDialog confirmClassName={addImpact?.kind === "over" ? undefined : "bg-[#3B5B8F] text-white font-semibold hover:bg-[#324F7E]"}
        open={showAddExpenseConfirm}
        icon={addImpact?.kind === "over" ? <AlertTriangle size={32} /> : <Plus size={32} />}
        tone={addImpact?.kind === "over" ? "danger" : "brand"}
        title={t("confirmAddExpenseTitle")}
        body={
          addImpact
            ? addImpact.kind === "over"
              ? t("confirmAddOverBody").replace("{amount}", money(addDelta)).replace("{over}", money(addImpact.overAfter))
              : t("confirmAddWithinBody").replace("{amount}", money(addDelta)).replace("{left}", money(addImpact.leftAfter))
            : t("confirmAddExpenseBody")
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={addImpact?.kind === "over" ? t("yesAddAnyway") : t("yesAdd")}
        onCancel={() => setShowAddExpenseConfirm(false)}
        onConfirm={performAddExpense}
      />

      <ConfirmDialog confirmClassName={editImpact?.kind === "over" ? undefined : "bg-[#3B5B8F] text-white font-semibold hover:bg-[#324F7E]"}
        open={showEditExpenseConfirm}
        icon={editImpact?.kind === "over" ? <AlertTriangle size={32} /> : <Pencil size={32} />}
        tone={editImpact?.kind === "over" ? "danger" : "brand"}
        title={t("confirmUpdateExpenseTitle")}
        body={
          editImpact && Math.abs(editDelta) > 0.004
            ? editImpact.kind === "over"
              ? t("confirmUpdateOverBody").replace("{over}", money(editImpact.overAfter))
              : editImpact.wasOver
              ? t("impactBackWithin").replace("{left}", money(editImpact.leftAfter))
              : t("confirmUpdateExpenseBody")
            : t("confirmUpdateExpenseBody")
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={editImpact?.kind === "over" && Math.abs(editDelta) > 0.004 ? t("yesSaveAnyway") : t("yesUpdate")}
        onCancel={() => setShowEditExpenseConfirm(false)}
        onConfirm={performUpdateExpense}
      />

      <StatusModal open={!!expenseSuccessMessage} type="success" title={t("expenseSuccessTitle")} message={expenseSuccessMessage || ""} okLabel={t("okLabel")} onClose={() => setExpenseSuccessMessage(null)} />

      <PhotoViewer
        url={viewingReceipt?.url ?? null}
        name={viewingReceipt?.item ?? ""}
        label={t("receiptLabel")}
        urls={viewingReceipt?.files?.map((f) => f.url)}
        mimes={Object.fromEntries((viewingReceipt?.files ?? []).filter((f) => f.mime).map((f) => [f.url, f.mime as string]).concat(viewingReceipt?.mime ? [[viewingReceipt.url, viewingReceipt.mime]] : []))}
        allowDownload={!viewingReceipt?.local}
        onSelect={(u) => setViewingReceipt((cur) => (cur ? { ...cur, url: u, mime: cur.files?.find((f) => f.url === u)?.mime } : cur))}
        onClose={closeReceiptViewer}
        z={70}
      />

      {/* Same confirm-before/success-after pattern for the expense report
          CSV export button above. */}
      <ConfirmDialog confirmClassName="bg-[#3B5B8F] text-white font-semibold hover:bg-[#324F7E]"
        open={confirmExportCsv}
        icon={<FileSpreadsheet className="h-9 w-9" />}
        title={t("confirmExportCsvTitle")}
        body={
          <div>
            <p>{t("confirmExportCsvBody")}</p>
            <p className="mt-5 text-left text-sm font-bold uppercase tracking-wide text-white/80">{t("rptOtherHeading")}</p>
            <button
              type="button"
              onClick={() => setExportIncludeMessage((v) => !v)}
              aria-pressed={exportIncludeMessage}
              className={`mt-2 flex w-full items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${
                exportIncludeMessage ? "border-[#A3C0BC]/50 bg-[#A3C0BC]/[0.07]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"
              }`}
            >
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${exportIncludeMessage ? "border-[#A3C0BC] bg-[#4FBEB0] text-[#0A0E1A]" : "border-white/25"}`}>
                {exportIncludeMessage && <Check className="h-3.5 w-3.5" strokeWidth={3.5} />}
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-white">{t("rptSecMessage")}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-white/45">{t("rptSecMessageDesc")}</span>
              </span>
            </button>
          </div>
        }
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("downloadLabel")}
        onCancel={() => setConfirmExportCsv(false)}
        onConfirm={performExportExpensesCsv}
      />
      <StatusModal
        open={exportCsvSuccess}
        type="success"
        title={t("downloadSuccessTitle")}
        message={t("csvDownloadSuccessMessage")}
        okLabel={t("okLabel")}
        onClose={() => setExportCsvSuccess(false)}
      />

      <ArchiveReasonDialog
        open={!!deleteExpense}
        mode="archive"
        module="expense"
        subject={deleteExpense ? `${deleteExpense.item} (${money(deleteExpense.amount)})` : ""}
        busy={deletingExpense}
        z={10000}
        onCancel={() => setDeleteExpense(null)}
        onConfirm={confirmDeleteExpense}
        extra={(() => {
          const imp = deleteExpense ? computeImpact(-deleteExpense.amount) : null;
          return imp && imp.wasOver && imp.kind === "within" ? (
            <p className="rounded-xl border border-[#A3C0BC]/30 bg-[#A3C0BC]/10 px-3.5 py-2.5 text-center text-sm text-[#9BE3D8]">
              {t("impactBackWithin").replace("{left}", money(imp.leftAfter))}
            </p>
          ) : null;
        })()}
      />

      {/* Approved budget pop-up: amount + reason, with a link to the history */}
      {budgetEdit !== null && (
        <Portal>
          <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={() => !savingBudget && setBudgetEdit(null)}>
            <form
              role="dialog"
              aria-modal="true"
              onSubmit={handleBudgetSubmit}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-y-auto rounded-[32px] border border-white/15 bg-[#0A0E1A] p-6 sm:p-8"
            >
              <div className="mb-1 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-normal text-white">{t("budgetEditTitle")}</h3>
                  <p className="mt-1 text-[13px] text-white/50">{t("budgetEditHint")}</p>
                </div>
                <button type="button" onClick={() => !savingBudget && setBudgetEdit(null)} aria-label={t("closeLabel")} className="p-1 text-white/70 hover:text-white"><X className="h-5 w-5" /></button>
              </div>

              <div className="mt-5 space-y-5">
                <div>
                  <label className="block text-[13px] font-normal text-white mb-1.5">{t("budgetEditFieldLabel")}</label>
                  <NumberStepper
                    fullWidth
                    min={0}
                    max={MAX_MONEY}
                    step={0.01}
                    value={budgetEdit}
                    onChange={(v) => setBudgetEdit(v)}
                    placeholder={t("amountPlaceholder")}
                    className="w-full rounded-full border border-white/25 bg-white/10 pl-5 pr-8 py-3.5 text-base font-sans text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                  />
                  <p className="mt-2 text-xs text-white/40">{t("budgetClearHint")}</p>
                </div>

                <div className="flex items-center justify-between text-[13px] text-white/60">
                  <span>{t("budgetSpentLabel")}: <span className="text-white">{money(spentNum)}</span></span>
                  <span>{t("budgetApprovedLabel")}: <span className="text-white">{approvedNum !== null ? money(approvedNum) : "—"}</span></span>
                </div>
                {budgetPreview}

                <div>
                  <label className="block text-[13px] font-normal text-white mb-2">{t("changeReasonLabel")}</label>
                  <div className="flex flex-wrap gap-2">
                    {reasonChips.map((label) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setReasonChoice(label)}
                        aria-pressed={reasonChoice === label}
                        className={`rounded-full border px-4 py-2 text-[13px] font-normal transition ${reasonChoice === label ? "inv-gray-on border-transparent text-white" : "border-white/15 text-white/70 hover:bg-white/5"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {reasonChoice === t("reasonOther") && (
                    <input
                      type="text"
                      value={reasonText}
                      maxLength={255}
                      onChange={(e) => setReasonText(e.target.value)}
                      placeholder={t("reasonOtherPlaceholder")}
                      className="mt-3 w-full rounded-full border border-white/25 bg-white/10 px-5 py-3 text-[14px] font-normal text-white placeholder:text-white/40 focus:outline-none focus:border-white/50"
                    />
                  )}
                  {!budgetEditUnchanged && !budgetReason && <p className="mt-2 text-xs text-white/40">{t("reasonRequiredHint")}</p>}
                </div>
              </div>

              <div className="mt-6 space-y-3">
                <SaveButton className="w-full ev-flat-blue" active={!(savingBudget || budgetEditUnchanged || budgetEditInvalid || !budgetReason)} title={budgetEditUnchanged ? t("noChangesToSaveHint") : undefined}>{savingBudget ? t("savingLabel") : t("saveChanges")}</SaveButton>
                <button type="button" onClick={() => setShowBudgetHistory(true)} className="file-btn w-full rounded-full px-6 py-3 text-[15px] font-semibold">{t("viewHistoryLabel")}</button>
              </div>
            </form>
          </div>
        </Portal>
      )}
      {showBudgetHistory && selectedEventId && (
        <ChangeHistoryModal eventId={selectedEventId} kind="budget" onClose={() => setShowBudgetHistory(false)} />
      )}

      <ConfirmDialog confirmClassName="bg-[#3B5B8F] text-white font-semibold hover:bg-[#324F7E]"
        open={showBudgetConfirm}
        icon={<Pencil size={32} />}
        title={t("confirmBudgetTitle")}
        body={t("confirmBudgetBody").replace("{from}", approvedNum !== null ? money(approvedNum) : t("budgetNoneWord")).replace("{to}", newBudgetValue !== null ? money(newBudgetValue) : t("budgetNoneWord"))}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setShowBudgetConfirm(false)}
        onConfirm={performBudgetSave}
        z={60}
      />
    </>
  );
}
