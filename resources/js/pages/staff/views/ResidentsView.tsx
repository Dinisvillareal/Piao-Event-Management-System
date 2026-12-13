import { notifyMyPhotoChanged } from "../../../hooks/useMyPhoto";
import PhotoViewer from "../../../components/ui/PhotoViewer";
import Portal from "../../../components/ui/Portal";
import PagerSkeleton from "../../../components/ui/PagerSkeleton";
import SaveButton from "../../../components/ui/SaveButton";
import useServerMatchIds from "../../../hooks/useServerMatchIds";
import { highlightMatches } from "../../../lib/highlight";
import SuffixSelect from "../../../components/ui/SuffixSelect";
import PurokSelect from "../../../components/ui/PurokSelect";
import FilterBar, { type FilterDef, type ExtraChip } from "../../../components/ui/FilterBar";
import QuickTabs from "../../../components/ui/QuickTabs";
import { MailBottomNav, MailSentinel } from "../../../components/ui/MailUI";
import useFilterSwitching from "../../../hooks/useFilterSwitching";
import FormSelect from "../../../components/ui/FormSelect";
import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { createPortal } from "react-dom";
import { renderMemberIdCard, renderMemberIdCardSides } from "../../../lib/memberIdCard";
import IdCardFlip from "../../../components/ui/IdCardFlip";
import BarangayPositionField, { type BarangayPositionValue } from "../../../components/ui/BarangayPositionField";
import { useBarangayOfficials, OFFICIALS_CHANGED_EVENT } from "../../../lib/barangayOfficials";
import { exportResidentsXlsx, RESIDENT_EXPORT_COLUMNS, MIN_EXPORT_COLUMNS, type ResidentExportColumnKey } from "../../../lib/residentsExport";
import api from "../../../lib/api";
import PasswordConfirmDialog from "../../../components/auth/PasswordConfirmDialog";
import ActivationSlipModal, { type ActivationSlip } from "../../../components/auth/ActivationSlipModal";
import {
  Search,
  X as XIcon,
  Archive,
  CheckCircle,
  AlertTriangle,
  Plus,
  Pencil,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  UserPlus,
  QrCode,
  Download,
  FileSpreadsheet,
  FileText,
  ArrowLeft,
  Trash2,
  Save,
  Lock,
  ImagePlus,
  ShieldCheck,
  Check,
  ListChecks,
  Eye,
  KeyRound,
  Users,
  UserCheck,
  UserX,
  RefreshCw,
  Image as ImageIcon,
} from "lucide-react";
import DatePicker from "../../../components/ui/DatePicker";
import SearchableSelect from "../../../components/ui/SearchableSelect";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import SlideOutGhost from "../../../components/ui/SlideOutGhost";
import StatusModal from "../../../components/ui/StatusModal";
import Skeleton from "../../../components/ui/Skeleton";
import SearchBar from "../../../components/ui/SearchBar";
import { matchesSearch } from "../../../lib/search";
import DefaultAvatar from "../../../components/ui/DefaultAvatar";
import { HEADER_BACK_EVENT, OPEN_PAGE_SEARCH_EVENT } from "../../../components/layout/PhoneChrome";
import PhonePageSearch from "../../../components/ui/PhonePageSearch";
import GmailFilter from "../../../components/ui/GmailFilter";
import { useLanguage } from "../../../i18n/LanguageContext";

import { tc } from "../../../lib/contentTranslations";
import ArchiveReasonDialog from "../../../components/ui/ArchiveReasonDialog";
import { useCappedLoading } from "../../../hooks/useCappedLoading";
import { rs } from "../../../lib/redStar";
import ActionMenu, { type ActionMenuItem } from "../../../components/ui/ActionMenu";
// ─── Types ────────────────────────────────────────────────────────────────────
interface Membership {
  id: number;
  name: string;
  eligible_current_statuses?: { id: number; label: string }[];
  eligible_civil_statuses?: { id: number; label: string }[];
  eligible_gender?: string | null;
  eligible_age_brackets?: { id: number; label: string; min_age: number; max_age: number | null }[];
}

interface CivilStatusOption {
  id: number;
  label: string;
}

interface CurrentStatusOption {
  id: number;
  label: string;
  category?: string;
}

// Display order + pick rule of the Current Status groups. Only "employment"
// is pick-one (Student / Unemployed / Out-of-School Youth contradict each
// other); the server enforces the same rule.
const CS_GROUPS = ["employment", "household", "sector", "economic", "other"] as const;

// Highest schooling completed (pick one). The value is what is saved; the label is translated.
const EDUCATION_LEVELS: { value: string; key: string }[] = [
  { value: "Elementary", key: "eduElementary" },
  { value: "High School", key: "eduHighSchool" },
  { value: "Vocational", key: "eduVocational" },
  { value: "College", key: "eduCollege" },
  { value: "Postgraduate", key: "eduPostgraduate" },
];
const csCategoryOf = (c?: string) => ((CS_GROUPS as readonly string[]).includes(c ?? "") ? (c as string) : "other");

interface AgeBracketOption {
  id: number;
  label: string;
  min_age: number;
  max_age: number | null;
}

interface HouseholdOption {
  id: number;
  code: string;
  address: string | null;
}

// Shape returned by GET /users/{id}/attendances (EventAttendanceController::getMemberHistory)
interface AttendanceRecord {
  id: number;
  eventId: number;
  eventTitle: string;
  eventDate: string;
  location: string;
  timeIn: string | null;
  timeOut: string | null;
  status: string;
  isEventDeleted: boolean;
}

// Checkbox used by the export dialog -- same look as the Reports "Print & Export Options" boxes.
function ExportBox({ checked }: { checked: boolean }) {
  return (
    <span
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
        checked ? "border-[#A3C0BC] bg-[#4FBEB0] text-[#0A0E1A]" : "border-white/25 bg-transparent"
      }`}
    >
      {checked && <Check className="h-3.5 w-3.5" strokeWidth={3.5} />}
    </span>
  );
}

const exportPresetBtn = "rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-1.5 text-[13px] font-semibold text-white/70 transition hover:border-white/30 hover:bg-white/10 hover:text-white";

interface ResidentRow {
  id: string;
  real_id: number;
  lastName: string;
  firstName: string;
  middleName: string;
  suffix: string;
  barangayPosition: BarangayPositionValue;
  contactNumber: string;
  memberships: string;
  role: string;
  hasAccount: boolean;
  password: string;
  passwordChangedByUser: boolean;
  pendingActivation: boolean;
  photo: string;
  deleted_at: string | null;
  birthDate: string;
  placeOfBirth: string;
  citizenship: string;
  occupation: string;
  sectorOther: string;
  educationLevel: string;
  address: string;
  age: number | null;
  ageGroup: string | null;
  civilStatusId: number | null;
  civilStatus: string | null;
  currentStatusIds: number[];
  currentStatuses: { id: number; label: string }[];
  gender: string | null;
  isHouseholdHead: boolean;
  household: HouseholdOption | null;
}

type AddForm = {
  firstName: string;
  middleName: string;
  suffix: string;
  barangayPosition: BarangayPositionValue;
  lastName: string;
  contactNumber: string;
  role: string;
  // Portal login -- optional at registration. When on, a password is
  // required (the username is the generated PR-#### code).
  hasAccount: boolean;
  password: string;
  hasMemberships: boolean;
  selectedMemberships: number[];
  birthDate: string;
  placeOfBirth: string;
  citizenship: string;
  occupation: string;
  sectorOther: string;
  educationLevel: string;
  address: string;
  civilStatusId: number | null;
  currentStatusIds: number[];
  gender: string;
  isHouseholdHead: boolean;
  householdId: number | null;
};

type EditForm = {
  real_id: number;
  firstName: string;
  middleName: string;
  suffix: string;
  barangayPosition: BarangayPositionValue;
  lastName: string;
  contactNumber: string;
  role: string;
  hasAccount: boolean;
  password: string;
  passwordChangedByUser: boolean;
  pendingActivation: boolean;
  hasMemberships: boolean;
  selectedMemberships: number[];
  deleted_at: string | null;
  birthDate: string;
  placeOfBirth: string;
  citizenship: string;
  occupation: string;
  sectorOther: string;
  educationLevel: string;
  address: string;
  civilStatusId: number | null;
  currentStatusIds: number[];
  gender: string;
  isHouseholdHead: boolean;
  householdId: number | null;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const csrfToken = () =>
  document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? "";

const capitalizeName = (v: string) =>
  v
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");

const formatContactNumber = (v: string) => {
  const digits = v.replace(/\D/g, "").slice(0, 11);
  if (digits.length === 0) return "";
  if (digits.length <= 4) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
};

const displayContact = (num: string) => formatContactNumber(num);

const formatDateShort = (value: string | null | undefined, locale?: string) => {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
};

const safeParseJson = async (res: Response): Promise<any> => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { message: `Server error (${res.status}). Please check Laravel logs.` };
  }
};

// Same sage/gold/terracotta family, and the same rotate-by-position
// assignment, as the Budget Snapshot bars on the Dashboard (barTones in
// DashboardView.tsx) -- kept in sync so a membership badge and a budget
// bar in the same slot always read as the same color.
const BADGE_COLORS = [
  "bg-[#A3C0BC]/15 text-[#A3C0BC]",
  "bg-gold-400/15 text-gold-300",
  "bg-[#A3C0BC]/15 text-[#A3C0BC]",
  "bg-gold-500/15 text-gold-200",
  "bg-white/10 text-white/70",
  "bg-[#A3C0BC]/10 text-[#A3C0BC]",
  "bg-gold-400/10 text-gold-400",
  "bg-white/[0.08] text-white/60",
];

const getMembershipBadgeStyle = (idx: number) =>
  BADGE_COLORS[idx % BADGE_COLORS.length];

const highlightText = (text: string | null | undefined, query: string) => highlightMatches(text, query);

const emptyAdd = (): AddForm => ({
  firstName: "",
  middleName: "",
  suffix: "",
  barangayPosition: "",
  lastName: "",
  contactNumber: "",
  role: "Resident",
  hasAccount: true,
  password: "",
  hasMemberships: false,
  selectedMemberships: [],
  birthDate: "",
  placeOfBirth: "",
  citizenship: "Filipino",
  occupation: "",
  sectorOther: "",
  educationLevel: "",
  address: "",
  civilStatusId: null,
  currentStatusIds: [],
  gender: "",
  isHouseholdHead: false,
  householdId: null,
});

// ─── Normalize helper for duplicate checking ──────────────────────────────────
const normalizeName = (s: string) =>
  s.trim().toLowerCase().replace(/\s+/g, " ");

const SUFFIX_OPTIONS = ["Jr.", "Sr.", "II", "III", "IV", "V"];

// "Juan Cruz" + "Jr." -> "Juan Cruz, Jr." (display only)
const withSuffix = (name: string, suffix?: string | null) =>
  suffix && suffix.trim() ? `${name}, ${suffix.trim()}` : name;

const PUROK_OPTIONS = [
  "Purok 1",
  "Purok 2",
  "Purok 3",
  "Purok 4",
  "Purok 5",
  "Purok 6",
  "Purok 7",
] as const;

// ─── Component ────────────────────────────────────────────────────────────────
export default function ResidentsView({ isHeadStaff = false }: { isHeadStaff?: boolean }) {
  const { t, locale, language } = useLanguage();
  // Current Barangay Captain / Secretary (one each) -- drives the replace notice in the forms.
  const officials = useBarangayOfficials();
  const [residentsData, setResidentsData] = useState<ResidentRow[]>([]);
  const [availableMemberships, setAvailableMemberships] = useState<Membership[]>([]);
  const [householdOptions, setHouseholdOptions] = useState<HouseholdOption[]>([]);

  // ─── Quick "add new household" panel (opened from either resident form) ──
  const [showAddHousehold, setShowAddHousehold] = useState<false | { isEdit: boolean }>(false);
  const [newHouseholdAddress, setNewHouseholdAddress] = useState("");
  const [newHouseholdContact, setNewHouseholdContact] = useState("");
  const [addHouseholdSaving, setAddHouseholdSaving] = useState(false);
  const [addHouseholdError, setAddHouseholdError] = useState("");
  const [dirLoading, setLoading] = useState(false);
  const [pageLoading, setPageLoading] = useCappedLoading(true);
  const loading = dirLoading || pageLoading;
  // The rows of the current page, already filtered/sorted by the server, and the tab sizes.
  const [pageRows, setPageRows] = useState<ResidentRow[]>([]);
  const [pageMeta, setPageMeta] = useState({ total: 0, last_page: 1 });
  const [tabTotals, setTabTotals] = useState({ all: 0, members: 0, not_members: 0 });
  const [reloadTick, setReloadTick] = useState(0);
  const pageSeq = useRef(0);
  const [apiError, setApiError] = useState<string | null>(null);
  // Popped up (instead of buried in an inline banner) for every save
  // failure -- validation rejections (e.g. membership eligibility) and
  // generic server/network failures alike -- per "all validations plsss".
  const [apiErrorTitle, setApiErrorTitle] = useState<string>("");

  const [residentSearch, setResidentSearch] = useState("");
  // Simple membership-status filter, matching the pill row on the
  // Residents list (all active residents / has at least one membership /
  // has none yet). Role, account and age-bracket filtering used to live
  // here as separate dropdowns; those are still reachable via search
  // (which already matches on role) and the dedicated Age & Status
  // Categories / Archive pages.
  const [membershipFilter, setMembershipFilter] = useState<"all" | "members" | "not-members">("all");
  // Extra filters + sort (FilterBar). "all" means "no filter".
  const [ageFilter, setAgeFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [civilFilter, setCivilFilter] = useState("all");
  const [currentFilter, setCurrentFilter] = useState("all");
  const [membershipNameFilter, setMembershipNameFilter] = useState("all");
  const [sortKey, setSortKey] = useState("recent");
  const filterSwitching = useFilterSwitching([residentSearch, membershipFilter, ageFilter, genderFilter, civilFilter, currentFilter, membershipNameFilter, sortKey]);
  const [currentPage, setCurrentPage] = useState(1);
  // Brief skeleton flash on every page switch (table rows + pager), same
  // as Inventory -- the list paginates client-side so there's nothing to
  // actually wait on, but the flash keeps paging consistent app-wide.
  const [pageSwitchingRaw, setPageSwitching] = useState(false);
  const pageSwitching = pageSwitchingRaw || filterSwitching;
  const pageSwitchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goToPage = (updater: number | ((p: number) => number)) => {
    setCurrentPage(updater as any);
    setPageSwitching(true);
    if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current);
    pageSwitchTimer.current = setTimeout(() => setPageSwitching(false), 0);
  };
  useEffect(() => () => { if (pageSwitchTimer.current) clearTimeout(pageSwitchTimer.current); }, []);
  // Phones: no pager -- the list keeps loading as you scroll (20 at a time) 
  const [isPhone, setIsPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const itemsPerPage = 20;
  const [phoneRows, setPhoneRows] = useState<ResidentRow[]>([]);

  const [showAddForm, setShowAddForm] = useState(false);
  // Membership dropdown state lives here because MembershipPicker is re-created on each render.
  const [memPickerOpen, setMemPickerOpen] = useState(false);
  const [memPickerSearch, setMemPickerSearch] = useState("");
  const [sectorOtherOpen, setSectorOtherOpen] = useState(false);
  const [viewRecord, setViewRecord] = useState<string | null>(null);
  // Phones: while a resident's profile is open, the top bar shows a back arrow (instead of the menu button).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: viewRecord ? () => setViewRecord(null) : null, label: viewRecord ? t("resResidentProfile") : "", onSearch: viewRecord ? () => window.dispatchEvent(new Event(OPEN_PAGE_SEARCH_EVENT)) : null } }));
    return () => { window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: null, onSearch: null } })); };
  }, [viewRecord]);
  const [showQrPanel, setShowQrPanel] = useState(false);
  const [showQrDownloadConfirm, setShowQrDownloadConfirm] = useState(false);
  const [showQrDownloadSuccess, setShowQrDownloadSuccess] = useState(false);
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceRecord[]>([]);
  const [attHistSearch, setAttHistSearch] = useState("");
  useEffect(() => { setAttHistSearch(""); }, [viewRecord]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);
  const [qrCardUrl, setQrCardUrl] = useState<string | null>(null);
  // Front/back images for the turning preview (qrCardUrl is the combined download image).
  const [qrCardSides, setQrCardSides] = useState<{ front: string; back: string } | null>(null);
  const [editRecord, setEditRecord] = useState<string | null>(null);
  // When Edit Record was opened from a resident's profile, closing the form (cancel or save)
  // goes back to that profile, not to the master list.
  const [editFromProfile, setEditFromProfile] = useState<string | null>(null);
  const closeEditForm = () => {
    setEditRecord(null);
    if (editFromProfile) {
      setViewRecord(editFromProfile);
      setEditFromProfile(null);
    }
  };

  // The Add/Edit panels are `fixed` full-page take-overs, so they need to
  // start exactly where the page content starts (right under the top header).
  // A hardcoded offset drifts whenever the header height changes (wrapped
  // title, banner, zoom), which let the table strip peek out above the
  // panel. Measure the real content scroller instead.
  const [panelTop, setPanelTop] = useState(73);
  // Show/hide toggle for the account password field (Add + Edit forms).
  const panelOpen = showAddForm || !!editRecord || !!viewRecord;
  useLayoutEffect(() => {
    if (!panelOpen) return;
    const measure = () => {
      const el = document.getElementById("staff-content-scroll");
      if (el) setPanelTop(Math.max(0, Math.round(el.getBoundingClientRect().top)));
    };
    measure();
    // Banners (offline notice, etc.) can change the pane's position after the
    // panel opens, so keep re-measuring while it is open.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(document.body);
    const raf = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    // Focusing a field or scrollIntoView can scroll the page itself (not just
    // the content pane), which moves the pane's top edge without resizing
    // anything -- re-measure on any scroll so the panel never leaves a strip
    // of the list peeking out above it.
    window.addEventListener("scroll", measure, true);
    const settle = window.setTimeout(measure, 350);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [panelOpen]);

  // Attendance status arrives from the API in mixed case ("missed",
  // "Incomplete", ...). Normalize, then show the translated, capitalized label.
  const attendanceStatusLabel = (status: string) => {
    const key = String(status ?? "").trim().toLowerCase();
    if (key === "complete") return t("statusComplete");
    if (key === "incomplete") return t("statusIncomplete");
    if (key === "missed") return t("statusMissed");
    return key ? key.charAt(0).toUpperCase() + key.slice(1) : "";
  };
  const [deleteRecord, setDeleteRecord] = useState<string | null>(null);
  const [archivingResident, setArchivingResident] = useState(false);
  const [showDeleteSuccess, setShowDeleteSuccess] = useState(false);
  const [showUpdateSuccess, setShowUpdateSuccess] = useState(false);
  const [showAddSuccess, setShowAddSuccess] = useState(false);
  // One-time activation slip (shown once after the server issues it) and the
  // "print a new slip" confirmation.
  const [activationSlip, setActivationSlip] = useState<ActivationSlip | null>(null);
  const [slipConfirmFor, setSlipConfirmFor] = useState<number | null>(null);
  // "Add account" from the profile: a focused dialog that goes straight to making the account.
  const [addAccountFor, setAddAccountFor] = useState<string | null>(null);
  const [addAccountBusy, setAddAccountBusy] = useState(false);
  const [showRoleChangedModal, setShowRoleChangedModal] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState<"edit" | "add" | null>(null);
  const [showAddConfirm, setShowAddConfirm] = useState(false);
  const [showEditConfirm, setShowEditConfirm] = useState(false);

  const [newResident, setNewResident] = useState<AddForm>(emptyAdd());
  const [addPhotoFile, setAddPhotoFile] = useState<File | null>(null);
  const [addPhotoPreview, setAddPhotoPreview] = useState("");

  const [editingResident, setEditingResident] = useState<EditForm | null>(null);
  useEffect(() => {
    setMemPickerOpen(false);
    setMemPickerSearch("");
    setSectorOtherOpen(false);
  }, [showAddForm, editingResident === null]);
  const [editPhotoFile, setEditPhotoFile] = useState<File | null>(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState("");
  const [editPhotoChanged, setEditPhotoChanged] = useState(false);

  // Photo "Preview" popup -- shared by the Add and Edit ID Photo fields
  // (only one of those forms is ever open at a time), styled like the
  // system's other receipt/attachment viewers rather than opening the
  // image in a bare new tab.
  const [photoPreviewModal, setPhotoPreviewModal] = useState<{ url: string; label: string; name: string; size: number | null; editFor?: string } | null>(null);
  // "Edit photo" straight from the profile: pick a file, confirm, save (no need to open Edit Record).
  const profilePhotoInput = useRef<HTMLInputElement>(null);
  const photoTarget = useRef<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<{ file: File; preview: string; residentId: string } | null>(null);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<"success" | "error" | null>(null);

  const currentUserId = useMemo<number | null>(() => {
    const sessionUser = sessionStorage.getItem("user");
    if (sessionUser) {
      try { return JSON.parse(sessionUser)?.id ?? null; } catch { return null; }
    }
    const localUser = localStorage.getItem("user");
    if (localUser) {
      try { return JSON.parse(localUser)?.id ?? null; } catch { return null; }
    }
    return null;
  }, []);

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [initialAddData, setInitialAddData] = useState("");
  const [initialEditData, setInitialEditData] = useState("");

  // Whether the resident being edited already had a portal account when the
  // form opened. An existing account can be password-reset but never turned
  // off here (the server enforces the same rule); a missing one can be
  // granted by switching it on and setting a password.
  const editOriginalHasAccount = useMemo(
    () => !!residentsData.find((x) => x.id === editRecord)?.hasAccount,
    [residentsData, editRecord]
  );

  // Head Staff only: the role dropdown on the edit form. A change is applied
  // through the same password-protected Staff Accounts endpoints, then the
  // normal save runs. `roleApplied` remembers a change that already went
  // through so a retry after a validation error never repeats it.
  const [askRolePw, setAskRolePw] = useState(false);
  // Removing Staff access also needs the authenticator code, so know whether it is set up.
  const [myTwoFactorOn, setMyTwoFactorOn] = useState(true);
  useEffect(() => {
    if (!askRolePw) return;
    api.get("/me").then((r) => setMyTwoFactorOn(!!r.data?.two_factor_enabled)).catch(() => {});
  }, [askRolePw]);
  const roleApplied = useRef<{ id: string; role: string } | null>(null);
  const editOriginalRole = (() => {
    if (roleApplied.current && roleApplied.current.id === editRecord) return roleApplied.current.role;
    return residentsData.find((x) => x.id === editRecord)?.role ?? "Resident";
  })();
  const editIsSelf = !!editingResident && currentUserId === editingResident.real_id;
  const canEditRole = isHeadStaff && !!editingResident && !editIsSelf;
  const applyRoleChange = async (password: string, otp: string) => {
    if (!editingResident || !editRecord) return;
    if (editingResident.role === "Staff") {
      await api.post("/staff-accounts/promote", { user_id: editingResident.real_id, password });
    } else {
      await api.post(`/staff-accounts/${editingResident.real_id}/demote`, { password, otp });
    }
    roleApplied.current = { id: editRecord, role: editingResident.role };
    setAskRolePw(false);
    await performUpdateResident();
  };

  const hasAddChanges = useMemo(
    () => JSON.stringify(newResident) !== initialAddData || addPhotoFile !== null,
    [newResident, initialAddData, addPhotoFile]
  );

  const hasEditChanges = useMemo(
    () => JSON.stringify(editingResident) !== initialEditData || editPhotoChanged,
    [editingResident, initialEditData, editPhotoChanged]
  );

  // The member currently flagged as head of the selected household (if
  // any). Only one member can ever be head, so reassigning it is never a
  // silent side effect of checking a box on someone else's form -- while
  // this household already has a head, the checkbox stays disabled and
  // explains who to uncheck first. It goes back to editable the moment
  // that person steps down (or is removed from the household).
  
  //LAST WORKING IMPLEMENTATION
  // const addFormExistingHead = useMemo(() => {
  //   if (!newResident.householdId) return null;
  //   return (
  //     residentsData.find(
  //       (r) => r.household?.id === newResident.householdId && r.isHouseholdHead
  //     ) ?? null
  //   );
  // }, [residentsData, newResident.householdId]);



  const editFormExistingHead = useMemo(() => {
    if (!editingResident?.householdId) return null;
    return (
      residentsData.find(
        (r) =>
          r.household?.id === editingResident.householdId &&
          r.isHouseholdHead &&
          r.real_id !== editingResident.real_id
      ) ?? null
    );
  }, [residentsData, editingResident?.householdId, editingResident?.real_id]);

  // ─── Fetch memberships ────────────────────────────────────────────────────
  useEffect(() => {
    fetch("/api/memberships", { headers: { Accept: "application/json" } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: any) => {
        const list: Membership[] = Array.isArray(d) ? d : d.data ?? [];
        setAvailableMemberships(list);
      })
      .catch((e) => console.error("memberships load:", e));
  }, []);

  // ─── Fetch civil / current statuses (Adviser example: Senior Citizen ─────
  // eligibility, extended to a Staff-configurable Civil Status list so
  // "Solo Parent" and similar categories can be assigned to residents) ─────
  const [civilStatuses, setCivilStatuses] = useState<CivilStatusOption[]>([]);
  useEffect(() => {
    fetch("/civil-statuses", { headers: { Accept: "application/json" } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: CivilStatusOption[]) => setCivilStatuses(Array.isArray(d) ? d : []))
      .catch((e) => console.error("civil statuses load:", e));
  }, []);

  const [currentStatuses, setCurrentStatuses] = useState<CurrentStatusOption[]>([]);
  useEffect(() => {
    fetch("/current-statuses", { headers: { Accept: "application/json" } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: CurrentStatusOption[]) => setCurrentStatuses(Array.isArray(d) ? d : []))
      .catch((e) => console.error("current statuses load:", e));
  }, []);

  // ─── Fetch age brackets (Settings -> Profiling) so the "Filter by Age"
  // dropdown always matches whatever bands staff have actually configured,
  // instead of the old hardcoded Child/Youth/Adult/Senior Citizen bands
  // that getAgeGroupAttribute() on the backend no longer uses once a
  // custom bracket is set up. ──────────────────────────────────────────────
  const [ageBrackets, setAgeBrackets] = useState<AgeBracketOption[]>([]);
  useEffect(() => {
    fetch("/age-brackets", { headers: { Accept: "application/json" } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: AgeBracketOption[]) => setAgeBrackets(Array.isArray(d) ? d : []))
      .catch((e) => console.error("age brackets load:", e));
  }, []);

  // ─── Fetch households (for the "link to household" picker) ───────────────
  useEffect(() => {
    fetch("/households/options", { headers: { Accept: "application/json" } })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: HouseholdOption[]) => setHouseholdOptions(Array.isArray(d) ? d : []))
      .catch((e) => console.error("households load:", e));
  }, []);

  // Creates the household through the same /households endpoint the
  // Households page itself uses, so a household added here shows up there
  // automatically -- no separate "sync" step needed.
  const submitNewHousehold = async () => {
    if (!showAddHousehold) return;
    setAddHouseholdSaving(true);
    setAddHouseholdError("");
    try {
      const res = await fetch("/households", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-CSRF-TOKEN": csrfToken(),
        },
        body: JSON.stringify({
          address: newHouseholdAddress.trim() || null,
          contact_number: newHouseholdContact.trim() || null,
        }),
      });
      const body = await safeParseJson(res);
      if (!res.ok) {
        setAddHouseholdError(body?.message || t("resFailedCreateHousehold"));
        return;
      }
      const created: HouseholdOption = { id: body.id, code: body.code, address: body.address };
      setHouseholdOptions((prev) => [...prev, created].sort((a, b) => a.code.localeCompare(b.code)));

      const { isEdit } = showAddHousehold;
      if (isEdit) {
        setEditingResident((p) => (p ? { ...p, householdId: created.id, isHouseholdHead: false } : p));
      } else {
        setNewResident((p) => ({ ...p, householdId: created.id, isHouseholdHead: false }));
      }

      setShowAddHousehold(false);
      setNewHouseholdAddress("");
      setNewHouseholdContact("");
    } catch (e: any) {
      setAddHouseholdError(e?.message || t("resFailedCreateHousehold"));
    } finally {
      setAddHouseholdSaving(false);
    }
  };

  // One server row -> the shape the screen uses.
  const toResidentRow = (item: any): ResidentRow => ({
        id: item.user_code,
        real_id: item.user_id,
        lastName: item.last_name,
        firstName: item.first_name,
        middleName: item.middle_name ?? "",
        suffix: item.suffix ?? "",
        barangayPosition: (item.barangay_position ?? "") as BarangayPositionValue,
        contactNumber: displayContact(item.contact_number ?? ""),
        memberships: (item.memberships ?? []).map((m: any) => m.name).join(", "),
        role: item.role,
        hasAccount: !!item.has_account,
        password: "",
        passwordChangedByUser: !!item.password_changed_by_user,
        pendingActivation: !!item.pending_activation,
        photo: item.validation_id_url,
        deleted_at: item.deleted_at,
        birthDate: item.birth_date ?? "",
        placeOfBirth: item.place_of_birth ?? "",
        citizenship: item.citizenship ?? "",
        occupation: item.occupation ?? "",
        sectorOther: item.sector_other ?? "",
        educationLevel: item.education_level ?? "",
        address: item.address ?? "",
        age: item.age ?? null,
        ageGroup: item.age_group ?? null,
        civilStatusId: item.civil_status_id ?? null,
        civilStatus: item.civil_status ?? null,
        currentStatusIds: Array.isArray(item.current_status_ids) ? item.current_status_ids : [],
        currentStatuses: Array.isArray(item.current_statuses) ? item.current_statuses : [],
        gender: item.gender ?? null,
        isHouseholdHead: !!item.is_household_head,
        household: item.household
          ? { id: item.household.id, code: item.household.code, address: item.household.address ?? null }
          : null,
      });

  // ─── Fetch residents ──────────────────────────────────────────────────────
  // The full list is kept only as a lookup directory (open a profile, household
  // sizes, duplicate checks). What the table shows -- search, filters, sort,
  // paging and the tab counts -- comes from the server (fetchPage below).
  const fetchResidents = async () => {
    setLoading(true);
    try {
      const res = await fetch("/membership-residents", {
        headers: { Accept: "application/json" },
      });
      const data = await res.json();

      // The endpoint can fail (e.g. a pending migration) and still return
      // a 200 with a non-array JSON body, or a non-2xx status with an
      // error payload -- either way, data.map() below would throw and get
      // silently swallowed by the catch, which used to leave the table
      // looking like "no records" instead of surfacing what went wrong.
      if (!res.ok || !Array.isArray(data)) {
        throw new Error(
          (data && typeof data === "object" && "message" in data ? data.message : null) ||
            `HTTP ${res.status}`
        );
      }

      const formatted: ResidentRow[] = data.map(toResidentRow);

      setResidentsData(formatted);
      setReloadTick((n) => n + 1); // the table's page may have changed too
      window.dispatchEvent(new Event(OFFICIALS_CHANGED_EVENT));
    } catch (e) {
      console.error("residents load:", e);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("loadResidentsFailed"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchResidents();
  }, []);

  // ─── Fetch real attendance history for whichever resident's profile
  // panel is currently open (GET /users/{id}/attendances) ────────────────
  // Paint the member ID card whenever the "View QR" dialog opens.
  useEffect(() => {
    if (!showQrPanel) { setQrCardUrl(null); setQrCardSides(null); return; }
    const r = residentsData.find((x: any) => x.id === viewRecord);
    const canvas = qrCanvasRef.current;
    if (!r || !canvas) return;
    let cancelled = false;
    renderMemberIdCard(canvas, withSuffix(`${r.firstName} ${r.lastName}`, r.suffix), r.id, r.contactNumber || "", officials.captain?.name ?? "").then((out) => {
      if (!cancelled && out) setQrCardUrl(out.toDataURL("image/png", 1.0));
    });
    renderMemberIdCardSides(canvas, withSuffix(`${r.firstName} ${r.lastName}`, r.suffix), r.id, r.contactNumber || "", officials.captain?.name ?? "").then((out) => {
      if (!cancelled && out) {
        setQrCardSides({
          front: out.front.toDataURL("image/png", 1.0),
          back: out.back.toDataURL("image/png", 1.0),
        });
      }
    });
    return () => { cancelled = true; };
  }, [showQrPanel, viewRecord, residentsData, officials]);

  useEffect(() => {
    setShowQrPanel(false);
    setShowQrDownloadConfirm(false);
    setShowQrDownloadSuccess(false);
    setAttHistSearch("");
    if (!viewRecord) {
      setAttendanceHistory([]);
      return;
    }
    const r = residentsData.find((x) => x.id === viewRecord);
    if (!r) return;
    setAttendanceLoading(true);
    fetch(`/users/${r.real_id}/attendances`, { headers: { Accept: "application/json" } })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: AttendanceRecord[]) => setAttendanceHistory(Array.isArray(data) ? data.filter((r) => !r.isEventDeleted) : []))
      .catch((e) => {
        console.error("attendance history load:", e);
        setAttendanceHistory([]);
      })
      .finally(() => setAttendanceLoading(false));
  }, [viewRecord]);

  // ─── Small derived helpers for the redesigned list + profile panel ─────
  const initialsFor = (first: string, last: string) => {
    const s = `${(first?.[0] ?? "").toUpperCase()}${(last?.[0] ?? "").toUpperCase()}`;
    return s || "?";
  };

  // Real-time household size -- counted straight from the already-loaded
  // resident list (active residents sharing the same household id),
  // rather than a separate/derived count that could drift out of sync.
  const householdSizeFor = (householdId: number | undefined | null) => {
    if (!householdId) return 0;
    return residentsData.filter((x) => x.household?.id === householdId && x.deleted_at === null).length;
  };

  const membershipListFor = (r: ResidentRow) =>
    r.memberships ? r.memberships.split(", ").map((m) => m.trim()).filter(Boolean) : [];

  const isActiveMember = (r: ResidentRow) => membershipListFor(r).length > 0;

  // ─── Photo handlers ───────────────────────────────────────────────────────
  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>, isEdit = false) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setApiErrorTitle(t("validationErrorTitle"));
      setApiError(t("uploadImageOnly"));
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setApiErrorTitle(t("validationErrorTitle"));
      setApiError(t("photoTooLarge"));
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const preview = ev.target?.result as string;
      if (isEdit) {
        setEditPhotoFile(file);
        setEditPhotoPreview(preview);
        setEditPhotoChanged(true);
      } else {
        setAddPhotoFile(file);
        setAddPhotoPreview(preview);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const startProfilePhotoEdit = (residentId: string) => {
    photoTarget.current = residentId;
    profilePhotoInput.current?.click();
  };

  const onProfilePhotoPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const residentId = photoTarget.current;
    e.target.value = "";
    if (!file || !residentId) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setApiErrorTitle(t("validationErrorTitle"));
      setApiError(t("uploadImageOnly"));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setApiErrorTitle(t("validationErrorTitle"));
      setApiError(t("photoTooLarge"));
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => setPendingPhoto({ file, preview: ev.target?.result as string, residentId });
    reader.readAsDataURL(file);
  };

  const savePendingPhoto = async () => {
    if (!pendingPhoto || savingPhoto) return;
    const target = residentsData.find((x) => x.id === pendingPhoto.residentId);
    if (!target) { setPendingPhoto(null); return; }
    setSavingPhoto(true);
    try {
      const fd = new FormData();
      fd.append("validation_id", pendingPhoto.file);
      const res = await fetch(`/users/${target.real_id}/photo`, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
        body: fd,
      });
      if (!res.ok) throw new Error("photo failed");
      const body = await safeParseJson(res);
      await fetchResidents();
      notifyMyPhotoChanged();
      // Keep the open viewer on the new photo.
      setPhotoPreviewModal((m) => (m && m.editFor === pendingPhoto.residentId ? { ...m, url: body.validation_id_url || m.url, size: null } : m));
      setPendingPhoto(null);
      setPhotoStatus("success");
    } catch {
      setPendingPhoto(null);
      setPhotoStatus("error");
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleRemovePhoto = (isEdit = false) => {
    if (isEdit) {
      setEditPhotoFile(null);
      setEditPhotoPreview("");
      setEditPhotoChanged(true);
    } else {
      setAddPhotoFile(null);
      setAddPhotoPreview("");
    }
  };

  // ─── Membership toggle ────────────────────────────────────────────────────
  // Selecting/deselecting a membership chip immediately updates hasMemberships
  // too, so the two stay in sync without a separate checkbox step.
  const toggleMembership = (id: number, isEdit = false) => {
    if (isEdit) {
      setEditingResident((p) => {
        if (!p) return p;
        const sel = p.selectedMemberships.includes(id)
          ? p.selectedMemberships.filter((x) => x !== id)
          : [...p.selectedMemberships, id];
        return { ...p, selectedMemberships: sel, hasMemberships: sel.length > 0 };
      });
    } else {
      setNewResident((p) => {
        const sel = p.selectedMemberships.includes(id)
          ? p.selectedMemberships.filter((x) => x !== id)
          : [...p.selectedMemberships, id];
        return { ...p, selectedMemberships: sel, hasMemberships: sel.length > 0 };
      });
    }
  };

  // ─── Validation ───────────────────────────────────────────────────────────
  const validateAdd = (): boolean => {
    const err: Record<string, string> = {};
    if (!newResident.firstName.trim()) err.firstName = t("firstNameRequired");
    if (!newResident.lastName.trim()) err.lastName = t("lastNameRequired");
    if (!newResident.role.trim()) err.role = t("roleRequired");
    const raw = newResident.contactNumber.replace(/\D/g, "");
    if (!raw) err.contactNumber = t("contactNumberRequired");
    else if (!raw.startsWith("09")) err.contactNumber = t("contactNumberMustStart09");
    else if (raw.length !== 11) err.contactNumber = t("mustBe11Digits");
    if (!newResident.civilStatusId) err.civilStatusId = t("civilStatusRequired");
    if (!newResident.gender) err.gender = t("genderRequired");
    setFormErrors(err);
    if (Object.keys(err).length > 0) setApiError(Object.values(err)[0]);
    return Object.keys(err).length === 0;
  };

  const validateEdit = (): boolean => {
    if (!editingResident) return false;
    const err: Record<string, string> = {};
    if (!editingResident.firstName.trim()) err.firstName = t("firstNameRequired");
    if (!editingResident.lastName.trim()) err.lastName = t("lastNameRequired");
    if (!editingResident.role.trim()) err.role = t("roleRequired");
    const raw = editingResident.contactNumber.replace(/\D/g, "");
    if (!raw) err.contactNumber = t("contactNumberRequired");
    else if (!raw.startsWith("09")) err.contactNumber = t("contactNumberMustStart09");
    else if (raw.length !== 11) err.contactNumber = t("mustBe11Digits");
    setFormErrors(err);
    if (Object.keys(err).length > 0) setApiError(Object.values(err)[0]);
    return Object.keys(err).length === 0;
  };

  // ─── ADD: POST /users ─────────────────────────────────────────────────────
  // Runs the local validation + duplicate-name check synchronously, and
  // only opens the confirm step once those pass -- the actual POST moved
  // to performAddResident, which fires after the user confirms.
  const handleAddResident = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateAdd()) return;
    setApiError(null);

    // ── Duplicate full-name check (excludes trashed records) ──────────────
    const incomingFull = normalizeName(
      `${newResident.firstName} ${newResident.middleName} ${newResident.lastName} ${newResident.suffix}`
    );
    const isDuplicate = residentsData.some((r) => {
      if (r.deleted_at !== null) return false; // ignore trashed
      const existingFull = normalizeName(`${r.firstName} ${r.middleName} ${r.lastName} ${r.suffix}`);
      return existingFull === incomingFull;
    });

    if (isDuplicate) {
      setFormErrors((prev) => ({
        ...prev,
        lastName: t("duplicateFullNameError"),
      }));
      return;
    }
    // ──────────────────────────────────────────────────────────────────────

    setShowAddConfirm(true);
  };

  const performAddResident = async () => {
    setShowAddConfirm(false);
    const fd = new FormData();
    fd.append("first_name", newResident.firstName);
    fd.append("middle_name", newResident.middleName);
    fd.append("suffix", newResident.suffix);
    if (newResident.barangayPosition) {
      fd.append("barangay_position", newResident.barangayPosition);
    }
    fd.append("last_name", newResident.lastName);
    fd.append("contact_number", newResident.contactNumber.replace(/\D/g, ""));
    fd.append("role", "Resident");
    // Portal login is opt-in. Staff never type a password: the server makes a
    // one-time activation code and returns it once, to be printed on a slip.
    fd.append("has_account", newResident.hasAccount ? "1" : "0");
    if (addPhotoFile) fd.append("validation_id", addPhotoFile);
    if (newResident.hasMemberships && newResident.selectedMemberships.length > 0)
      newResident.selectedMemberships.forEach((id) => fd.append("membership_ids[]", String(id)));

    // Adviser recommendation: age profiling + household SMS notify
    if (newResident.birthDate) fd.append("birth_date", newResident.birthDate);
    if (newResident.placeOfBirth.trim()) fd.append("place_of_birth", newResident.placeOfBirth.trim());
    if (newResident.citizenship.trim()) fd.append("citizenship", newResident.citizenship.trim());
    if (newResident.occupation.trim()) fd.append("occupation", newResident.occupation.trim());
    if (newResident.sectorOther.trim()) fd.append("sector_other", newResident.sectorOther.trim());
    if (newResident.educationLevel) fd.append("education_level", newResident.educationLevel);
    if (newResident.address) fd.append("address", newResident.address);
    if (newResident.civilStatusId) fd.append("civil_status_id", String(newResident.civilStatusId));
    newResident.currentStatusIds.forEach((id) => fd.append("current_status_ids[]", String(id)));
    // if (newResident.gender) fd.append("gender", newResident.gender);
    // if (newResident.householdId) fd.append("household_id", String(newResident.householdId));
    // fd.append("is_household_head", newResident.isHouseholdHead ? "1" : "0");

    if (newResident.gender) fd.append("gender", newResident.gender);

    try {
      const res = await fetch("/users", {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
        body: fd,
      });

      if (!res.ok) {
        const body = await safeParseJson(res);
        if (body.errors) {
          const mapped: Record<string, string> = {};
          Object.entries(body.errors).forEach(([k, v]) => {
            mapped[k] = (v as string[])[0];
          });
          setFormErrors(mapped);
          // Pop up every validation message (not just the first per field)
          // -- membership eligibility can return several at once, e.g.
          // "requires age group: Senior Citizen" AND "requires gender: Female".
          setApiErrorTitle(t("validationErrorTitle"));
          setApiError(Object.values(body.errors).flat().join(" "));
        } else {
          setApiErrorTitle(t("errorTitle"));
          setApiError(body.message ?? t("saveRecordFailed"));
        }
        return;
      }

    const addBody = await safeParseJson(res);
    setShowAddForm(false);
    setFormErrors({});
    setApiError(null);
    setNewResident(emptyAdd());
    setAddPhotoFile(null);
    setAddPhotoPreview("");

    if (addBody?.activation_slip) setActivationSlip(addBody.activation_slip);
    else setShowAddSuccess(true);

    fetchResidents();
    } catch (e) {
      console.error("Add error:", e);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("networkErrorTryAgain"));
    }
  };

  // ─── Load edit form ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!editRecord) {
      setEditingResident(null);
      setInitialEditData("");
      setEditPhotoFile(null);
      setEditPhotoPreview("");
      setEditPhotoChanged(false);
      return;
    }
    const r = residentsData.find((x) => x.id === editRecord);
    if (!r) return;

    const memNames = r.memberships ? r.memberships.split(", ").filter(Boolean) : [];
    const memIds = availableMemberships.filter((m) => memNames.includes(m.name)).map((m) => m.id);

    const state: EditForm = {
      real_id: r.real_id,
      firstName: r.firstName,
      middleName: r.middleName,
      suffix: r.suffix ?? "",
      barangayPosition: r.barangayPosition ?? "",
      lastName: r.lastName,
      contactNumber: r.contactNumber,
      role: r.role,
      hasAccount: r.hasAccount,
      password: r.password,
      passwordChangedByUser: r.passwordChangedByUser,
      pendingActivation: r.pendingActivation,
      hasMemberships: memIds.length > 0,
      selectedMemberships: memIds,
      deleted_at: r.deleted_at,
      birthDate: r.birthDate ?? "",
      placeOfBirth: r.placeOfBirth ?? "",
      citizenship: r.citizenship ?? "",
      occupation: r.occupation ?? "",
      sectorOther: r.sectorOther ?? "",
      educationLevel: r.educationLevel ?? "",
      address: r.address ?? "",
      civilStatusId: r.civilStatusId ?? null,
      currentStatusIds: r.currentStatusIds ?? [],
      gender: r.gender ?? "",
      isHouseholdHead: r.isHouseholdHead ?? false,
      householdId: r.household?.id ?? null,
    };

    setEditingResident(state);
    setInitialEditData(JSON.stringify(state));
    setEditPhotoFile(null);
    setEditPhotoPreview(r.photo);
    setEditPhotoChanged(false);
  }, [editRecord, residentsData, availableMemberships]);

  // ─── UPDATE: POST /users/{id} with _method=PUT ───────────────────────────
  const handleUpdateResident = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRecord || !editingResident || !validateEdit()) return;
    setApiError(null);

    // ── Duplicate full-name check (excludes self and trashed records) ──────
    const incomingFull = normalizeName(
      `${editingResident.firstName} ${editingResident.middleName} ${editingResident.lastName} ${editingResident.suffix}`
    );
    const isDuplicate = residentsData.some((r) => {
      if (r.deleted_at !== null) return false;           // ignore trashed
      if (r.real_id === editingResident.real_id) return false; // ignore self
      const existingFull = normalizeName(`${r.firstName} ${r.middleName} ${r.lastName} ${r.suffix}`);
      return existingFull === incomingFull;
    });

    if (isDuplicate) {
      setFormErrors((prev) => ({
        ...prev,
        lastName: t("duplicateFullNameError"),
      }));
      return;
    }
    // ──────────────────────────────────────────────────────────────────────

    setShowEditConfirm(true);
  };

  const performUpdateResident = async () => {
    setShowEditConfirm(false);
    if (!editRecord || !editingResident) return;
    const appliedNow = roleApplied.current?.id === editRecord ? roleApplied.current.role : null;
    if (canEditRole && editingResident.role !== (appliedNow ?? editOriginalRole)) { setAskRolePw(true); return; }

    const fd = new FormData();
    fd.append("_method", "PUT");
    fd.append("first_name", editingResident.firstName);
    fd.append("middle_name", editingResident.middleName);
    fd.append("suffix", editingResident.suffix);
    // Always sent on edit (empty = no post), so removing someone from the post works too.
    fd.append("barangay_position", editingResident.barangayPosition);
    fd.append("last_name", editingResident.lastName);
    fd.append("contact_number", editingResident.contactNumber.replace(/\D/g, ""));
    fd.append("role", editingResident.role);

    // has_account can only ever go false -> true here (an existing account
    // is locked on in the UI, and the server rejects removal). Turning it
    // on makes the server issue an activation slip; no password is typed.
    fd.append("has_account", editingResident.hasAccount ? "1" : "0");

    if (editPhotoFile) fd.append("validation_id", editPhotoFile);

    // Adviser recommendation: age profiling + household SMS notify
    fd.append("birth_date", editingResident.birthDate || "");
    fd.append("place_of_birth", editingResident.placeOfBirth.trim());
    fd.append("citizenship", editingResident.citizenship.trim());
    fd.append("occupation", editingResident.occupation.trim());
    fd.append("sector_other", editingResident.sectorOther.trim());
    fd.append("education_level", editingResident.educationLevel || "");
    fd.append("address", editingResident.address || "");
    fd.append("civil_status_id", editingResident.civilStatusId ? String(editingResident.civilStatusId) : "");
    if (editingResident.currentStatusIds.length > 0) {
      editingResident.currentStatusIds.forEach((id) => fd.append("current_status_ids[]", String(id)));
    } else {
      fd.append("current_status_ids", "");
    }
    fd.append("gender", editingResident.gender || "");
    fd.append("household_id", editingResident.householdId ? String(editingResident.householdId) : "");
    fd.append("is_household_head", editingResident.isHouseholdHead ? "1" : "0");

    if (editingResident.hasMemberships && editingResident.selectedMemberships.length > 0) {
      editingResident.selectedMemberships.forEach((id) => fd.append("membership_ids[]", String(id)));
    } else {
      fd.append("membership_ids", "");
    }

    try {
      const res = await fetch(`/users/${editingResident.real_id}`, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
        body: fd,
      });

      if (!res.ok) {
        const body = await safeParseJson(res);
        if (body.errors) {
          const mapped: Record<string, string> = {};
          Object.entries(body.errors).forEach(([k, v]) => {
            mapped[k] = (v as string[])[0];
          });
          setFormErrors(mapped);
          setApiErrorTitle(t("validationErrorTitle"));
          setApiError(Object.values(body.errors).flat().join(" "));
        } else {
          setApiErrorTitle(t("errorTitle"));
          setApiError(body.message ?? t("updateRecordFailed"));
        }
        return;
      }

        if (currentUserId === editingResident.real_id && editingResident.role === "Resident") {
        localStorage.removeItem("user");
        localStorage.removeItem("isAuthenticated");
        sessionStorage.removeItem("user");
        sessionStorage.removeItem("isAuthenticated");

        setEditRecord(null);
        setEditFromProfile(null);
        setShowRoleChangedModal(true);

        return;
        }

      const editBody = await safeParseJson(res);
      closeEditForm();
      setFormErrors({});
      setApiError(null);
      if (editBody?.activation_slip) setActivationSlip(editBody.activation_slip);
      else setShowUpdateSuccess(true);
      fetchResidents();
      if (editPhotoFile) notifyMyPhotoChanged();
    } catch (e) {
      console.error("Update error:", e);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("networkErrorTryAgain"));
    }
  };

  // ─── Quick add: a status or a membership straight from the profile (no Edit form) ──
  const [quickAdd, setQuickAdd] = useState<{ kind: "status" | "membership"; id: string } | null>(null);
  const [quickAddIds, setQuickAddIds] = useState<number[]>([]);
  const [quickAddBusy, setQuickAddBusy] = useState(false);

  const openQuickAdd = (kind: "status" | "membership", id: string) => {
    setQuickAddIds([]);
    setQuickAdd({ kind, id });
  };

  const toggleQuickAdd = (id: number) => {
    setQuickAddIds((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (quickAdd?.kind === "status") {
        // Only one employment status applies at a time.
        const cat = (x: number) => csCategoryOf(currentStatuses.find((c) => c.id === x)?.category);
        if (cat(id) === "employment") return [...cur.filter((x) => cat(x) !== "employment"), id];
      }
      return [...cur, id];
    });
  };

  const performQuickAdd = async () => {
    if (!quickAdd || quickAddBusy || quickAddIds.length === 0) return;
    const rec = residentsData.find((x) => x.id === quickAdd.id);
    if (!rec) return;
    const catOf = (x: number) => csCategoryOf(currentStatuses.find((c) => c.id === x)?.category);

    let statusIds = [...(rec.currentStatusIds ?? [])];
    let memIds = availableMemberships.filter((m) => membershipListFor(rec).includes(m.name)).map((m) => m.id);
    if (quickAdd.kind === "status") {
      const addsEmployment = quickAddIds.some((x) => catOf(x) === "employment");
      statusIds = statusIds.filter((x) => !(addsEmployment && catOf(x) === "employment"));
      statusIds = [...statusIds, ...quickAddIds];
    } else {
      memIds = [...memIds, ...quickAddIds.filter((x) => !memIds.includes(x))];
    }

    const fd = new FormData();
    fd.append("_method", "PUT");
    fd.append("first_name", rec.firstName);
    fd.append("middle_name", rec.middleName);
    fd.append("suffix", rec.suffix ?? "");
    fd.append("barangay_position", rec.barangayPosition ?? "");
    fd.append("last_name", rec.lastName);
    fd.append("contact_number", rec.contactNumber.replace(/\D/g, ""));
    fd.append("role", rec.role);
    fd.append("has_account", rec.hasAccount ? "1" : "0");
    fd.append("birth_date", rec.birthDate || "");
    fd.append("address", rec.address || "");
    fd.append("civil_status_id", rec.civilStatusId ? String(rec.civilStatusId) : "");
    if (statusIds.length > 0) statusIds.forEach((x) => fd.append("current_status_ids[]", String(x)));
    else fd.append("current_status_ids", "");
    fd.append("gender", rec.gender || "");
    fd.append("household_id", rec.household?.id ? String(rec.household.id) : "");
    fd.append("is_household_head", rec.isHouseholdHead ? "1" : "0");
    if (memIds.length > 0) memIds.forEach((x) => fd.append("membership_ids[]", String(x)));
    else fd.append("membership_ids", "");

    setQuickAddBusy(true);
    try {
      const res = await fetch(`/users/${rec.real_id}`, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
        body: fd,
      });
      if (!res.ok) {
        const body = await safeParseJson(res);
        setQuickAdd(null);
        if (body.errors) {
          setApiErrorTitle(t("validationErrorTitle"));
          setApiError(Object.values(body.errors).flat().join(" "));
        } else {
          setApiErrorTitle(t("errorTitle"));
          setApiError(body.message ?? t("updateRecordFailed"));
        }
        return;
      }
      setQuickAdd(null);
      setShowUpdateSuccess(true);
      fetchResidents();
    } catch (e) {
      console.error("Quick add error:", e);
      setQuickAdd(null);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("networkErrorTryAgain"));
    } finally {
      setQuickAddBusy(false);
    }
  };

  // The three-dots menu on the profile: every action for one resident in one place.
  const residentMenuItems = (r: ResidentRow): ActionMenuItem[] => {
    const icon = "h-[18px] w-[18px]";
    const items: ActionMenuItem[] = [
      { key: "status", label: t("addStatusLabel"), icon: <ListChecks className={icon} />, onClick: () => openQuickAdd("status", r.id) },
      { key: "membership", label: t("addMembership"), icon: <Users className={icon} />, onClick: () => openQuickAdd("membership", r.id) },
      { key: "edit", label: t("editRecordTitle"), icon: <Pencil className={icon} />, onClick: () => { setEditFromProfile(r.id); setEditRecord(r.id); } },
    ];
    if (r.role === "Resident") {
      items.push(
        r.hasAccount
          ? { key: "account", label: t("actPrintNewBtn"), icon: <KeyRound className={icon} />, onClick: () => setSlipConfirmFor(r.real_id) }
          : { key: "account", label: t("resAddAccount"), icon: <UserPlus className={icon} />, onClick: () => setAddAccountFor(r.id) }
      );
    }
    items.push({ key: "archive", label: t("archiveActivityOption"), icon: <Archive className={icon} />, danger: true, onClick: () => setDeleteRecord(r.id) });
    return items;
  };

  // ─── ADD ACCOUNT (one step): POST /users/{id}/portal-account ──────────────
  const performAddAccount = async () => {
    const rec = residentsData.find((x) => x.id === addAccountFor);
    if (!rec || addAccountBusy) return;
    setAddAccountBusy(true);
    try {
      const res = await fetch(`/users/${rec.real_id}/portal-account`, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
      });
      const body = await safeParseJson(res);
      if (!res.ok || !body.activation_slip) {
        setAddAccountFor(null);
        setApiErrorTitle(t("errorTitle"));
        setApiError(body.message ?? t("saveRecordFailed"));
        return;
      }
      setAddAccountFor(null);
      setActivationSlip(body.activation_slip);
      fetchResidents();
    } catch (e) {
      console.error("Add account error:", e);
      setAddAccountFor(null);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("networkErrorTryAgain"));
    } finally {
      setAddAccountBusy(false);
    }
  };

  // ─── PRINT A NEW ACTIVATION SLIP: POST /users/{id}/activation-slip ────────
  const performPrintNewSlip = async () => {
    const id = slipConfirmFor;
    setSlipConfirmFor(null);
    if (id == null) return;
    try {
      const res = await fetch(`/users/${id}/activation-slip`, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRF-TOKEN": csrfToken() },
      });
      const body = await safeParseJson(res);
      if (!res.ok || !body.activation_slip) {
        setApiErrorTitle(t("errorTitle"));
        setApiError(body.message ?? t("actPrintFailed"));
        return;
      }
      setActivationSlip(body.activation_slip);
      fetchResidents();
    } catch (e) {
      console.error("Slip error:", e);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("networkErrorTryAgain"));
    }
  };

  // ─── DELETE ───────────────────────────────────────────────────────────────
const handleDeleteResident = async (reason: string) => {
  if (!deleteRecord || archivingResident) return;
  setArchivingResident(true);
  const rec = residentsData.find((r) => r.id === deleteRecord);
  if (!rec) return;
  try {
    const res = await fetch(`/users/${rec.real_id}`, {
      method: "DELETE",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-TOKEN": csrfToken() },
      body: JSON.stringify({ reason }),
    });

    if (!res.ok) {
      const body = await safeParseJson(res);
      console.error("Delete error:", body.message || res.statusText);
      // Say why it was refused (e.g. the Head Staff can't be archived) instead of closing silently.
      setDeleteRecord(null);
      setApiErrorTitle(t("errorTitle"));
      setApiError(body?.message || t("loadResidentsFailed"));
      return;
    }

    if (currentUserId === rec.real_id) {
      localStorage.removeItem("user");
      localStorage.removeItem("isAuthenticated");
      sessionStorage.removeItem("user");
      sessionStorage.removeItem("isAuthenticated");
      // ✅ REMOVED BROWSER ALERT — USE ONLY YOUR MODAL
      setDeleteRecord(null);
      setShowDeleteSuccess(true); // your own success modal
      setTimeout(() => {
        window.location.href = "/login";
      }, 1500); // give user time to read message before redirect
    } else {
      setDeleteRecord(null);
      setShowDeleteSuccess(true);
      fetchResidents();
    }
  } catch (e) {
    console.error("Delete error:", e);
  } finally {
    setArchivingResident(false);
  }
};

  // Restoring an archived resident is handled on the Archive page, which
  // already covers every soft-deletable record type -- this page only
  // ever shows active residents, so it doesn't need its own restore flow.

  // ─── Cancel helpers ───────────────────────────────────────────────────────
  const handleOpenAddForm = () => {
    const empty = emptyAdd();
    setNewResident(empty);
    setInitialAddData(JSON.stringify(empty));
    setAddPhotoFile(null);
    setAddPhotoPreview("");
    setFormErrors({});
    setApiError(null);
    setShowAddForm(true);
  };

  const handleCancelAdd = () => {
    if (hasAddChanges) setShowCancelConfirm("add");
    else {
      setShowAddForm(false);
      setFormErrors({});
      setApiError(null);
    }
  };

  const handleCancelEdit = () => {
    if (hasEditChanges) setShowCancelConfirm("edit");
    else {
      closeEditForm();
      setFormErrors({});
      setApiError(null);
    }
  };

  // ─── Filter + Pagination ──────────────────────────────────────────────────
  // One predicate for the table AND the export, so "what you see is what you
  // export" can't drift. `extras` = the FilterBar dropdowns; scope = Members tab.
  const extraFilterCount = [ageFilter, genderFilter, civilFilter, currentFilter, membershipNameFilter].filter((v) => v !== "all").length;
  // The filters, as the server expects them (shared by the table and the export).
  const filterParams = (scope: string) => ({
    scope: scope === "all" ? undefined : scope,
    search: residentSearch.trim() || undefined,
    age: ageFilter === "all" ? undefined : ageFilter,
    gender: genderFilter === "all" ? undefined : genderFilter,
    civil: civilFilter === "all" ? undefined : civilFilter,
    current: currentFilter === "all" ? undefined : currentFilter,
    membership: membershipNameFilter === "all" ? undefined : membershipNameFilter,
  });

  const fetchPage = async () => {
    // Only the newest request may update the screen (typing fast fires several).
    const seq = ++pageSeq.current;
    setPageLoading(true);
    try {
      const qs = new URLSearchParams({ paged: "1", sort: sortKey, page: String(currentPage), per_page: String(itemsPerPage) });
      Object.entries(filterParams(membershipFilter)).forEach(([k, v]) => { if (v) qs.set(k, String(v)); });
      const res = await fetch(`/membership-residents?${qs}`, { headers: { Accept: "application/json" } });
      const body = await res.json();
      if (seq !== pageSeq.current) return;
      if (!res.ok || !Array.isArray(body?.data)) throw new Error(body?.message || `HTTP ${res.status}`);
      // A page past the end (e.g. after the last row of a page was archived): go back.
      if (body.meta.last_page < currentPage) {
        setCurrentPage(Math.max(1, body.meta.last_page));
        return;
      }
      const fetched: ResidentRow[] = body.data.map(toResidentRow);
      setPageRows(fetched);
      setPhoneRows((prev) => (currentPage === 1 ? fetched : [...prev, ...fetched.filter((r) => !prev.some((p) => p.id === r.id))]));
      setPageMeta({ total: body.meta.total, last_page: body.meta.last_page });
      setTabTotals(body.totals ?? { all: 0, members: 0, not_members: 0 });
    } catch (e) {
      if (seq !== pageSeq.current) return;
      console.error("residents page load:", e);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("loadResidentsFailed"));
    } finally {
      if (seq === pageSeq.current) setPageLoading(false);
    }
  };

  // Any filter change starts again from page 1.
  useEffect(() => {
    setCurrentPage(1);
  }, [residentSearch, membershipFilter, ageFilter, genderFilter, civilFilter, currentFilter, membershipNameFilter, sortKey]);

  // A reload (after a save) starts the phone list again from the top.
  useEffect(() => { setCurrentPage(1); }, [reloadTick, itemsPerPage]);

  useEffect(() => {
    const timer = setTimeout(fetchPage, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [residentSearch, membershipFilter, ageFilter, genderFilter, civilFilter, currentFilter, membershipNameFilter, sortKey, currentPage, reloadTick, itemsPerPage]);

  // ─── Export (Excel / PDF) ─────────────────────────────────────────────────
  // Clicking Excel / PDF opens an options dialog: which residents to include
  // (defaults to what the table is showing) and which columns to print. The
  // exported documents are always in English, like the other official reports.
  type ExportScope = "all" | "members" | "not-members";
  const [exportDialog, setExportDialog] = useState<"excel" | "pdf" | null>(null);
  const [exportCols, setExportCols] = useState<ResidentExportColumnKey[]>(RESIDENT_EXPORT_COLUMNS.map((c) => c.key));
  const [exportScope, setExportScope] = useState<ExportScope>("all");
  const [exportApplySearch, setExportApplySearch] = useState(true);
  const [exportMessage, setExportMessage] = useState(true);
  const [confirmExport, setConfirmExport] = useState(false);
  const [exporting, setExporting] = useState<"excel" | "pdf" | null>(null);
  const [exportSuccess, setExportSuccess] = useState<"excel" | "pdf" | null>(null);

  const EXPORT_COLUMN_LABEL_KEYS: Record<ResidentExportColumnKey, string> = {
    no: "resColNumber",
    id: "idNumberColumn",
    name: "residentOption",
    gender: "genderLabel",
    age: "ageColumn",
    contact: "rptColContact",
    address: "addressLabel",
    household: "householdLabel",
    membership: "reportTypeMembership",
  };

  const openExportDialog = (format: "excel" | "pdf") => {
    setExportScope(membershipFilter);
    setExportApplySearch(true);
    setExportMessage(true);
    setExportDialog(format);
  };

  // The export list comes from the server too, with the same filters as the table
  // (or without them when "apply search & filters" is off) -- one source of truth.
  const [exportResidentList, setExportResidentList] = useState<ResidentRow[]>([]);
  useEffect(() => {
    if (!exportDialog) return;
    let cancelled = false;
    const qs = new URLSearchParams({ filtered: "1", sort: "name-az" });
    const params = exportApplySearch ? filterParams(exportScope) : { scope: exportScope === "all" ? undefined : exportScope };
    Object.entries(params).forEach(([k, v]) => { if (v) qs.set(k, String(v)); });
    fetch(`/membership-residents?${qs}`, { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { if (!cancelled && Array.isArray(d)) setExportResidentList(d.map(toResidentRow)); })
      .catch((e) => console.error("residents export list:", e));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportDialog, exportScope, exportApplySearch, residentSearch, ageFilter, genderFilter, civilFilter, currentFilter, membershipNameFilter]);

  // Plain-English description of the on-screen filters, printed on the report.
  const onScreenFilterParts = (): string[] => {
    const parts: string[] = [];
    if (residentSearch.trim()) parts.push(`Search: "${residentSearch.trim()}"`);
    if (ageFilter !== "all") parts.push(`Age group: ${ageFilter}`);
    if (genderFilter !== "all") parts.push(`Gender: ${genderFilter}`);
    if (civilFilter !== "all") parts.push(`Civil status: ${civilStatuses.find((c) => String(c.id) === civilFilter)?.label ?? civilFilter}`);
    if (currentFilter !== "all") parts.push(`Current status: ${currentStatuses.find((c) => String(c.id) === currentFilter)?.label ?? currentFilter}`);
    if (membershipNameFilter !== "all") parts.push(`Membership: ${membershipNameFilter}`);
    return parts;
  };

  const toggleExportCol = (key: ResidentExportColumnKey) =>
    setExportCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));

  const handleExport = async () => {
    const format = exportDialog;
    if (!format || exporting || exportCols.length < MIN_EXPORT_COLUMNS) return;
    setExporting(format);
    try {
      // Columns in the fixed print order, not the order they were ticked.
      const columns = RESIDENT_EXPORT_COLUMNS.filter((c) => exportCols.includes(c.key));
      const rows = [...exportResidentList]
        .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
        .map((r, i) => {
          const middle = r.middleName ? ` ${r.middleName.trim().charAt(0).toUpperCase()}.` : "";
          const size = householdSizeFor(r.household?.id);
          const memberships = membershipListFor(r);
          const values: Record<ResidentExportColumnKey, string> = {
            no: String(i + 1),
            id: r.id,
            name: `${r.lastName}, ${r.firstName}${middle}${r.suffix ? ` ${r.suffix}` : ""}`,
            gender: r.gender ?? "",
            age: r.age !== null && r.age !== undefined ? String(r.age) : "",
            contact: r.contactNumber,
            address: r.household?.address || r.address || "",
            household: r.household ? `${r.household.code}${size > 0 ? ` (${size} pax)` : ""}` : "",
            membership: memberships.length ? memberships.join(", ") : "Not a member",
          };
          return columns.map((c) => values[c.key]);
        });

      const scopeLabel = exportScope === "members" ? "Members only" : exportScope === "not-members" ? "Not yet members" : "All records";
      const labelParts = [`${scopeLabel} · ${rows.length} resident${rows.length === 1 ? "" : "s"}`];
      if (exportApplySearch) labelParts.push(...onScreenFilterParts());
      const filterLabel = labelParts.join(" · ");

      // Opening message (English, like the rest of the exported document) -- optional.
      let message: string[] | undefined;
      if (exportMessage) {
        const today = new Date().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
        const total = exportResidentList.length;
        const memberCount = exportResidentList.filter((x) => isActiveMember(x)).length;
        const scopePhrase =
          exportScope === "members"
            ? "residents who are members of at least one barangay membership"
            : exportScope === "not-members"
            ? "residents who are not yet members of any barangay membership"
            : "all active residents registered in the barangay";
        const fields = columns.filter((c) => c.key !== "no").map((c) => c.label.toLowerCase());
        const fieldList = fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}` : fields[0] ?? "";
        const appliedParts = exportApplySearch ? onScreenFilterParts() : [];
        const searchNote = appliedParts.length ? `, narrowed by ${appliedParts.join("; ")}` : "";
        message = [
          `This Residents Master List is prepared by the Barangay Piao office through the Piao Connect system to present the residents registered in the barangay as of ${today}.`,
          `It covers ${total} resident${total === 1 ? "" : "s"} (${scopePhrase}${searchNote}), listed alphabetically by last name${fieldList ? ` with their ${fieldList}` : ""}.${
            exportScope === "all" && total > 0
              ? ` Of these, ${memberCount} ${memberCount === 1 ? "is a member" : "are members"} of at least one barangay membership and ${total - memberCount} ${total - memberCount === 1 ? "is" : "are"} not yet.`
              : ""
          }`,
          `All information is taken directly from the records encoded in Piao Connect as of ${today} and is respectfully submitted for the information and guidance of the Barangay Council.`,
        ];
      }

      if (format === "excel") {
        await exportResidentsXlsx({ rows, columns, filterLabel, message });
      } else {
        const res = await fetch("/membership-residents/export/pdf", {
          method: "POST",
          headers: { Accept: "application/pdf", "Content-Type": "application/json", "X-CSRF-TOKEN": csrfToken() },
          body: JSON.stringify({ rows, columns: columns.map((c) => c.key), filter: filterLabel, message }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = new Blob([await res.arrayBuffer()], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "residents-master-list.pdf";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setExportDialog(null);
      setExportSuccess(format);
    } catch (e) {
      console.error("residents export:", e);
      setExportDialog(null);
      setApiErrorTitle(t("errorTitle"));
      setApiError(t("resExportFailed"));
    } finally {
      setExporting(null);
    }
  };

  const totalPages = Math.max(1, pageMeta.last_page);
  const paginatedResidents = pageRows;

  // ─── Sub-components ───────────────────────────────────────────────────────
  // Current Status: staff-managed options, shown as chips grouped by
  // category. A resident can hold several (Solo Parent + PWD), except inside
  // "employment" where only one applies. The chosen ids still go to the
  // server as current_status_ids[], and membership eligibility checks them.
  
  const isMembershipEligibleForForm = (
    m: Membership,
    form: { currentStatusIds: number[]; birthDate: string; civilStatusId: number | null; gender: string }
  ): boolean => {
    // Inside a field the resident needs to fit any one choice; every field with choices must match.
    const needStatuses = (m.eligible_current_statuses ?? []).map((s) => Number(s.id));
    if (needStatuses.length > 0 && !needStatuses.some((id) => form.currentStatusIds.includes(id))) {
      return false;
    }
    const needCivil = (m.eligible_civil_statuses ?? []).map((s) => Number(s.id));
    if (needCivil.length > 0 && (form.civilStatusId === null || !needCivil.includes(Number(form.civilStatusId)))) {
      return false;
    }
    if (m.eligible_gender && form.gender !== m.eligible_gender) {
      return false;
    }
    if (m.eligible_age_brackets && m.eligible_age_brackets.length > 0) {
      if (!form.birthDate) return false;
      const dob = new Date(form.birthDate);
      if (Number.isNaN(dob.getTime())) return false;
      const now = new Date();
      let age = now.getFullYear() - dob.getFullYear();
      const monthDiff = now.getMonth() - dob.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) {
        age--;
      }
      const matchesAge = m.eligible_age_brackets.some(
        (b) => age >= b.min_age && (b.max_age === null || age <= b.max_age)
      );
      if (!matchesAge) return false;
    }
    return true;
  };

  const CurrentStatusCheckboxes = ({ isEdit }: { isEdit: boolean }) => {
    const form = isEdit ? editingResident : newResident;
    const selected: number[] = form?.currentStatusIds ?? [];
    const memberIds: number[] = form?.selectedMemberships ?? [];

    const incompatibleByLabel: Record<string, string[]> = {
      employed: ["self-employed", "unemployed", "retired", "out-of-school youth", "ofw"],
      "self-employed": ["employed", "unemployed", "retired", "out-of-school youth", "ofw"],
      retired: ["employed", "self-employed", "unemployed", "student", "out-of-school youth", "ofw"],
      unemployed: ["employed", "self-employed", "retired", "student", "ofw"],
      student: ["retired", "unemployed", "out-of-school youth"],
      "out-of-school youth": ["student", "employed", "self-employed", "retired", "ofw"],
      ofw: ["employed", "self-employed", "unemployed", "retired", "out-of-school youth"],
    };

    const updateStatusesAndPruneMemberships = (nextIds: number[]) => {
      if (isEdit) {
        setEditingResident((p) => {
          if (!p) return p;
          const nextForm = { ...p, currentStatusIds: nextIds };
          const keptMems = p.selectedMemberships.filter((mid) => {
            const mem = availableMemberships.find((m) => m.id === mid);
            return mem ? isMembershipEligibleForForm(mem, nextForm) : true;
          });
          return { ...nextForm, selectedMemberships: keptMems, hasMemberships: keptMems.length > 0 };
        });
      } else {
        setNewResident((p) => {
          const nextForm = { ...p, currentStatusIds: nextIds };
          const keptMems = p.selectedMemberships.filter((mid) => {
            const mem = availableMemberships.find((m) => m.id === mid);
            return mem ? isMembershipEligibleForForm(mem, nextForm) : true;
          });
          return { ...nextForm, selectedMemberships: keptMems, hasMemberships: keptMems.length > 0 };
        });
      }
    };

    const toggle = (cs: CurrentStatusOption) => {
      if (selected.includes(cs.id)) {
        updateStatusesAndPruneMemberships(selected.filter((x) => x !== cs.id));
        return;
      }
      const blocked = new Set(incompatibleByLabel[cs.label.trim().toLowerCase()] ?? []);
      const baseIds = selected.filter((id) => {
        const existing = currentStatuses.find((c) => c.id === id);
        return !existing || !blocked.has(existing.label.trim().toLowerCase());
      });
      updateStatusesAndPruneMemberships([...baseIds, cs.id]);
    };

    // Memberships already ticked above that need a particular status.
    const requirements = availableMemberships
      .filter((m) => memberIds.includes(m.id) && (m.eligible_current_statuses ?? []).length > 0)
      .map((m) => ({
        name: m.name,
        ids: (m.eligible_current_statuses ?? []).map((s) => Number(s.id)),
        labels: (m.eligible_current_statuses ?? []).map((s) => s.label),
      }));

    const groups = CS_GROUPS.map((g) => ({
      key: g,
      items: currentStatuses
        .filter((c) => csCategoryOf(c.category) === g)
        .sort((a, b) => a.label.localeCompare(b.label)),
    })).filter((g) => g.items.length > 0);

    const setField = (patch: Partial<{ occupation: string; sectorOther: string; educationLevel: string }>) =>
      isEdit ? setEditingResident((p) => (p ? { ...p, ...patch } : p)) : setNewResident((p) => ({ ...p, ...patch }));
    const educationLevel: string = form?.educationLevel ?? "";
    const occupation: string = form?.occupation ?? "";
    const sectorOther: string = form?.sectorOther ?? "";
    const otherOn = sectorOtherOpen || sectorOther.trim() !== "";
    const chipCls = (on: boolean) =>
      `inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[15px] font-medium transition-colors ${
        on
          ? "border-[#A3C0BC]/60 bg-[#A3C0BC]/20 text-[#A3C0BC]"
          : "border-white/20 bg-white/[0.04] text-white/80 hover:bg-white/10 hover:text-white"
      }`;
    const groupTitle = (text: string) => (
      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-gold-300">{text}</p>
    );

    return (
      <div className="space-y-6">
        <p className="text-sm text-white/60">{t("csHelper")}</p>

        <div>
          {groupTitle(t("educationLabel"))}
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("educationLabel")}>
            {EDUCATION_LEVELS.map((lvl) => {
              const on = educationLevel === lvl.value;
              return (
                <button
                  key={lvl.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setField({ educationLevel: on ? "" : lvl.value })}
                  className={chipCls(on)}
                >
                  {on && <Check className="h-3.5 w-3.5" />}
                  {t(lvl.key)}
                </button>
              );
            })}
          </div>
        </div>

        {currentStatuses.length === 0 ? (
          <p className="text-sm text-white/60 italic">{t("noCurrentStatusesAvailable")}</p>
        ) : (
          groups.map((g) => (
            <div key={g.key}>
              {groupTitle(t(`csGroup_${g.key}`))}
              <div className="flex flex-wrap gap-2" role="group">
                {g.items.map((cs) => {
                  const on = selected.includes(cs.id);
                  return (
                    <button
                      key={cs.id}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => toggle(cs)}
                      className={chipCls(on)}
                    >
                      {on && <Check className="h-3.5 w-3.5" />}
                      {tc(cs.label, language as any)}
                    </button>
                  );
                })}
                {g.key === "sector" && (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={otherOn}
                    onClick={() => {
                      if (otherOn) { setField({ sectorOther: "" }); setSectorOtherOpen(false); }
                      else setSectorOtherOpen(true);
                    }}
                    className={chipCls(otherOn)}
                  >
                    {otherOn && <Check className="h-3.5 w-3.5" />}
                    {t("sectorOtherChip")}
                  </button>
                )}
              </div>
              {g.key === "sector" && otherOn && (
                <div className="mt-3">
                  <label className="mb-1.5 block text-base font-semibold text-white">{t("sectorOtherLabel")}</label>
                  <input
                    type="text"
                    value={sectorOther}
                    maxLength={100}
                    autoFocus={sectorOther === ""}
                    onChange={(e) => setField({ sectorOther: e.target.value })}
                    placeholder={t("sectorOtherPlaceholder")}
                    className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                  />
                </div>
              )}
              {g.key === "employment" && (
                <div className="mt-3">
                  <label className="mb-1.5 block text-base font-semibold text-white">
                    {t("occupationLabel")} <span className="font-normal normal-case text-white/50">({t("optionalLabel")})</span>
                  </label>
                  <input
                    type="text"
                    value={occupation}
                    maxLength={100}
                    onChange={(e) => setField({ occupation: e.target.value })}
                    placeholder={t("occupationPlaceholder")}
                    className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                  />
                </div>
              )}
              {g.key === "sector" && <p className="mt-2 text-xs text-white/45">{t("csPrivacyNote")}</p>}
            </div>
          ))
        )}

        {currentStatuses.length > 0 && (
          <>
            {requirements.length > 0 && (
              <ul className="space-y-1.5 border-t border-white/10 pt-4">
                {requirements.map((r) => {
                  const met = r.ids.some((id) => selected.includes(id));
                  return (
                    <li key={r.name} className={`flex items-start gap-2 text-sm ${met ? "text-[#A3C0BC]" : "text-amber-300"}`}>
                      <span className="mt-0.5">{met ? <Check className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}</span>
                      <span>
                        {t("csRequiredBy")
                          .replace("{membership}", tc(r.name, language as any))
                          .replace("{status}", r.labels.map((l) => tc(l, language as any)).join(" / "))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    );
  };

  // "Account Access" fields shared by the Add and Edit forms (called as a
  // plain function, not a component, so typing in the password box doesn't
  // remount it). Rules:
  //   - Add: optional "Has account" -- ticking it reveals a required password.
  //   - Edit, no account yet: can be switched on (password required).
  //   - Edit, account already exists: locked on -- an account can be
  //     password-reset but never removed (the server enforces this too).
  
  const renderAccountAccess = (isEdit: boolean) => {
    const form = isEdit ? editingResident : newResident;
    if (!form) return null;
    const locked = isEdit && editOriginalHasAccount;
    const archived = isEdit && editingResident?.deleted_at !== null;
    const disabled = locked || archived;
    const setForm = (patch: { hasAccount?: boolean }) =>
      isEdit
        ? setEditingResident((p) => (p ? { ...p, ...patch } : p))
        : setNewResident((p) => ({ ...p, ...patch }));
    return (
      <div className="space-y-4">
        <div
          className={`rounded-2xl border px-5 py-4 transition ${
            form.hasAccount ? "border-[#A3C0BC]/30 bg-[#A3C0BC]/[0.06]" : "border-white/10 bg-white/[0.04]"
          }`}
        >
          <div className="flex items-center gap-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition ${
                form.hasAccount ? "bg-[#A3C0BC]/20 text-[#A3C0BC]" : "bg-white/[0.06] text-white/45"
              }`}
            >
              <ShieldCheck className="h-5 w-5" />
            </span>
            <p className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold text-white">
              {t("portalAccessLabel")}
              {locked && <Lock className="h-3.5 w-3.5 text-white/50" />}
            </p>
            <div className="flex shrink-0 items-center gap-2.5">
              <span
                className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
                  form.hasAccount ? "bg-[#A3C0BC]/15 text-[#A3C0BC]" : "bg-white/[0.07] text-white/50"
                }`}
              >
                {form.hasAccount ? t("portalAccessOn") : t("portalAccessOff")}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={form.hasAccount}
                aria-label={t("portalAccessLabel")}
                disabled={disabled}
                onClick={() => setForm({ hasAccount: !form.hasAccount })}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C0BC]/50 disabled:cursor-not-allowed disabled:opacity-60 ${
                  form.hasAccount ? "border-[#A3C0BC] bg-[#4FBEB0]" : "border-white/20 bg-white/10"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
                    form.hasAccount ? "translate-x-[22px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>
          </div>
          <p className="mt-3 text-sm text-white/60">
            {locked
              ? t("resAccountLockedNote")
              : isEdit
              ? t("resAccountTurnOnEdit")
              : t("resAccountTurnOnAdd")}
          </p>
        </div>

        {form.hasAccount && (
          <div>
            <div className="space-y-3">
              {locked ? (
                isEdit && editingResident?.pendingActivation ? (
                  <div className="rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-200">
                      <KeyRound className="h-3.5 w-3.5" /> {t("actPendingBadge")}
                    </span>
                    <p className="mt-2 text-sm text-amber-200">{t("actPendingNote")}</p>
                  </div>
                ) : null
              ) : (
                <p className="text-sm text-white/60">
                  {isEdit ? t("actNoteEdit") : t("actNoteAdd")}
                </p>
              )}
              {locked && !archived && isEdit && editingResident?.role === "Resident" && (
                <button
                  type="button"
                  onClick={() => setSlipConfirmFor(editingResident!.real_id)}
                  className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/15"
                >
                  <KeyRound className="h-4 w-4" /> {t("actPrintNewBtn")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  const MembershipPicker = ({ isEdit }: { isEdit: boolean }) => {
    const membershipSearch = memPickerSearch;
    const setMembershipSearch = setMemPickerSearch;
    const open = memPickerOpen;
    const activeForm = isEdit ? editingResident : newResident;
    const selMems = activeForm?.selectedMemberships ?? [];

    const eligibleMemberships = useMemo(() => {
      if (!activeForm) return [];
      return availableMemberships.filter((m) => isMembershipEligibleForForm(m, activeForm));
    }, [
      availableMemberships,
      activeForm?.currentStatusIds,
      activeForm?.birthDate,
      activeForm?.civilStatusId,
      activeForm?.gender,
    ]);

    const selectedMemberships = eligibleMemberships
      .filter((m) => selMems.includes(m.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    const count = selectedMemberships.length;

    // The program search is matched by the server (memberships list endpoint, paged=1).
    const matchedMembershipIds = useServerMatchIds("/api/memberships", membershipSearch);
    const filteredAvailable = eligibleMemberships
      .filter((m) => matchedMembershipIds === null || matchedMembershipIds.has(String(m.id)))
      .sort((a, b) => a.name.localeCompare(b.name));

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-bold uppercase tracking-wide text-gold-300">{t("reportTypeMembership")}</p>
          <span
            className={`inline-flex items-center rounded-full text-[11px] font-semibold px-2.5 py-1 transition-colors ${
              count > 0 ? "bg-[#A3C0BC]/10 text-[#A3C0BC]" : "bg-white/[0.05] text-white/40"
            }`}
          >
            {count > 0 ? t("resNSelected").replace("{n}", String(count)) : t("resNoneSelected")}
          </span>
        </div>
        <p className="text-sm text-white/60">{t("resMembershipHint")}</p>

        {count > 0 && (
          <div className="flex flex-wrap gap-2">
            {selectedMemberships.map((mem) => (
              <span
                key={mem.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#A3C0BC]/20 text-[#A3C0BC] pl-4 pr-2 py-2 text-base font-medium"
              >
                {tc(mem.name, language as any)}
                <button
                  type="button"
                  onClick={() => toggleMembership(mem.id, isEdit)}
                  aria-label={t("resRemoveMember").replace("{name}", mem.name)}
                  className="rounded-full p-0.5 hover:bg-white/10 transition-colors"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {eligibleMemberships.length === 0 ? (
          <p className="text-sm text-white/60 italic">{t("noMembershipsAvailable")}</p>
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setMemPickerOpen(!open)}
              aria-expanded={open}
              className="ff-trigger flex h-[54px] w-full items-center justify-between rounded-xl border border-white/25 px-5 text-base text-white/70 transition-colors"
            >
              <span>{t("resSelectPrograms")}</span>
              <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>

            {open && (
              <div className="mt-2 rounded-2xl border border-white/20 bg-white/[0.04] p-2">
                <div className="gm-bar mb-2 flex h-10 items-center gap-2 rounded-full px-3.5">
                  <Search className="h-4 w-4 shrink-0" />
                  <input
                    type="text"
                    value={membershipSearch}
                    onChange={(e) => setMembershipSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Escape") { setMembershipSearch(""); setMemPickerOpen(false); } }}
                    placeholder={t("resSearchMembershipPrograms")}
                    aria-label={t("resSearchMembershipPrograms")}
                    className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto" role="listbox" aria-multiselectable="true">
                  {filteredAvailable.length === 0 ? (
                    <p className="px-3 py-3 text-sm text-white/60 italic">{t("resNoMatchingPrograms")}</p>
                  ) : (
                    filteredAvailable.map((mem) => {
                      const on = selMems.includes(mem.id);
                      return (
                        <button
                          key={mem.id}
                          type="button"
                          role="option"
                          aria-selected={on}
                          onClick={() => toggleMembership(mem.id, isEdit)}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[15px] text-white/85 transition-colors hover:bg-white/10"
                        >
                          <span
                            className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border ${
                              on ? "border-[#A3C0BC] bg-[#A3C0BC]/25 text-[#A3C0BC]" : "border-white/30"
                            }`}
                          >
                            {on && <Check className="h-3 w-3" />}
                          </span>
                          {tc(mem.name, language as any)}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {formErrors.membership_ids && (
          <p className="text-red-400 text-xs">{formErrors.membership_ids}</p>
        )}
      </div>
    );
  };

  const PhotoField = ({ isEdit }: { isEdit: boolean }) => {
    const preview = isEdit ? editPhotoPreview : addPhotoPreview;
    const file = isEdit ? editPhotoFile : addPhotoFile;
    const inputId = isEdit ? "edit-photo-file-input" : "add-photo-file-input";
    // A resident being edited may already have a saved photo (preview set
    // from the server) with no freshly-picked File yet -- fall back to a
    // generic label instead of claiming "No file chosen" in that case.
    const displayName = file ? file.name : preview ? t("resCurrentPhoto") : t("resNoFileChosen");
    const openPreview = () =>
      setPhotoPreviewModal({
        url: preview,
        label: t("idPhotoFieldLabel"),
        name: displayName,
        size: file ? file.size : null,
      });
    return (
      <div
        className={`rounded-2xl border p-4 transition-colors bg-white/10 ${
          preview ? "border-[#A3C0BC]/50" : formErrors.photo ? "border-red-500" : "border-white/25"
        }`}
      >
        <div className="min-w-0">
          <p className="text-sm font-bold uppercase tracking-wide text-white">
            {t("idPhotoFieldLabel")}{" "}
            <span className="text-white/50 font-medium normal-case">({t("optionalLabel")})</span>
          </p>
          <p className="mt-0.5 text-[13px] text-white/60 italic">{t("resPhotoHint")}</p>
        </div>

        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,.jpg,.jpeg,.png"
          onChange={(e) => handlePhotoChange(e, isEdit)}
          className="hidden"
        />

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">
            {preview ? (
              <>
                <button
                  type="button"
                  onClick={openPreview}
                  className="block max-w-full truncate text-left text-base font-semibold text-white hover:underline"
                >
                  {displayName}
                </button>
                <p className="text-sm text-white/50">
                  {file ? `${t("photoImageKind")} · ${file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(file.size / 1024)) + " KB"}` : t("savedPhotoLabel")}
                </p>
              </>
            ) : (
              <p className="text-sm text-white/50">{t("resNoPhotoYet")}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {preview ? (
              <>
                <button
                  type="button"
                  onClick={openPreview}
                  className="file-btn inline-flex items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold transition"
                >
                  {t("photoPreviewBtn")}
                </button>
                <label
                  htmlFor={inputId}
                  className="file-btn inline-flex cursor-pointer items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold transition"
                >
                  {t("photoReplaceBtn")}
                </label>
                <button
                  type="button"
                  onClick={() => handleRemovePhoto(isEdit)}
                  className="file-btn file-btn-red inline-flex items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold transition"
                >
                  {t("photoDeleteBtn")}
                </button>
              </>
            ) : (
              <label
                htmlFor={inputId}
                className="attach-btn inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition"
              >
                <ImagePlus className="h-4 w-4" /> {t("resChooseFile")}
              </label>
            )}
          </div>
        </div>
        <p className="mt-2 text-[13px] text-white/50">{t("fileHintImage")}</p>

        {formErrors.photo && (
          <p className="text-red-400 text-xs mt-2 font-medium">⚠ {formErrors.photo}</p>
        )}
      </div>
    );
  };

  // ─── JSX ──────────────────────────────────────────────────────────────────
  const residentFilterDefs: FilterDef[] = [
    {
      key: "age", label: t("fltAge"), value: ageFilter, onChange: setAgeFilter,
      options: [{ value: "all", label: t("fltAllAges") }, ...[...ageBrackets].sort((x, y) => x.min_age - y.min_age).map((b) => ({ value: b.label, label: tc(b.label, language as any) }))],
    },
    {
      key: "gender", label: t("genderLabel"), value: genderFilter, onChange: setGenderFilter,
      options: [{ value: "all", label: t("fltAllGenders") }, { value: "Male", label: t("maleOption") }, { value: "Female", label: t("femaleOption") }],
    },
    {
      key: "civil", label: t("civilStatusLabel"), value: civilFilter, onChange: setCivilFilter,
      options: [{ value: "all", label: t("fltAllCivil") }, ...civilStatuses.map((c) => ({ value: String(c.id), label: tc(c.label, language as any) }))],
    },
    {
      key: "current", label: t("currentStatusLabel"), value: currentFilter, onChange: setCurrentFilter,
      options: [{ value: "all", label: t("fltAllCurrent") }, ...[...currentStatuses].sort((x, y) => x.label.localeCompare(y.label)).map((c) => ({ value: String(c.id), label: tc(c.label, language as any) }))],
    },
    {
      key: "membership", label: t("fltMembership"), value: membershipNameFilter, onChange: setMembershipNameFilter, searchable: true, minWidthClass: "min-w-[200px]",
      options: [{ value: "all", label: t("fltAnyMembership") }, ...[...availableMemberships].sort((x, y) => x.name.localeCompare(y.name)).map((m) => ({ value: m.name, label: tc(m.name, language as any) }))],
    },
  ];
  const residentSortOptions = [
    { value: "recent", label: t("sortRecentlyAdded") },
    { value: "oldest", label: t("sortOldest") },
    { value: "name-az", label: t("sortNameAZ") },
    { value: "name-za", label: t("sortNameZA") },
    { value: "age-young", label: t("sortAgeYoung") },
    { value: "age-old", label: t("sortAgeOld") },
  ];
  const residentTabChips: ExtraChip[] = membershipFilter === "all" ? [] : [{
    key: "tab",
    label: `${t("fltMembership")}: ${membershipFilter === "members" ? t("tabMembers") : t("resNotYetMembers")}`,
    onRemove: () => setMembershipFilter("all"),
  }];
  // Tab sizes come from the server (all active residents, members, not yet members).
  const membersCount = tabTotals.members;

  return (
    <div className="space-y-5">
      {/* Full-bleed dark navy page, same technique and palette as the
          Dashboard: cancels the shared content area's own padding so this
          view reads as its own immersive "masterlist" instead of sitting
          inside the light staff-shell padding. Add/Edit forms and the
          smaller confirm modals further below are left on their original
          light theme since they're full-screen takeovers, not part of the
          list surface itself. */}
      <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 max-sm:pb-6 sm:p-8">
      {/* Phones: Gmail-style bottom bar for All records / Members / Not yet members. */}
      <MailBottomNav
        ariaLabel="Residents"
        value={membershipFilter}
        items={[
          { key: "all", label: t("allRecordsOption"), icon: Users, count: tabTotals.all, tone: "quiet", onSelect: () => { setMembershipFilter("all"); goToPage(1); } },
          { key: "members", label: t("tabMembers"), icon: UserCheck, count: membersCount, tone: "quiet", onSelect: () => { setMembershipFilter("members"); goToPage(1); } },
          { key: "not-members", label: t("resNotYetMembers"), icon: UserX, count: tabTotals.not_members, tone: "quiet", onSelect: () => { setMembershipFilter("not-members"); goToPage(1); } },
        ]}
      />
      <div className="space-y-6">
      {/* Header */}
      <div className="dash-card rep-plain flex flex-col gap-3 rounded-[32px] p-5 max-sm:hidden sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <h1
            className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient"
          >
            {t("residentsMasterList")}
          </h1>
          <p className="mt-1.5 text-sm text-white/50 max-w-xl">{t("residentsSubtitle")}</p>
        </div>
        <button
          onClick={handleOpenAddForm}
          disabled={loading || pageSwitching}
          className="rep-generate btn-live-navy group inline-flex max-sm:w-full max-sm:justify-between items-center gap-3 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] pl-6 pr-2 py-2 text-base font-semibold text-white shadow-sm transition-all duration-500 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md shrink-0 disabled:pointer-events-none disabled:opacity-50"
        >
          {t("resRegisterResident")}
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors duration-500 ease-out group-hover:bg-white/25">
            <UserPlus className="h-5 w-5 text-white" />
          </span>
        </button>
      </div>
      {/* Phones: the register button floats (the title card is gone). */}
      <button
        type="button"
        onClick={handleOpenAddForm}
        disabled={loading || pageSwitching}
        aria-label={t("resRegisterResident")}
        className="fab-phone btn-live-navy sm:hidden"
      >
        <UserPlus className="h-6 w-6 shrink-0 text-white" />
        <span className="fab-label">{t("fabRegister")}</span>
      </button>

      {/* Filters + the list they filter: one joined block on phones so it is clear what the filters act on. */}
      <div className="flex flex-col gap-6 max-sm:gap-3 res-nogap">
      {/* Quick tabs + search / filters / sort / chips */}
      <div className="res-filter rep-plain dash-card space-y-4 rounded-[32px] p-4 sm:p-6">
        <div className="sm:hidden">
        <FilterBar
            tabsOnPhone={false}
            tabs={
              <QuickTabs
                value={membershipFilter}
                onChange={(k) => { setMembershipFilter(k as typeof membershipFilter); goToPage(1); }}
                tabs={[
                  { key: "all", label: t("allRecordsOption"), count: tabTotals.all, icon: <Users /> },
                  { key: "members", label: t("tabMembers"), count: membersCount, icon: <UserCheck /> },
                  { key: "not-members", label: t("resNotYetMembers"), count: tabTotals.not_members, icon: <UserX /> },
                ]}
              />
          }
          search={{ value: residentSearch, onChange: setResidentSearch, placeholder: (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches) ? t("searchResidentsShort") : t("searchByIdNameContactPlaceholder") }}
          filters={residentFilterDefs}
          sort={{ value: sortKey, onChange: setSortKey, options: residentSortOptions }}
          count={{ shown: pageMeta.total, total: membershipFilter === "all" ? tabTotals.all : membershipFilter === "members" ? membersCount : tabTotals.not_members }}
          extraChips={residentTabChips}
          onClearExtras={() => setMembershipFilter("all")}
        />
        </div>
        {/* Desktop: same look as the phone -- plain tabs, then the Gmail-style search bar with a filter panel (like Reports). */}
        <div className="max-sm:hidden space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: "all", label: t("allRecordsOption"), count: tabTotals.all },
              { key: "members", label: t("tabMembers"), count: membersCount },
              { key: "not-members", label: t("resNotYetMembers"), count: tabTotals.not_members },
            ].map((tab) => {
              const on = membershipFilter === tab.key;
              return (
                <button key={tab.key} type="button" aria-current={on ? "page" : undefined} onClick={() => { if (!on) { setMembershipFilter(tab.key as typeof membershipFilter); goToPage(1); } }}
                  className={`flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium transition-colors ${on ? "mail-tab-on" : "text-white hover:bg-white/10"}`}>
                  <span>{tab.label}</span>
                  {tab.count > 0 && <span className="mail-pill flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold leading-none">{tab.count}</span>}
                </button>
              );
            })}
          </div>
          <GmailFilter
            ariaLabel={t("mailFilters")}
            search={residentSearch}
            onSearch={setResidentSearch}
            placeholder={t("search")}
            summary={[...residentFilterDefs.map((d) => (String(d.value ?? "") !== "all" ? d.options.find((o) => o.value === String(d.value ?? ""))?.label ?? "" : "")), residentSortOptions.find((o) => o.value === sortKey && o.value !== "recent")?.label ?? ""].filter(Boolean).join(" · ") || t("mailFilters")}
            clearLabel={t("clearLabel")}
            applyLabel={t("applyLabel")}
            onReset={() => { residentFilterDefs.forEach((d) => d.onChange("all")); setSortKey("recent"); }}
            rows={[
              ...residentFilterDefs.map((d) => ({ key: d.key, label: d.label, kind: "select" as const, value: String(d.value ?? ""), onChange: (v: string) => d.onChange(v), options: d.options.map((o) => ({ value: o.value, label: o.label })) })),
              { key: "sort", label: t("fltSortBy"), kind: "select" as const, value: sortKey, onChange: (v: string) => setSortKey(v as any), options: residentSortOptions.map((o) => ({ value: o.value, label: o.label })) },
            ]}
          />
          <p className="px-1 text-xs text-white/60">{t("fltShowing").replace("{shown}", String(pageMeta.total)).replace("{total}", String(membershipFilter === "all" ? tabTotals.all : membershipFilter === "members" ? membersCount : tabTotals.not_members))}</p>
        </div>
      </div>

      {/* Phones: the current tab name (top left) and Excel / PDF (top right), above the list. */}
      <div className="flex items-center justify-between gap-2 pt-3 sm:hidden">
        <p className="min-w-0 truncate text-sm text-white/70">
          {membershipFilter === "members" ? t("tabMembers") : membershipFilter === "not-members" ? t("resNotYetMembers") : t("allRecordsOption")}
        </p>
        <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => openExportDialog("excel")}
          disabled={loading || pageSwitching || tabTotals.all === 0}
          aria-label={t("resExportExcelTitle")}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-normal text-white disabled:opacity-40"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-[#A3C0BC]" />
          {t("resExportExcel")}
        </button>
        <button
          type="button"
          onClick={() => openExportDialog("pdf")}
          disabled={loading || pageSwitching || tabTotals.all === 0}
          aria-label={t("resExportPdfTitle")}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-normal text-white disabled:opacity-40"
        >
          <FileText className="h-3.5 w-3.5 text-gold-300" />
          {t("resExportPdf")}
        </button>
        </div>
      </div>

      {/* Table */}
      <div className="dash-card rep-plain overflow-hidden rounded-[32px]">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 sm:px-5 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <p className="whitespace-nowrap text-xs max-sm:text-[12px] font-bold uppercase tracking-wide text-white">{t("residentsMasterList")}</p>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#A3C0BC]/10 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#A3C0BC]">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4FBEB0] opacity-75"></span>
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#4FBEB0]"></span>
              </span>
              {t("liveLabel")}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <p className="hidden sm:block text-[13px] text-white/45">{t("resRecordsCount").replace("{n}", String(pageMeta.total))}</p>
            <div className="flex items-center gap-2 max-sm:hidden">
              <button
                type="button"
                onClick={() => openExportDialog("excel")}
                disabled={loading || pageSwitching || tabTotals.all === 0}
                title={t("resExportExcelTitle")}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-normal text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FileSpreadsheet className="h-4 w-4 text-[#A3C0BC]" />
                {t("resExportExcel")}
              </button>
              <button
                type="button"
                onClick={() => openExportDialog("pdf")}
                disabled={loading || pageSwitching || tabTotals.all === 0}
                title={t("resExportPdfTitle")}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-normal text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FileText className="h-4 w-4 text-gold-300" />
                {t("resExportPdf")}
              </button>
            </div>
          </div>
        </div>
        {/* Phones: rows that keep loading as you scroll. */}
        <div className="sm:hidden">
          {(loading || pageSwitching) && (currentPage === 1 || phoneRows.length === 0) ? (
            <div className="divide-y divide-white/[0.06]">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-36" /><Skeleton className="h-3 w-24" /></div>
                </div>
              ))}
            </div>
          ) : phoneRows.length === 0 ? (
            <p className="py-8 text-center italic text-white/40">{t("noRecordsMatchFilter")}</p>
          ) : (
            <>
                <ul className="divide-y divide-white/[0.06]">
                  {phoneRows.map((r) => {
                    const active = isActiveMember(r);
                    return (
                      <li key={r.id}>
                        <button type="button" onClick={() => setViewRecord(r.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-white/[0.06]">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#123A38] text-xs font-bold text-[#A3C0BC] max-sm:bg-white/10 max-sm:text-white">{initialsFor(r.firstName, r.lastName)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold max-sm:font-normal text-white">{highlightText(withSuffix(`${r.firstName} ${r.lastName}`, r.suffix), residentSearch)}</span>
                            <span className="block truncate font-mono text-[12.5px] text-white/45">{r.id}{r.age !== null ? ` · ${r.age}` : ""}</span>
                          </span>
                          <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium ${active ? "bg-[#A3C0BC]/10 text-[#A3C0BC]" : "bg-white/[0.06] text-white/45"}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#4FBEB0]" : "bg-white/30"}`} />
                            {active ? t("resActiveMember") : t("resNotAMember")}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              {currentPage < totalPages && (
                <MailSentinel loading={pageLoading} onVisible={() => { if (pageLoading || dirLoading) return; setCurrentPage((p) => p + 1); }} />
              )}
            </>
          )}
        </div>
        <div className="overflow-x-auto max-sm:hidden">
          <table className="rtable w-full text-[15px] min-w-[760px]">
            <thead>
              <tr className="border-b border-white/10">
                <th className="py-3.5 px-4 text-left text-xs font-bold uppercase tracking-wide text-white">{loading || pageSwitching ? <Skeleton className="h-3 w-20" /> : t("residentOption")}</th>
                <th className="py-3.5 px-4 text-left text-xs font-bold uppercase tracking-wide text-white">{loading || pageSwitching ? <Skeleton className="h-3 w-10" /> : t("ageColumn")}</th>
                <th className="py-3.5 px-4 text-left text-xs font-bold uppercase tracking-wide text-white">{loading || pageSwitching ? <Skeleton className="h-3 w-16" /> : t("rptColContact")}</th>
                <th className="py-3.5 px-4 text-left text-xs font-bold uppercase tracking-wide text-white">{loading || pageSwitching ? <Skeleton className="h-3 w-20" /> : t("householdLabel")}</th>
                <th className="py-3.5 px-4 text-left text-xs font-bold uppercase tracking-wide text-white">{loading || pageSwitching ? <Skeleton className="h-3 w-24" /> : t("reportTypeMembership")}</th>
                <th className="py-3 px-4 w-10" />
              </tr>
            </thead>
            <tbody>
              {loading || pageSwitching ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className="border-b border-white/5">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-10 w-10 rounded-full shrink-0" />
                        <Skeleton className="h-3.5 w-32" />
                      </div>
                    </td>
                    <td className="py-3 px-4"><Skeleton className="h-3.5 w-10" /></td>
                    <td className="py-3 px-4"><Skeleton className="h-3.5 w-24" /></td>
                    <td className="py-3 px-4"><Skeleton className="h-3.5 w-28" /></td>
                    <td className="py-3 px-4"><Skeleton className="h-5 w-20 rounded-full" /></td>
                    <td className="py-3 px-4" />
                  </tr>
                ))
              ) : paginatedResidents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-white/40 italic">{t("noRecordsMatchFilter")}</td>
                </tr>
              ) : (
                paginatedResidents.map((r) => {
                  const size = householdSizeFor(r.household?.id);
                  const active = isActiveMember(r);
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setViewRecord(r.id)}
                      className="group border-b border-white/[0.06] last:border-0 cursor-pointer transition-colors hover:bg-white/[0.05]"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-10 w-10 shrink-0 rounded-full bg-white/10 border border-white/10 flex items-center justify-center text-xs font-bold text-white transition-transform duration-200 group-hover:scale-105">
                            {initialsFor(r.firstName, r.lastName)}
                          </div>
                          <div className="min-w-0">
                            <p className="font-normal text-white truncate">{highlightText(withSuffix(`${r.firstName} ${r.lastName}`, r.suffix), residentSearch)}</p>
                            <p className="flex items-center gap-2 text-xs text-white/40 font-mono">
                              {r.id}
                              {r.barangayPosition && (
                                <span className="rounded-full bg-gold-400/15 px-2 py-0.5 font-sans text-[11px] font-bold uppercase tracking-wide text-gold-300">
                                  {r.barangayPosition === "captain" ? t("positionCaptain") : t("positionSecretary")}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-white/60">{r.age !== null ? r.age : "—"}</td>
                      <td className="py-3 px-4 text-white/60">{highlightText(r.contactNumber, residentSearch)}</td>
                      <td className="py-3 px-4 text-white/60">{size > 0 ? `${size} pax` : "—"}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[13px] font-medium ${
                            active ? "bg-[#A3C0BC]/10 text-[#A3C0BC]" : "bg-white/[0.06] text-white/45"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#4FBEB0]" : "bg-white/30"}`} />
                          {active ? t("resActiveMember") : t("resNotAMember")}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <ChevronRight className="h-4 w-4 text-white/25 inline-block transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-gold-400" />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && ((pageSwitching || loading) ? <PagerSkeleton withLabel className="px-5 py-3 border-t border-white/10 max-sm:hidden" /> : (
          <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-white/10 max-sm:hidden">
            <p className="text-xs font-medium text-white/45">
              {t("budgetPageRange")
                .replace("{from}", String((currentPage - 1) * itemsPerPage + 1))
                .replace("{to}", String(Math.min(currentPage * itemsPerPage, pageMeta.total)))
                .replace("{total}", String(pageMeta.total))}
            </p>
            <nav className="flex items-center gap-2" aria-label={t("paginationAria")}>
              <button
                type="button"
                onClick={() => goToPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                aria-label={t("budgetPagePrev")}
                className="dash-tile h-8 w-8 rounded-full text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] active:scale-95 transition"
              >
                ←
              </button>
              <span className="h-8 w-8 rounded-full bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm flex items-center justify-center text-sm font-bold" aria-current="page">
                {currentPage}
              </span>
              <button
                type="button"
                onClick={() => goToPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                aria-label={t("budgetPageNext")}
                className="h-8 w-8 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] active:scale-95 transition"
              >
                →
              </button>
            </nav>
          </div>
        ))}
      </div>
      </div>
      </div>

      </div>

      {/* ─── Resident profile page ──────────────────────────────────────── */}
      {viewRecord && (() => {
        const r = residentsData.find((x) => x.id === viewRecord);
        if (!r) return null;
        const allMems = membershipListFor(r);
        const active = isActiveMember(r);
        const size = householdSizeFor(r.household?.id);
        // Encodes the same shape the QR Scanner already reads back out
        // (see ScanView.handleQRCodeScan: data.user_id / user_code / name).
        // user_id is deliberately left out; the scanner resolves by user_code.
        const qrPayload = JSON.stringify({
          user_code: r.id,
          name: `${r.firstName} ${r.lastName}`,
        });

        const dash = <span className="font-normal text-white/30">—</span>;
        const identityRows: [string, React.ReactNode][] = [
          [t("contactNumberLabel"), r.contactNumber || dash],
          [t("resBirthdate"), r.birthDate ? formatDateShort(r.birthDate, locale) : dash],
          [t("ageLabel"), r.age !== null ? `${r.age}${r.ageGroup ? ` · ${r.ageGroup}` : ""}` : dash],
          [t("genderLabel"), r.gender ? (r.gender === "Male" ? t("maleOption") : t("femaleOption")) : dash],
          [t("civilStatusLabel"), r.civilStatus ? tc(r.civilStatus, language as any) : dash],
          [t("placeOfBirthLabel"), r.placeOfBirth || dash],
          [t("citizenshipLabel"), r.citizenship || dash],
          [t("educationLabel"), r.educationLevel ? t((EDUCATION_LEVELS.find((e) => e.value === r.educationLevel)?.key) ?? "educationLabel") : dash],
          [t("occupationLabel"), r.occupation || dash],
          ...(r.sectorOther ? ([[t("sectorOtherRow"), r.sectorOther]] as [string, React.ReactNode][]) : []),
        ];
        const homeRows: [string, React.ReactNode][] = [
          [t("resPurok"), r.address || dash],
          [
            t("householdLabel"),
            r.household ? (
              <span className="inline-flex flex-wrap items-center justify-end gap-2">
                {r.household.code}
                {r.isHouseholdHead && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-gold-400/15 text-gold-300">{t("headBadgeLabel")}</span>
                )}
              </span>
            ) : dash,
          ],
          [t("resHouseholdSize"), size > 0 ? t(size === 1 ? "resOneMember" : "resNMembers").replace("{n}", String(size)) : dash],
          [t("roleColumn"), r.role === "Resident" ? t("residentOption") : r.role === "Staff" ? t("staffOption") : r.role],
          [
            t("resAccount"),
            r.hasAccount ? (
              <span className="inline-flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#A3C0BC]/15 text-[#A3C0BC]">{t("yesLabel")}</span>
                <span className="text-xs font-normal text-white/50">{r.id}</span>
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 text-white/60">{t("noLabel")}</span>
            ),
          ],
        ];
        // ── Profile search: what each row / the header can be found by (labels, values and common words) ──
        const q = attHistSearch.trim();
        const searching = q !== "";
        let birthLong = "";
        if (r.birthDate && /^\d{4}-\d{2}-\d{2}/.test(r.birthDate)) {
          const bd = new Date(`${r.birthDate.slice(0, 10)}T00:00:00`);
          if (!Number.isNaN(bd.getTime())) birthLong = bd.toLocaleDateString(locale, { month: "long", day: "numeric", year: "numeric" });
        }
        const identitySearch: string[] = [
          `${r.contactNumber} phone mobile cellphone number`,
          `${r.birthDate ?? ""} ${r.birthDate ? formatDateShort(r.birthDate, locale) : ""} ${birthLong} birthday born birth`,
          `${r.age ?? ""} ${r.ageGroup ?? ""} years old`,
          `${r.gender ?? ""} ${r.gender ? (r.gender === "Male" ? t("maleOption") : t("femaleOption")) : ""} sex`,
          `${r.civilStatus ?? ""} ${r.civilStatus ? tc(r.civilStatus, language as any) : ""}`,
          `${r.placeOfBirth ?? ""} born birthplace`,
          `${r.citizenship ?? ""} nationality`,
          `${r.educationLevel ?? ""} school schooling`,
          `${r.occupation ?? ""} job work`,
          `${r.sectorOther ?? ""} sector`,
        ];
        const homeSearch: string[] = [
          `${r.address ?? ""} address purok`,
          `${r.household?.code ?? ""} ${r.isHouseholdHead ? `head ${t("headBadgeLabel")}` : ""} household family`,
          `${size > 0 ? size : ""} members household size`,
          `${r.role} ${r.role === "Resident" ? t("residentOption") : r.role === "Staff" ? t("staffOption") : ""}`,
          `${r.hasAccount ? `${t("yesLabel")} ${r.id}` : t("noLabel")} account login portal`,
        ];
        const identityTitleHit = searching && matchesSearch(q, t("resPersonalInfo"), t("resInfoIdentity"));
        const homeTitleHit = searching && matchesSearch(q, t("resPersonalInfo"), t("resInfoHome"));
        const shownIdentity = identityRows.filter((row, i) => !searching || identityTitleHit || matchesSearch(q, row[0], identitySearch[i]));
        const shownHome = homeRows.filter((row, i) => !searching || homeTitleHit || matchesSearch(q, row[0], homeSearch[i]));
        const attMatches = searching
          ? attendanceHistory.filter((a) => matchesSearch(q, a.isEventDeleted ? t("resDeletedEvent") : a.eventTitle, a.eventDate ? formatDateShort(a.eventDate, locale) : "", attendanceStatusLabel(a.status), t("resAttendanceHistory")))
          : [];
        const headerHit = searching && matchesSearch(q, `${r.firstName} ${r.middleName} ${r.lastName} ${r.suffix ?? ""}`, r.id, allMems, r.currentStatuses.map((c) => c.label), t("reportTypeMembership"), t("statusColumn"), r.barangayPosition ?? "");
        const profileMatchCount = shownIdentity.length + shownHome.length + attMatches.length + (headerHit ? 1 : 0);

        // Caption over a boxed value, two per row (the reference "Personal Info" layout).
        const InfoGroup = ({ title, rows }: { title: string; rows: [string, React.ReactNode][] }) => rows.length === 0 ? null : (
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-white/70">{title}</p>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-4 max-sm:gap-y-0 sm:grid-cols-2">
              {rows.map(([label, value]) => (
                <div key={label} className="min-w-0 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-4 max-sm:border-b max-sm:border-white/10 max-sm:py-2.5">
                  <dt className="mb-1 text-xs font-semibold text-white/55 max-sm:mb-0 max-sm:shrink-0 max-sm:text-[14px] max-sm:font-normal">{label}</dt>
                  <dd className="flex min-h-[46px] items-center break-words rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-[15px] font-semibold text-white max-sm:min-h-0 max-sm:justify-end max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:text-right max-sm:text-[14px]">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
        // Attendance at a glance (from the same history list shown further down).
        const attCounts = { complete: 0, incomplete: 0, missed: 0 };
        attendanceHistory.forEach((a) => {
          const k = String(a.status ?? "").toLowerCase();
          if (k in attCounts) attCounts[k as keyof typeof attCounts] += 1;
        });

        return createPortal(
          <>
            {/* Content-area page (no slide animation), laid out like a profile
                settings screen: a summary card on the left, details on the right.
                Same data and handlers as before. */}
            <div style={{ top: panelTop }} className="resident-form-panel resident-profile-page fixed bottom-0 left-0 right-0 xl:left-[340px] z-30 bg-[#0A0E1A] overflow-y-auto">
              <img
                src="/logo-removebg-preview.png"
                alt=""
                aria-hidden="true"
                className="pointer-events-none select-none fixed z-0 bottom-[-4rem] right-[-4rem] h-[28rem] w-[28rem] sm:h-[36rem] sm:w-[36rem] object-contain opacity-[0.05]"
              />

              <div className="relative z-10 mx-auto w-full max-w-[1680px] px-4 pb-12 pt-7 sm:px-8 sm:pt-8 2xl:px-12 max-sm:px-6 max-sm:pt-5">
                <div className="flex items-center justify-between gap-3 max-sm:hidden">
                  <button
                    type="button"
                    onClick={() => setViewRecord(null)}
                    className="dash-tile inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 transition hover:text-white max-sm:hidden"
                  >
                    <ChevronLeft className="h-4 w-4" /> {t("resBackToList")}
                  </button>
                </div>

                <h1 className="mt-5 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl max-sm:hidden">{t("resProfileTitle")}</h1>

                {r.deleted_at !== null && (
                  <div className="mt-5 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2.5 text-center text-sm text-red-300">
                    ⚠ {t("recordDeletedWarning")}
                  </div>
                )}

                {/* ── Phones: Facebook-style profile header -- cover, round photo on its edge, name, one action row ── */}
                <div className="lg:mt-6 lg:grid lg:grid-cols-[minmax(340px,32%)_minmax(0,1fr)] lg:items-start lg:gap-10">
                <div className="-mt-5 sm:mt-6 lg:mt-0">
                  <div className="sm:flex sm:items-center sm:gap-6 lg:block">
                  <button
                    type="button"
                    onClick={() => {
                      if (r.photo) setPhotoPreviewModal({ url: r.photo, label: t("idPhotoFieldLabel"), name: withSuffix(`${r.firstName} ${r.middleName} ${r.lastName}`.replace(/\s+/g, " "), r.suffix), size: null, editFor: r.id });
                      else if (r.deleted_at === null) startProfilePhotoEdit(r.id);
                    }}
                    aria-label={r.photo ? t("photoPreviewBtn") : t("addPhotoLabel")}
                    className="fb-avatar relative mx-auto mt-2 block h-[104px] w-[104px] shrink-0 overflow-hidden rounded-full bg-[#123A38] sm:mx-0 sm:mt-0 sm:h-[120px] sm:w-[120px] lg:mx-auto lg:h-[140px] lg:w-[140px]"
                  >
                    {r.photo ? <img src={r.photo} alt="" className="h-full w-full object-cover" /> : <DefaultAvatar className="h-full w-full" title={`${r.firstName} ${r.lastName}`} />}
                  </button>

                  <div className="min-w-0 sm:flex-1">
                  <h2 className="mt-3 break-words text-center text-[22px] font-bold leading-tight text-white sm:mt-0 sm:text-left lg:mt-4 lg:text-center">
                    {withSuffix(`${r.firstName} ${r.middleName} ${r.lastName}`.replace(/\s+/g, " "), r.suffix)}
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-white/60 sm:justify-start lg:justify-center">
                    <span className="font-mono">{r.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#4FBEB0]" : "bg-white/30"}`} />
                      {active ? t("resActive") : t("resNotAMember")}
                    </span>
                    {r.barangayPosition && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{r.barangayPosition === "captain" ? t("positionCaptain") : t("positionSecretary")}</span>
                      </>
                    )}
                  </p>

                  <div className="mt-4 flex items-center gap-2 sm:max-w-sm lg:max-w-none">
                    <button
                      type="button"
                      onClick={() => setShowQrPanel(true)}
                      className="profile-glass-btn budget-edit-flat flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-[14px] font-semibold"
                    >
                      <QrCode className="h-4 w-4 shrink-0" /> <span className="truncate">{t("resViewQr")}</span>
                    </button>
                    {r.deleted_at === null && <ActionMenu items={residentMenuItems(r)} ariaLabel={t("moreActionsLabel")} />}
                  </div>
                  </div>
                  </div>

                  {(attendanceLoading || attendanceHistory.length > 0) && (
                    <div className="mt-5 grid grid-cols-3 divide-x divide-white/10 border-y border-white/10 py-3 text-center">
                      {([
                        ["complete", t("statusComplete")],
                        ["incomplete", t("statusIncomplete")],
                        ["missed", t("statusMissed")],
                      ] as const).map(([key, label]) => (
                        <div key={key} className="min-w-0 px-1">
                          {attendanceLoading ? <Skeleton className="mx-auto h-5 w-5" /> : <p className="text-[18px] font-bold leading-tight text-white">{attCounts[key]}</p>}
                          <p className="mt-0.5 truncate text-[12px] text-white/60">{label}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-5">
                    <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-white/50">{t("reportTypeMembership")}</p>
                    {allMems.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {allMems.map((m, i) => (
                          <span key={i} className={`rounded-full px-3 py-1 text-[13px] font-medium ${getMembershipBadgeStyle(i)}`}>
                            {tc(m, language as any)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[13px] text-white/40">{dash}</p>
                    )}
                    {r.currentStatuses.length > 0 && (
                      <>
                        <p className="mb-2 mt-4 text-[12px] font-semibold uppercase tracking-wider text-white/50">{t("statusColumn")}</p>
                        <div className="flex flex-wrap gap-2">
                          {r.currentStatuses.map((cs) => (
                            <span key={cs.id} className="rounded-full bg-white/10 px-3 py-1 text-[13px] font-medium text-white/80">
                              {tc(cs.label, language as any)}
                            </span>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  <dl className="mt-5 text-[14px]">
                    <div className="flex items-center justify-between gap-4 border-t border-white/10 py-2.5">
                      <dt className="text-white/55">{t("ageLabel")}</dt>
                      <dd className="font-semibold text-white">{r.age !== null ? `${r.age}${r.ageGroup ? ` · ${r.ageGroup}` : ""}` : dash}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 border-y border-white/10 py-2.5">
                      <dt className="text-white/55">{t("resPurok")}</dt>
                      <dd className="min-w-0 truncate text-right font-semibold text-white">{r.address || dash}</dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-6 max-sm:mt-2 grid grid-cols-1 gap-6 lg:mt-0">
                  {/* ── Left: profile card -- photo as the cover, details on frosted panels ── */}
                  <aside className="hidden">
                    {/* Cover photo, fading into the card (mask, so it works in light and dark) */}
                    <div
                      className="absolute inset-x-0 top-0 h-[430px] bg-[#123A38] max-sm:hidden"
                      style={{ WebkitMaskImage: "linear-gradient(to bottom, #000 82%, transparent 100%)", maskImage: "linear-gradient(to bottom, #000 82%, transparent 100%)" }}
                    >
                      {r.photo ? (
                        <img src={r.photo} alt="" className="h-full w-full object-cover object-[50%_14%]" />
                      ) : (
                        <div className="flex h-full w-full items-start justify-center pt-8">
                          <DefaultAvatar className="h-48 w-48" title={`${r.firstName} ${r.lastName}`} />
                        </div>
                      )}
                    </div>
                    {r.photo && (
                      <button
                        type="button"
                        onClick={() =>
                          setPhotoPreviewModal({
                            url: r.photo,
                            label: t("idPhotoFieldLabel"),
                            name: withSuffix(`${r.firstName} ${r.middleName} ${r.lastName}`.replace(/\s+/g, " "), r.suffix),
                            size: null,
                            editFor: r.id,
                          })
                        }
                        title={t("photoPreviewBtn")}
                        aria-label={t("photoPreviewBtn")}
                        className="group absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white backdrop-blur transition max-sm:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C0BC]"
                      >
                        <Eye className="h-5 w-5" />
                      </button>
                    )}
                    {!r.photo && r.deleted_at === null && (
                      <button
                        type="button"
                        onClick={() => startProfilePhotoEdit(r.id)}
                        title={t("addPhotoLabel")}
                        aria-label={t("addPhotoLabel")}
                        className="group absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white backdrop-blur transition max-sm:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#A3C0BC]"
                      >
                        <ImagePlus className="h-5 w-5" />
                      </button>
                    )}

                    <div className="relative z-10 space-y-3.5 px-5 pb-5 pt-[316px] max-sm:space-y-5 max-sm:px-0 max-sm:pb-2 max-sm:pt-2">
                      {/* Phones: a normal round photo instead of the big cover. Tap to preview (or to add one). */}
                      <button
                        type="button"
                        onClick={() => {
                          if (r.photo) setPhotoPreviewModal({ url: r.photo, label: t("idPhotoFieldLabel"), name: withSuffix(`${r.firstName} ${r.middleName} ${r.lastName}`.replace(/\s+/g, " "), r.suffix), size: null, editFor: r.id });
                          else if (r.deleted_at === null) startProfilePhotoEdit(r.id);
                        }}
                        aria-label={r.photo ? t("photoPreviewBtn") : t("addPhotoLabel")}
                        className="mx-auto hidden h-24 w-24 overflow-hidden rounded-full bg-[#123A38] max-sm:block"
                      >
                        {r.photo ? <img src={r.photo} alt="" className="h-full w-full object-cover" /> : <DefaultAvatar className="h-24 w-24" title={`${r.firstName} ${r.lastName}`} />}
                      </button>
                      {/* Name panel */}
                      <div className="profile-glass phone-flat rounded-2xl px-5 py-5 text-center">
                        <h2 className="break-words font-display text-2xl font-extrabold leading-tight text-white max-sm:font-sans max-sm:text-[20px] max-sm:font-semibold">
                          {withSuffix(`${r.firstName} ${r.middleName} ${r.lastName}`.replace(/\s+/g, " "), r.suffix)}
                        </h2>
                        <p className="mt-1 font-mono text-sm text-white/55">{r.id}</p>
                        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${
                              active ? "bg-[#A3C0BC]/15 text-[#A3C0BC]" : "bg-white/[0.08] text-white/55"
                            }`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#4FBEB0]" : "bg-white/30"}`} />
                            {active ? t("resActive") : t("resNotAMember")}
                          </span>
                          {r.barangayPosition && (
                            <span className="rounded-full bg-gold-400/15 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-gold-300">
                              {r.barangayPosition === "captain" ? t("positionCaptain") : t("positionSecretary")}
                            </span>
                          )}
                        </div>
                        <dl className="mt-4 text-sm">
                          <div className="flex items-center justify-between gap-3 border-t border-white/15 py-2.5">
                            <dt className="text-white/50">{t("ageLabel")}</dt>
                            <dd className="font-semibold text-white">{r.age !== null ? `${r.age}${r.ageGroup ? ` · ${r.ageGroup}` : ""}` : dash}</dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 border-t border-white/15 py-2.5">
                            <dt className="text-white/50">{t("resPurok")}</dt>
                            <dd className="min-w-0 truncate text-right font-semibold text-white">{r.address || dash}</dd>
                          </div>
                        </dl>
                      </div>

                      {/* Attendance */}
                      {(attendanceLoading || attendanceHistory.length > 0) && (
                        <div className="grid grid-cols-3 gap-2.5 max-sm:gap-0 max-sm:divide-x max-sm:divide-white/10 max-sm:border-y max-sm:border-white/10 max-sm:py-3">
                          {([
                            ["complete", t("statusComplete"), "bg-[#4FBEB0]"],
                            ["incomplete", t("statusIncomplete"), "bg-gold-400"],
                            ["missed", t("statusMissed"), "bg-red-400"],
                          ] as const).map(([key, label, bar]) => (
                            <div key={key} className="phone-flat min-w-0 rounded-2xl border border-white/20 bg-white/10 px-2 py-3 text-center backdrop-blur-xl">
                              {attendanceLoading ? <Skeleton className="mx-auto h-6 w-6" /> : <p className="text-2xl font-black leading-tight text-white">{attCounts[key]}</p>}
                              <p className="mt-0.5 truncate text-xs font-medium text-white/60">{label}</p>
                              <span className={`mx-auto mt-1.5 block h-1 w-8 rounded-full ${bar}`} />
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Membership + status chips */}
                      <div className="phone-flat rounded-2xl border border-white/20 bg-white/[0.06] p-4 backdrop-blur-xl">
                        <p className="mb-2.5 text-center text-xs font-bold uppercase tracking-wider text-white/50">{t("reportTypeMembership")}</p>
                        {allMems.length > 0 ? (
                          <div className="flex flex-wrap justify-center gap-2">
                            {allMems.map((m, i) => (
                              <span key={i} className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${getMembershipBadgeStyle(i)}`}>
                                {tc(m, language as any)}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-center text-sm text-white/40">{dash}</p>
                        )}
                        {r.currentStatuses.length > 0 && (
                          <>
                            <p className="mb-2.5 mt-4 border-t border-white/15 pt-4 text-center text-xs font-bold uppercase tracking-wider text-white/50">{t("statusColumn")}</p>
                            <div className="flex flex-wrap justify-center gap-2">
                              {r.currentStatuses.map((cs) => (
                                <span key={cs.id} className="rounded-full bg-[#A3C0BC]/10 px-3.5 py-1.5 text-sm font-medium text-[#A3C0BC]">
                                  {tc(cs.label, language as any)}
                                </span>
                              ))}
                            </div>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setShowQrPanel(true)}
                          className="profile-glass-btn budget-edit-flat inline-flex min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-5 py-3 text-[15px] font-bold"
                        >
                          <QrCode className="h-5 w-5" /> {t("resViewQr")}
                        </button>
                        {r.deleted_at === null && <ActionMenu items={residentMenuItems(r)} ariaLabel={t("moreActionsLabel")} className="profile-glass-btn budget-edit-flat h-12 w-12" />}
                      </div>
                    </div>
                  </aside>

                  {/* ── Right: details ── */}
                  <div className="min-w-0 space-y-6">
                    <div className="max-w-2xl max-sm:hidden">
                      <div className="gm-bar flex h-12 w-full items-center gap-3 rounded-full pl-4 pr-2 transition">
                        <Search className="h-5 w-5 shrink-0" />
                        <input
                          type="text"
                          value={attHistSearch}
                          onChange={(e) => setAttHistSearch(e.target.value)}
                          placeholder={t("searchProfilePlaceholder")}
                          aria-label={t("searchProfilePlaceholder")}
                          className="gm-input min-w-0 flex-1 bg-transparent text-[14px] font-normal focus:outline-none"
                        />
                        {attHistSearch && (
                          <button type="button" onClick={() => setAttHistSearch("")} aria-label={t("clearLabel")} className="gm-icon-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full">
                            <XIcon className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    <PhonePageSearch
                      value={attHistSearch}
                      onChange={setAttHistSearch}
                      placeholder={t("searchProfilePlaceholder")}
                      recentKey="staff-resident-profile"
                      resultCount={searching ? profileMatchCount : undefined}
                    />
                    {searching && (
                      <div className="flex items-center justify-between gap-3 text-sm text-white/60">
                        <p className="min-w-0 truncate">{t("profileResultsFor").replace("{n}", String(profileMatchCount)).replace("{q}", q)}</p>
                        <button type="button" onClick={() => setAttHistSearch("")} className="file-btn inline-flex shrink-0 items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold transition">{t("clearLabel")}</button>
                      </div>
                    )}
                    {searching && profileMatchCount === 0 && (
                      <p className="text-base italic text-white/40">{t("noProfileMatch").replace("{q}", q)}</p>
                    )}
                    {(!searching || shownIdentity.length + shownHome.length > 0) && (
                    <section className="phone-flat !p-0">
                      <h2 className="mb-5 border-b border-white/15 pb-3 text-sm font-bold uppercase tracking-wider text-white/80">
                        {t("resPersonalInfo")}
                      </h2>
                      <div className="space-y-7">
                        <InfoGroup title={t("resInfoIdentity")} rows={shownIdentity} />
                        <InfoGroup title={t("resInfoHome")} rows={shownHome} />
                      </div>
                    </section>
                    )}

                    {(!searching || attMatches.length > 0) && (
                    <section className="phone-flat !p-0">
                      <h2 className="mb-5 border-b border-white/15 pb-3 text-sm font-bold uppercase tracking-wider text-white/80">
                        {t("resAttendanceHistory")}
                      </h2>
                      {attendanceLoading ? (
                        <div className="space-y-2">
                          {Array.from({ length: 3 }).map((_, i) => (
                            <div key={i} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <Skeleton className="h-3.5 w-32" />
                                <Skeleton className="h-3 w-20" />
                              </div>
                              <Skeleton className="h-5 w-16 shrink-0 rounded-full" />
                            </div>
                          ))}
                        </div>
                      ) : attendanceHistory.length === 0 ? (
                        <p className="text-base italic text-white/40">{t("resNoAttendanceYet")}</p>
                      ) : searching && attMatches.length === 0 ? (
                        <p className="text-base italic text-white/40">{t("noAttendanceMatch")}</p>
                      ) : (
                        <div className="space-y-2">
                          {(searching ? attMatches : attendanceHistory.slice(0, 8)).map((a) => (
                            <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-5 py-3 text-base transition hover:bg-white/[0.05] max-sm:rounded-none max-sm:border-0 max-sm:border-b max-sm:bg-transparent max-sm:px-0 max-sm:py-2.5 max-sm:text-[14px]">
                              <div className="min-w-0">
                                <p className="truncate font-medium text-white">{a.isEventDeleted ? t("resDeletedEvent") : a.eventTitle}</p>
                                {a.eventDate && <p className="text-sm text-white/40">{formatDateShort(a.eventDate, locale)}</p>}
                              </div>
                              <span
                                className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12.5px] font-semibold ${
                                  String(a.status).toLowerCase() === "complete" ? "bg-[#A3C0BC]/15 text-[#A3C0BC]"
                                  : String(a.status).toLowerCase() === "incomplete" ? "bg-gold-400/15 text-gold-300"
                                  : "bg-red-500/15 text-red-400"
                                }`}
                              >
                                {attendanceStatusLabel(a.status)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                    )}
                  </div>
                </div>
                </div>
              </div>
            </div>

            {showQrPanel && (
              <Portal><div
                className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex flex-col items-center justify-center px-4 py-6 max-sm:px-8"
               
              >
                <div className="text-center max-w-2xl w-full" onClick={(e) => e.stopPropagation()}>
                  {/* Hi-res QR, off-screen, used only to paint the ID card */}
                  <div aria-hidden="true" style={{ position: "absolute", left: -99999, top: 0, pointerEvents: "none" }}>
                    <QRCodeCanvas ref={qrCanvasRef} value={qrPayload} size={720} level="H" bgColor="#ffffff" fgColor="#052e16" includeMargin={true} />
                  </div>
                  <div className="mb-6 flex justify-center">
                    {qrCardSides ? (
                      <div className="w-full" style={{ maxWidth: "min(42rem, calc((100vh - 170px) * 1.585))" }}>
                        {/* Turns to the back every 10s; click the card to flip it. */}
                        <IdCardFlip
                          frontUrl={qrCardSides.front}
                          backUrl={qrCardSides.back}
                          alt={`${r.firstName} ${r.lastName}`}
                          autoFlip
                          intervalMs={10000}
                          title={t("clickToFlip")}
                          className="w-full"
                        />
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl bg-white/5 animate-pulse" style={{ aspectRatio: "1011 / 638" }} />
                    )}
                  </div>
                                    <div className="flex items-center justify-center gap-3">
                    <button
                      onClick={() => setShowQrDownloadConfirm(true)}
                      className="group inline-flex min-w-[240px] max-sm:min-w-0 max-sm:flex-1 items-center justify-center gap-4 rounded-full border border-[#1E3A5F] bg-[#1E3A5F] btn-live-navy edit-flat-phone pl-6 pr-1.5 py-1.5 text-base font-semibold !text-white shadow-sm transition-all duration-300 ease-out hover:border-[#274A77] hover:bg-[#274A77] hover:shadow-md"
                    >
                      {t("downloadLabel")}
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 transition-colors duration-300 ease-out group-hover:bg-white/30">
                        <Download className="h-4 w-4 text-white" />
                      </span>
                    </button>
                    <button
                      onClick={() => setShowQrPanel(false)}
                      className="mono-phone rounded-full bg-[#3B5B8F] hover:bg-[#324F7E] text-white px-8 py-3 text-base font-bold transition-colors max-sm:flex-1 max-sm:border max-sm:px-4 max-sm:text-[14px] max-sm:font-semibold"
                      >
                      {t("closeLabel")}
                    </button>
                  </div>
                </div>
              </div></Portal>
            )}

            <ConfirmDialog
              open={showQrDownloadConfirm}
              icon={<QrCode className="h-6 w-6" />}
              title={t("resQrDownloadTitle")}
              body={t("resQrDownloadBody").replace("{name}", `${r.firstName} ${r.lastName}`)}
              cancelLabel={t("cancel")}
              confirmLabel={t("downloadLabel")}
              onCancel={() => setShowQrDownloadConfirm(false)}
              onConfirm={() => {
                setShowQrDownloadConfirm(false);
                if (!qrCardUrl) return;
                const link = document.createElement("a");
                link.href = qrCardUrl;
                link.download = `member-id-${r.id}.png`;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                setShowQrDownloadSuccess(true);
              }}
              z={70}
            />
            <StatusModal
              open={showQrDownloadSuccess}
              type="success"
              title={t("downloadSuccessTitle")}
              message={t("resQrDownloadedMsg")}
              okLabel={t("okLabel")}
              onClose={() => setShowQrDownloadSuccess(false)}
              z={70}
            />
          </>
          , document.body);
      })()}

      {/* ─── Add Page ─────────────────────────────────────────────────────────────
          Full-page take-over instead of a small centered dialog -- plain white
          background with a faded app logo watermarked at the bottom right, and
          bold underlined section headers in ink (#1A1A1A) rather than the usual
          sage caption pills, per the "register resident" layout redesign. Same
          fields, same handlers -- styling only. */}
      {showAddForm && createPortal(
        <>
        <SlideOutGhost />
        <div className="staff-drawer-backdrop bg-black/80 z-50" />
        <div className="resident-form-panel slide-over-in staff-drawer-panel drawer-phone-look fixed z-50 bg-[#0A0E1A] overflow-y-auto">
          <img
            src="/logo-removebg-preview.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none select-none fixed z-0 bottom-[-4rem] right-[-4rem] h-[28rem] w-[28rem] sm:h-[40rem] sm:w-[40rem] object-contain opacity-[0.06]"
          />

          <div className="relative z-10 mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 pb-0 pt-10 sm:px-12 sm:pt-14">
            <button
              type="button"
              onClick={handleCancelAdd}
              className="dash-tile self-start inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 hover:text-white transition mb-8 max-sm:mb-5 max-sm:h-10 max-sm:w-10 max-sm:min-h-0 max-sm:justify-center max-sm:gap-0 max-sm:!p-0"
              aria-label={t("cancel")}
            >
              <ChevronLeft className="h-4 w-4 max-sm:hidden" /><ArrowLeft className="hidden h-6 w-6 max-sm:block" aria-hidden="true" /><span className="max-sm:hidden">{t("cancel")}</span>
            </button>

            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white text-center tracking-tight">
              {t("addNewRecordTitle")}
            </h1>
            <p className="mt-3 text-base text-white/60 text-center max-w-md mx-auto font-normal max-sm:!font-light">
              {t("resAddFormIntro")}
            </p>

            <form onSubmit={handleAddResident} noValidate className="mt-10 flex flex-1 flex-col space-y-10">
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("resBasicInfo")}
                </h2>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(["firstName", "middleName", "lastName"] as const).map((field) => (
                      <div key={field}>
                        <label className="block text-base font-semibold text-white mb-1.5">
                          {rs(field === "firstName" ? t("firstNameRequiredLabel") : field === "middleName" ? t("middleNameLabel") : t("lastNameRequiredLabel"))}
                        </label>
                        <input
                          type="text"
                          required={field !== "middleName"}
                          value={newResident[field]}
                          onChange={(e) => setNewResident((p) => ({ ...p, [field]: capitalizeName(e.target.value) }))}
                          className={`w-full rounded-full border px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none ${
                            formErrors[field] ? "border-red-500" : "border-white/25"
                          }`}
                        />
                        {formErrors[field] && <p className="text-red-400 text-xs mt-1">{formErrors[field]}</p>}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("suffixLabel")}</label>
                      <SuffixSelect
                        value={newResident.suffix}
                        onChange={(suffix) => setNewResident((p) => ({ ...p, suffix }))}
                      />
                    </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{rs(t("roleRequiredLabel"))}</label>
                      <div
                        aria-readonly="true"
                        className="flex w-full items-center rounded-full border border-white/25 bg-white/10 px-5 py-3.5 text-base text-white"
                      >
                        <span>{t("residentOption")}</span>
                      </div>
                      {formErrors.role && <p className="text-red-400 text-xs mt-1">{formErrors.role}</p>}
                    </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{rs(t("contactNumberRequiredLabel"))}</label>
                      <input
                        type="text"
                        required
                        value={newResident.contactNumber}
                        onChange={(e) => setNewResident((p) => ({ ...p, contactNumber: formatContactNumber(e.target.value) }))}
                        className={`w-full rounded-full border px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none ${
                          formErrors.contactNumber ? "border-red-500" : "border-white/25"
                        }`}
                        placeholder="09XX-XXX-XXXX"
                        maxLength={13}
                      />
                      {newResident.contactNumber.length > 0 && !newResident.contactNumber.startsWith("09") && (
                        <p className="text-amber-400 text-xs mt-1">⚠ {t("numberMustStart09Warning")}</p>
                      )}
                      {formErrors.contactNumber && <p className="text-red-400 text-xs mt-1">{formErrors.contactNumber}</p>}
                    </div>
                  </div>

                  <BarangayPositionField
                    value={newResident.barangayPosition}
                    onChange={(v) => setNewResident((p) => ({ ...p, barangayPosition: v }))}
                    officials={officials}
                    t={t}
                  />

                  <PhotoField isEdit={false} />
                </div>
              </section>

              {/* Adviser recommendations: age profiling + household SMS notify */}
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("profileHouseholdLabel")}
                </h2>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("birthDateLabel")}</label>
                      <DatePicker
                        value={newResident.birthDate}
                        max={new Date().toISOString().split("T")[0]}
                        onChange={(iso) => setNewResident((p) => ({ ...p, birthDate: iso }))}
                        className="px-5 py-3.5"
                        dark
                      />
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("placeOfBirthLabel")} <span className="font-normal text-white/50">({t("optionalLabel")})</span></label>
                      <input
                        type="text"
                        value={newResident.placeOfBirth}
                        maxLength={100}
                        onChange={(e) => setNewResident((p) => ({ ...p, placeOfBirth: e.target.value }))}
                        placeholder={t("placeOfBirthPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("citizenshipLabel")} <span className="font-normal text-white/50">({t("optionalLabel")})</span></label>
                      <input
                        type="text"
                        value={newResident.citizenship}
                        maxLength={50}
                        onChange={(e) => setNewResident((p) => ({ ...p, citizenship: e.target.value }))}
                        placeholder={t("citizenshipPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                      />
                    </div>
                    {/* <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("addressPurokLabel")}</label>
                      <input
                        type="text"
                        value={newResident.address}
                        onChange={(e) => setNewResident((p) => ({ ...p, address: e.target.value }))}
                        placeholder={t("purokPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                      />
                    </div> */}

                <div>
                  <label className="block text-base font-semibold text-white mb-1.5">{t("addressPurokLabel")}</label>
                  <PurokSelect
                    value={newResident.address}
                    hasError={!!formErrors.address}
                    onChange={(purok) => {
                      setNewResident((p) => ({ ...p, address: purok }));
                      setFormErrors((p) => ({ ...p, address: "" }));
                    }}
                  />
                  {formErrors.address && <p className="text-red-400 text-xs mt-1">{formErrors.address}</p>}
                </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("civilStatusLabel")}</label>
                      <div className="relative">
                        <FormSelect
                          required
                          value={newResident.civilStatusId ?? ""}
                          onChange={(e) => {
                            setNewResident((p) => ({ ...p, civilStatusId: e.target.value ? Number(e.target.value) : null }));
                            setFormErrors((p) => ({ ...p, civilStatusId: "" }));
                          }}
                          className={`w-full appearance-none rounded-full border px-5 py-3.5 pr-11 text-base bg-white/10 font-sans add-field focus:outline-none ${
                            newResident.civilStatusId ? "text-white" : "text-white/50"
                          } ${formErrors.civilStatusId ? "border-red-500" : "border-white/25"}`}
                        >
                          <option value="" disabled hidden className="bg-[#0A0E1A] text-white">{t("selectOptionLabel")}</option>
                          {civilStatuses.map((cs) => (
                            <option key={cs.id} value={cs.id} className="bg-[#0A0E1A] text-white">{tc(cs.label, language as any)}</option>
                          ))}
                        </FormSelect>
                      </div>
                      {formErrors.civilStatusId && <p className="text-red-400 text-xs mt-1">{formErrors.civilStatusId}</p>}
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("genderLabel")}</label>
                      <div className="relative">
                        <FormSelect
                          required
                          value={newResident.gender}
                          onChange={(e) => {
                            setNewResident((p) => ({ ...p, gender: e.target.value }));
                            setFormErrors((p) => ({ ...p, gender: "" }));
                          }}
                          className={`w-full appearance-none rounded-full border px-5 py-3.5 pr-11 text-base bg-white/10 font-sans add-field focus:outline-none ${
                            newResident.gender ? "text-white" : "text-white/50"
                          } ${formErrors.gender ? "border-red-500" : "border-white/25"}`}
                        >
                          <option value="" disabled hidden className="bg-[#0A0E1A] text-white">{t("selectOptionLabel")}</option>
                          <option value="Male" className="bg-[#0A0E1A] text-white">{t("maleOption")}</option>
                          <option value="Female" className="bg-[#0A0E1A] text-white">{t("femaleOption")}</option>
                        </FormSelect>
                      </div>
                      {formErrors.gender && <p className="text-red-400 text-xs mt-1">{formErrors.gender}</p>}
                    </div>
                  </div>
                </div>
              </section>
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("statusClassLabel")}
                </h2>
                <CurrentStatusCheckboxes isEdit={false} />
              </section>

              <MembershipPicker isEdit={false} />

              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("resAccountAccess")}
                </h2>
                {renderAccountAccess(false)}
                <style>{`
                  .resident-password-field::-ms-reveal,
                  .resident-password-field::-ms-clear {
                    filter: invert(1);
                  }
                `}</style>
              </section>

              <div className="!mt-auto" />
              <div className="pt-6 pb-2">
                <button
                  type="submit"
                  disabled={!hasAddChanges}
                  className={`group w-full inline-flex items-center justify-center gap-3 rounded-full border pl-6 pr-2 py-2 text-base font-semibold uppercase tracking-wide shadow-sm transition-all duration-500 ease-out ${
                    hasAddChanges
                      ? "form-glass-btn text-white"
                      : "border-white/10 bg-white/[0.02] text-white/30 cursor-not-allowed"
                  }`}
                >
                  {t("saveRecordButton")}
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-500 ease-out ${
                      hasAddChanges ? "bg-white/20 group-hover:bg-white/30" : "bg-white/5"
                    }`}
                  >
                    <Save className={`h-5 w-5 ${hasAddChanges ? "text-white" : "text-white/20"}`} />
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </>,
        document.body
      )}

      {/* ─── Edit Page ────────────────────────────────────────────────────────────
          Same full-page take-over as the Add page above -- plain white
          background, faded logo watermark, ink (#1A1A1A) underlined section
          headers -- for a consistent Add/Edit experience. Same fields, same
          handlers -- styling only. */}
      {editRecord && editingResident && createPortal(
        <>
        <SlideOutGhost />
        <div className="staff-drawer-backdrop bg-black/80 z-50" />
        <div className="resident-form-panel slide-over-in staff-drawer-panel drawer-phone-look fixed z-50 bg-[#0A0E1A] overflow-y-auto">
          <img
            src="/logo-removebg-preview.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none select-none fixed z-0 bottom-[-4rem] right-[-4rem] h-[28rem] w-[28rem] sm:h-[40rem] sm:w-[40rem] object-contain opacity-[0.06]"
          />

          <div className="relative z-10 mx-auto flex min-h-full w-full max-w-5xl flex-col px-6 pb-0 pt-10 sm:px-12 sm:pt-14">
            <button
              type="button"
              onClick={handleCancelEdit}
              className="dash-tile self-start inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-white/80 hover:text-white transition mb-8 max-sm:mb-5 max-sm:h-10 max-sm:w-10 max-sm:min-h-0 max-sm:justify-center max-sm:gap-0 max-sm:!p-0"
              aria-label={t("cancel")}
            >
              <ChevronLeft className="h-4 w-4 max-sm:hidden" /><ArrowLeft className="hidden h-6 w-6 max-sm:block" aria-hidden="true" /><span className="max-sm:hidden">{t("cancel")}</span>
            </button>

            <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-white text-center tracking-tight">
              {t("editRecordTitle")}
            </h1>
            <p className="mt-3 text-base text-white/60 text-center max-w-md mx-auto">
              {t("resEditFormIntro")}
            </p>

            {editingResident.deleted_at !== null && (
              <div className="mt-6 rounded-xl border border-red-500/25 bg-red-500/10 text-red-400 px-4 py-2.5 text-sm text-center">
                ⚠️ {t("recordDeletedEditingDisabled")}
              </div>
            )}

            <form
              onSubmit={handleUpdateResident}
              noValidate
              className="mt-10 flex flex-1 flex-col space-y-10"
              style={{
                pointerEvents: editingResident.deleted_at !== null ? "none" : "auto",
                opacity: editingResident.deleted_at !== null ? 0.6 : 1,
              }}
            >
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("resBasicInfo")}
                </h2>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {(["firstName", "middleName", "lastName"] as const).map((field) => (
                      <div key={field}>
                        <label className="block text-base font-semibold text-white mb-1.5">
                          {rs(field === "firstName" ? t("firstNameRequiredLabel") : field === "middleName" ? t("middleNameLabel") : t("lastNameRequiredLabel"))}
                        </label>
                        <input
                          type="text"
                          required={field !== "middleName"}
                          value={editingResident[field]}
                          onChange={(e) =>
                            setEditingResident((p) => p ? { ...p, [field]: capitalizeName(e.target.value) } : p)
                          }
                          className={`w-full rounded-full border px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70 ${
                            formErrors[field] ? "border-red-500" : "border-white/25"
                          }`}
                        />
                        {formErrors[field] && <p className="text-red-400 text-xs mt-1">{formErrors[field]}</p>}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("suffixLabel")}</label>
                      <SuffixSelect
                        value={editingResident.suffix}
                        onChange={(suffix) => setEditingResident((p) => p ? { ...p, suffix } : p)}
                      />
                    </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{rs(t("roleRequiredLabel"))}</label>
                      <div className="relative">
                        <FormSelect
                          required
                          value={editingResident.role}
                          disabled={!canEditRole}
                          onChange={(e) => setEditingResident((p) => p ? { ...p, role: e.target.value } : p)}
                          className={`w-full appearance-none rounded-full border px-5 py-3.5 pr-11 text-base bg-white/10 text-white font-sans focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70 ${
                            formErrors.role ? "border-red-500" : "border-white/25"
                          }`}
                        >
                          <option value="Resident" className="bg-[#0A0E1A] text-white">{t("residentOption")}</option>
                          {(editingResident.role === "Staff" || canEditRole) && (
                            <option value="Staff" disabled={editingResident.role !== "Staff" && !editOriginalHasAccount} className="bg-[#0A0E1A] text-white">
                              {t("staffOption")}{editingResident.role !== "Staff" && !editOriginalHasAccount ? ` (${t("secNeedsAccountShort")})` : ""}
                            </option>
                          )}
                        </FormSelect>
                      </div>
                      <p className="mt-1.5 text-xs text-white/45">
                        {!isHeadStaff ? t("secRoleLockedNote") : editIsSelf ? t("secRoleSelfNote") : !editOriginalHasAccount && editOriginalRole !== "Staff" ? t("secRoleNeedsAccountNote") : t("secRoleHeadNote")}
                      </p>
                      {formErrors.role && <p className="text-red-400 text-xs mt-1">{formErrors.role}</p>}
                    </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{rs(t("contactNumberRequiredLabel"))}</label>
                      <input
                        type="text"
                        required
                        value={editingResident.contactNumber}
                        onChange={(e) =>
                          setEditingResident((p) => p ? { ...p, contactNumber: formatContactNumber(e.target.value) } : p)
                        }
                        className={`w-full rounded-full border px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70 ${
                          formErrors.contactNumber ? "border-red-500" : "border-white/25"
                        }`}
                        placeholder="09XX-XXX-XXXX"
                        maxLength={13}
                      />
                      {editingResident.contactNumber.length > 0 && !editingResident.contactNumber.startsWith("09") && (
                        <p className="text-amber-400 text-xs mt-1">⚠ {t("numberMustStart09Warning")}</p>
                      )}
                      {formErrors.contactNumber && <p className="text-red-400 text-xs mt-1">{formErrors.contactNumber}</p>}
                    </div>
                  </div>

                  <BarangayPositionField
                    value={editingResident.barangayPosition}
                    onChange={(v) => setEditingResident((p) => p ? { ...p, barangayPosition: v } : p)}
                    officials={officials}
                    selfId={editingResident.real_id}
                    t={t}
                  />

                  <PhotoField isEdit={true} />
                </div>
              </section>

              {/* Adviser recommendations: age profiling + household SMS notify */}
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("profileHouseholdLabel")}
                </h2>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("birthDateLabel")}</label>
                      <DatePicker
                        value={editingResident.birthDate}
                        max={new Date().toISOString().split("T")[0]}
                        onChange={(iso) => setEditingResident((p) => p ? { ...p, birthDate: iso } : p)}
                        className="px-5 py-3.5"
                        dark
                      />
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("placeOfBirthLabel")} <span className="font-normal text-white/50">({t("optionalLabel")})</span></label>
                      <input
                        type="text"
                        value={editingResident.placeOfBirth}
                        maxLength={100}
                        onChange={(e) => setEditingResident((p) => p ? { ...p, placeOfBirth: e.target.value } : p)}
                        placeholder={t("placeOfBirthPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("citizenshipLabel")} <span className="font-normal text-white/50">({t("optionalLabel")})</span></label>
                      <input
                        type="text"
                        value={editingResident.citizenship}
                        maxLength={50}
                        onChange={(e) => setEditingResident((p) => p ? { ...p, citizenship: e.target.value } : p)}
                        placeholder={t("citizenshipPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 add-field focus:outline-none"
                      />
                    </div>

                    {/* <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("addressPurokLabel")}</label>
                      <input
                        type="text"
                        value={editingResident.address}
                        onChange={(e) => setEditingResident((p) => p ? { ...p, address: e.target.value } : p)}
                        placeholder={t("purokPlaceholder")}
                        className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70"
                      />
                    </div> */}

                  
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("addressPurokLabel")}</label>
                      <PurokSelect
                        value={editingResident.address}
                        hasError={!!formErrors.address}
                        onChange={(purok) => {
                          setEditingResident((p) => (p ? { ...p, address: purok } : p));
                          setFormErrors((p) => ({ ...p, address: "" }));
                        }}
                      />
                      {formErrors.address && <p className="text-red-400 text-xs mt-1">{formErrors.address}</p>}
                    </div>

                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("civilStatusLabel")}</label>
                      <div className="relative">
                        <FormSelect
                          value={editingResident.civilStatusId ?? ""}
                          onChange={(e) => setEditingResident((p) => p ? { ...p, civilStatusId: e.target.value ? Number(e.target.value) : null } : p)}
                          className="w-full appearance-none rounded-full border border-white/25 px-5 py-3.5 pr-11 text-base bg-white/10 text-white font-sans focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70"
                        >
                          <option value="" disabled hidden className="bg-[#0A0E1A] text-white">{t("selectOptionLabel")}</option>
                          {civilStatuses.map((cs) => (
                            <option key={cs.id} value={cs.id} className="bg-[#0A0E1A] text-white">{cs.label}</option>
                          ))}
                        </FormSelect>
                      </div>
                    </div>
                    <div>
                      <label className="block text-base font-semibold text-white mb-1.5">{t("genderLabel")}</label>
                      <div className="relative">
                        <FormSelect
                          value={editingResident.gender}
                          onChange={(e) => setEditingResident((p) => p ? { ...p, gender: e.target.value } : p)}
                          className="w-full appearance-none rounded-full border border-white/25 px-5 py-3.5 pr-11 text-base bg-white/10 text-white font-sans focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70"
                        >
                          <option value="" disabled hidden className="bg-[#0A0E1A] text-white">{t("selectOptionLabel")}</option>
                          <option value="Male" className="bg-[#0A0E1A] text-white">{t("maleOption")}</option>
                          <option value="Female" className="bg-[#0A0E1A] text-white">{t("femaleOption")}</option>
                        </FormSelect>
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="block text-base font-semibold text-white mb-1.5">{t("householdCodeLabel")}</label>
                    <SearchableSelect
                      options={householdOptions.map((h) => ({
                        value: String(h.id),
                        label: h.code,
                        hint: h.address ? `(${h.address})` : undefined,
                      }))}
                      onSelect={(value) => setEditingResident((p) => p ? { ...p, householdId: Number(value), isHouseholdHead: false } : p)}
                      placeholder={t("householdCodePlaceholder")}
                      noResultsLabel={t("householdLinkNoResults")}
                      footerLabel={t("resAddNewHousehold")}
                      onFooterClick={() => setShowAddHousehold({ isEdit: true })}
                      dark
                    />
                    <p className="mt-1 text-sm text-white/60">{t("manageHouseholdHint")}</p>
                    {editingResident.householdId && (() => {
                      const picked = householdOptions.find((h) => h.id === editingResident.householdId);
                      return (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#A3C0BC]/10 text-[#A3C0BC] text-xs font-medium px-3 py-1">
                          🏠 {picked?.code ?? `#${editingResident.householdId}`}
                          <button
                            type="button"
                            onClick={() => setEditingResident((p) => p ? { ...p, householdId: null, isHouseholdHead: false } : p)}
                            className="ml-1 text-[#A3C0BC]/70 "
                          >
                            ×
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                  <label className={`flex items-center gap-2 text-base ${editingResident.householdId && !editFormExistingHead ? "cursor-pointer" : "cursor-not-allowed"}`}>
                    <input
                      type="checkbox"
                      checked={editingResident.isHouseholdHead}
                      disabled={!editingResident.householdId || !!editFormExistingHead}
                      onChange={(e) => setEditingResident((p) => p ? { ...p, isHouseholdHead: e.target.checked } : p)}
                      className="w-5 h-5 text-[#A3C0BC] disabled:opacity-40"
                    />
                    <span className={`font-medium ${editingResident.householdId && !editFormExistingHead ? "text-white" : "text-white/60"}`}>{t("headOfHouseholdCheckboxLabel")}</span>
                    <span className="text-white/60">
                      {!editingResident.householdId
                        ? t("householdHeadDisabledHint")
                        : editFormExistingHead
                        ? t("householdHeadTakenHint")
                        : t("receivesEventSmsNote")}
                    </span>
                  </label>
                  {editFormExistingHead && (
                    <p className="text-xs text-gold-300 bg-gold-500/10 border border-gold-500/25 rounded-full px-3 py-1.5">
                      ⚠️ {t("currentHeadLabel")}: <span className="font-medium">{[editFormExistingHead.firstName, editFormExistingHead.lastName].filter(Boolean).join(" ")}</span> · {t("uncheckHeadFirstNote")}
                    </p>
                  )}
                </div>
              </section>
              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("statusClassLabel")}
                </h2>
                <CurrentStatusCheckboxes isEdit={true} />
              </section>

              <MembershipPicker isEdit={true} />

              <section>
                <h2 className="text-base font-bold uppercase tracking-wider text-white pb-3 border-b-2 border-white/40 mb-6">
                  {t("resAccountAccess")}
                </h2>
                {renderAccountAccess(true)}
                {/* Edge/IE draw their own native reveal-password eye inside
                    the field itself; it renders dark and is nearly invisible
                    against our dark navy inputs, so invert it to white. */}
                <style>{`
                  .resident-password-field::-ms-reveal,
                  .resident-password-field::-ms-clear {
                    filter: invert(1);
                  }
                `}</style>
              </section>

              <div className="!mt-auto" />
              <div className="pt-6 pb-2">
                <button
                  type="submit"
                  disabled={!hasEditChanges || editingResident.deleted_at !== null}
                  className={`group w-full inline-flex items-center justify-center gap-3 rounded-full border pl-6 pr-2 py-2 text-base font-semibold uppercase tracking-wide shadow-sm transition-all duration-500 ease-out ${
                    hasEditChanges && editingResident.deleted_at === null
                      ? "form-glass-btn text-white"
                      : "border-white/10 bg-white/[0.02] text-white/30 cursor-not-allowed"
                  }`}
                >
                  {t("updateRecordButton")}
                  <span
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-500 ease-out ${
                      hasEditChanges && editingResident.deleted_at === null ? "bg-white/20 group-hover:bg-white/30" : "bg-white/5"
                    }`}
                  >
                    <Save className={`h-5 w-5 ${hasEditChanges && editingResident.deleted_at === null ? "text-white" : "text-white/20"}`} />
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
        </>,
        document.body
      )}

      {/* ─── ID Photo preview popup ───────────────────────────────────────────── */}
      <PhotoViewer
        url={photoPreviewModal?.url ?? null}
        name={photoPreviewModal?.name ?? ""}
        label={photoPreviewModal?.label}
        meta={photoPreviewModal?.size != null ? `${(photoPreviewModal.size / (1024 * 1024)).toFixed(2)} MB` : undefined}
        onEdit={
          photoPreviewModal?.editFor && residentsData.find((x) => x.id === photoPreviewModal.editFor)?.deleted_at === null
            ? () => startProfilePhotoEdit(photoPreviewModal.editFor as string)
            : undefined
        }
        onSelect={() => {}}
        onClose={() => setPhotoPreviewModal(null)}
      />
      <input ref={profilePhotoInput} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" onChange={onProfilePhotoPicked} className="hidden" />
      <ConfirmDialog
        open={!!pendingPhoto}
        icon={pendingPhoto ? <img src={pendingPhoto.preview} alt="" className="h-28 w-28 rounded-2xl border border-white/15 object-cover" /> : <ImagePlus size={32} />}
        title={t("changePhotoTitle")}
        body={t("changePhotoBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={savingPhoto ? t("changePhotoSavingLabel") : t("changePhotoConfirm")}
        onCancel={() => { if (!savingPhoto) setPendingPhoto(null); }}
        onConfirm={savePendingPhoto}
        z={110}
      />
      <StatusModal open={photoStatus === "success"} type="success" title={t("changePhotoSuccessTitle")} message={t("changePhotoSuccessMessage")} okLabel={t("okLabel")} onClose={() => setPhotoStatus(null)} z={110} />
      <StatusModal open={photoStatus === "error"} type="error" title={t("errorTitle")} message={t("changePhotoFailedMessage")} okLabel={t("okLabel")} onClose={() => setPhotoStatus(null)} z={110} />

      {/* ─── Validation / save-error popup (replaces the old inline red banner) ── */}
      <StatusModal open={!!apiError} type="error" title={apiErrorTitle || t("errorTitle")} message={apiError || ""} okLabel={t("okLabel")} onClose={() => setApiError(null)} />

      <ConfirmDialog
        open={showAddConfirm}
        icon={<Plus size={32} />}
        title={t("confirmAddResidentTitle")}
        body={t("confirmAddResidentBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesAdd")}
        onCancel={() => setShowAddConfirm(false)}
        onConfirm={performAddResident}
        z={60}
      />

      <PasswordConfirmDialog
        open={askRolePw}
        title={t("secChangeRoleTitle")}
        body={editingResident ? (editingResident.role === "Staff" ? t("secChangeRoleToStaff") : t("secChangeRoleToResident")) : undefined}
        confirmLabel={t("secConfirmRoleChange")}
        tone={editingResident?.role === "Staff" ? "brand" : "danger"}
        requireOtp={editingResident?.role !== "Staff"}
        twoFactorOn={myTwoFactorOn}
        onConfirm={applyRoleChange}
        onClose={() => setAskRolePw(false)}
      />
      <ConfirmDialog
        open={showEditConfirm}
        icon={<Pencil size={32} />}
        title={t("confirmUpdateResidentTitle")}
        body={t("confirmUpdateResidentBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setShowEditConfirm(false)}
        onConfirm={performUpdateResident}
        z={60}
      />

      {/* ─── Delete Confirm Modal ─────────────────────────────────────────────── */}
      {showAddHousehold && (
        // Dark-navy card, same as the delete-confirm dialog just below and
        // every other popup in this view -- this one was still the old
        // light "paper" card (bg-white, sage button) left over from before
        // the page moved to the dark theme.
        <Portal><div
          className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[60] px-4"
         
        >
          <div
            className="bg-[#0A0E1A] border border-white/10 rounded-[30px] w-full max-w-xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">{t("resAddNewHousehold")}</h3>
              <button
                onClick={() => !addHouseholdSaving && setShowAddHousehold(false)}
                className="shrink-0 text-white/50 hover:text-white"
              >
                <XIcon size={26} />
              </button>
            </div>
            <p className="text-sm text-white/50 mb-5">
              {t("resHouseholdAutoNote")}
            </p>

            <div className="space-y-4">
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">
                  {t("addressPurokLabel")} <span className="text-white/40 font-normal">({t("optionalLabel")})</span>
                </label>
                <input
                  type="text"
                  value={newHouseholdAddress}
                  onChange={(e) => setNewHouseholdAddress(e.target.value)}
                  placeholder={t("purokPlaceholder")}
                  className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                />
              </div>
              <div>
                <label className="block text-base font-semibold text-white mb-1.5">
                  {t("contactNumberLabel")} <span className="text-white/40 font-normal">({t("optionalLabel")})</span>
                </label>
                <input
                  type="text"
                  value={newHouseholdContact}
                  onChange={(e) => setNewHouseholdContact(formatContactNumber(e.target.value))}
                  placeholder="09XX-XXX-XXXX"
                  maxLength={13}
                  className="w-full rounded-full border border-white/25 px-5 py-3.5 text-base bg-white/10 text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                />
              </div>
              {addHouseholdError && <p className="text-red-400 text-xs">{addHouseholdError}</p>}
            </div>

            <div className="flex justify-end gap-3 pt-5">
              <button
                type="button"
                onClick={() => setShowAddHousehold(false)}
                disabled={addHouseholdSaving}
                className="px-5 py-2.5 rounded-full border border-white/15 text-white hover:bg-white/10 transition disabled:opacity-50"
              >
                {t("cancel")}
              </button>
              <SaveButton size="sm" type="button" onClick={submitNewHousehold} active={!(addHouseholdSaving || (!newHouseholdAddress.trim() && !newHouseholdContact.trim()))}>{addHouseholdSaving ? t("resCreating") : t("resCreateHousehold")}</SaveButton>
            </div>
          </div>
        </div></Portal>
      )}

      <ArchiveReasonDialog
        open={!!deleteRecord}
        mode="archive"
        module="resident"
        busy={archivingResident}
        subject={(() => { const r = residentsData.find((x) => x.id === deleteRecord); return r ? [r.firstName, r.lastName].filter(Boolean).join(" ") : ""; })()}
        z={10000}
        onCancel={() => setDeleteRecord(null)}
        onConfirm={handleDeleteResident}
      />

      {exportDialog && (
        <Portal><div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm">
          <div
            className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[30px] border border-white/10 bg-[#0A0E1A] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-white/10 px-7 py-5">
              <div className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#A3C0BC]/15 text-[#A3C0BC]">
                  {exportDialog === "excel" ? <FileSpreadsheet className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
                </span>
                <div>
                  <h3 className="text-2xl font-black text-white">{t("resExportDialogTitle").replace("{format}", exportDialog === "excel" ? "Excel" : "PDF")}</h3>
                  <p className="mt-0.5 text-[15px] text-white/50">{t("residentsMasterList")} · {t("resExportDialogSubtitle")}</p>
                </div>
              </div>
              <button type="button" onClick={() => setExportDialog(null)} disabled={!!exporting} aria-label={t("closeLabel")} className="shrink-0 text-white/50 hover:text-white">
                <XIcon size={26} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-7 overflow-y-auto px-7 py-6">
              {/* Residents to include */}
              <div>
                <p className="text-[15px] font-bold uppercase tracking-wide text-white/80">{t("resExportRecords")}</p>
                <p className="mt-0.5 mb-3 text-[13px] text-white/40">{t("resRecordsCount").replace("{n}", String(exportResidentList.length))}</p>
                <div className="inline-flex flex-wrap rounded-full border border-white/10 bg-white/[0.04] p-1">
                  {([
                    { key: "all", label: t("allRecordsOption") },
                    { key: "members", label: t("resExportScopeMembers") },
                    { key: "not-members", label: t("resNotYetMembers") },
                  ] as { key: ExportScope; label: string }[]).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setExportScope(opt.key)}
                      className={`rounded-full px-5 py-2 text-[14px] font-semibold transition ${exportScope === opt.key ? "bg-[#3B5B8F] text-white shadow-sm" : "text-white/55 hover:text-white"}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {(residentSearch.trim() || extraFilterCount > 0) && (
                  <button
                    type="button"
                    onClick={() => setExportApplySearch((v) => !v)}
                    aria-pressed={exportApplySearch}
                    className={`mt-3 flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${exportApplySearch ? "border-[#A3C0BC]/50 bg-[#A3C0BC]/[0.07]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"}`}
                  >
                    <ExportBox checked={exportApplySearch} />
                    <span className="text-[15px] font-semibold text-white">{t("resExportApplyFilters")}</span>
                  </button>
                )}
              </div>

              {/* Columns */}
              <div className="border-t border-white/10 pt-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[15px] font-bold uppercase tracking-wide text-white/80">{t("resExportColumns")}</p>
                    <p className="mt-0.5 text-[13px] text-white/40">{t("resExportColsSelected").replace("{n}", String(exportCols.length)).replace("{total}", String(RESIDENT_EXPORT_COLUMNS.length))}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={exportPresetBtn} onClick={() => setExportCols(RESIDENT_EXPORT_COLUMNS.map((c) => c.key))}>{t("resExportSelectAll")}</button>
                    <button type="button" className={exportPresetBtn} onClick={() => setExportCols([])}>{t("resExportClearAll")}</button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {RESIDENT_EXPORT_COLUMNS.map((c) => {
                    const on = exportCols.includes(c.key);
                    return (
                      <button
                        key={c.key}
                        type="button"
                        onClick={() => toggleExportCol(c.key)}
                        aria-pressed={on}
                        className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${on ? "border-[#A3C0BC]/50 bg-[#A3C0BC]/[0.07]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"}`}
                      >
                        <span className="mt-0.5"><ExportBox checked={on} /></span>
                        <span className="min-w-0">
                          <span className="block text-[15px] font-semibold text-white">{t(EXPORT_COLUMN_LABEL_KEYS[c.key])}</span>
                          <span className="mt-0.5 block text-[13px] leading-snug text-white/45">{t(`resColDesc_${c.key}`)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Other options */}
              <div className="border-t border-white/10 pt-6">
                <p className="mb-3 text-[15px] font-bold uppercase tracking-wide text-white/80">{t("resExportOther")}</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setExportMessage((v) => !v)}
                    aria-pressed={exportMessage}
                    className={`flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${exportMessage ? "border-[#A3C0BC]/50 bg-[#A3C0BC]/[0.07]" : "border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]"}`}
                  >
                    <span className="mt-0.5"><ExportBox checked={exportMessage} /></span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-white">{t("resExportIncludeMessage")}</span>
                      <span className="mt-0.5 block text-[13px] leading-snug text-white/45">{t("resExportIncludeMessageHint")}</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-white/10 px-7 py-4">
              <p className="inline-flex items-center gap-1.5 text-[14px] text-white/45">
                {exportCols.length < MIN_EXPORT_COLUMNS ? (
                  <span className="text-amber-300">{t("resExportMinColumns").replace("{n}", String(MIN_EXPORT_COLUMNS))}</span>
                ) : (
                  <><ListChecks className="h-3.5 w-3.5" />{t("resExportColsSelected").replace("{n}", String(exportCols.length)).replace("{total}", String(RESIDENT_EXPORT_COLUMNS.length))}</>
                )}
              </p>
              <div className="flex gap-3">
                <button type="button" onClick={() => setExportDialog(null)} disabled={!!exporting} className="rounded-full border border-white/15 px-6 py-2.5 text-[15px] font-semibold text-white transition hover:bg-white/10">
                  {t("cancelLabel")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmExport(true)}
                  disabled={!!exporting || exportCols.length < MIN_EXPORT_COLUMNS}
                  className="inline-flex items-center gap-2 rounded-full bg-[#3B5B8F] px-6 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#324F7E] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Download className="h-4 w-4" />
                  {exporting ? t("resExporting") : t("resExportDownload")}
                </button>
              </div>
            </div>
          </div>
        </div></Portal>
      )}
      <ConfirmDialog
        open={confirmExport && exportDialog !== null}
        icon={exportDialog === "pdf" ? <FileText className="h-9 w-9" /> : <FileSpreadsheet className="h-9 w-9" />}
        title={t("confirmDownloadResidentsTitle")}
        body={exportDialog === "pdf" ? t("confirmDownloadResidentsBodyPdf") : t("confirmDownloadResidentsBodyExcel")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("downloadLabel")}
        z={90}
        onCancel={() => setConfirmExport(false)}
        onConfirm={() => {
          setConfirmExport(false);
          handleExport();
        }}
      />
      <StatusModal open={exportSuccess !== null} type="success" title={t("successTitle")} message={exportSuccess === "pdf" ? t("resExportSuccessPdf") : t("resExportSuccessExcel")} okLabel={t("okLabel")} onClose={() => setExportSuccess(null)} />
      <StatusModal open={showDeleteSuccess} type="success" title={t("successTitle")} message={t("residentDeletedSuccess")} okLabel={t("okLabel")} onClose={() => setShowDeleteSuccess(false)} />
      <StatusModal open={showUpdateSuccess} type="success" title={t("successTitle")} message={t("recordUpdatedSuccess")} okLabel={t("okLabel")} onClose={() => setShowUpdateSuccess(false)} />
      {addAccountFor && (() => {
        const rec = residentsData.find((x) => x.id === addAccountFor);
        if (!rec) return null;
        const fullName = withSuffix(`${rec.firstName} ${rec.middleName} ${rec.lastName}`.replace(/\s+/g, " "), rec.suffix);
        const steps = [t("acctCreateStep1"), t("acctCreateStep2"), t("acctCreateStep3")];
        return (
          <Portal>
            <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm">
              <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-[28px] border border-white/10 bg-[#0A0E1A] p-7 shadow-2xl sm:p-8" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#A3C0BC]/15 text-[#A3C0BC]">
                      <UserPlus className="h-5 w-5" />
                    </span>
                    <div>
                      <h2 className="font-display text-xl font-extrabold tracking-tight text-white sm:text-2xl">{t("acctCreateTitle")}</h2>
                      <p className="text-sm text-white/55">{t("acctCreateSub")}</p>
                    </div>
                  </div>
                  <button onClick={() => !addAccountBusy && setAddAccountFor(null)} aria-label={t("closeLabel")} className="shrink-0 text-white/50 hover:text-white">
                    <XIcon size={24} />
                  </button>
                </div>

                <div className="mt-6 flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-full border border-white/10 bg-[#123A38]">
                    {rec.photo ? <img src={rec.photo} alt="" className="h-full w-full object-cover" /> : <DefaultAvatar className="h-14 w-14" title={fullName} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-bold text-white">{fullName}</p>
                    <p className="mt-0.5 text-sm text-white/50">
                      {t("usernameLabel")}: <span className="font-mono font-semibold text-[#A3C0BC]">{rec.id}</span>
                    </p>
                  </div>
                </div>

                <p className="mt-6 text-xs font-bold uppercase tracking-wider text-white/45">{t("acctCreateHow")}</p>
                <ol className="mt-3 space-y-3">
                  {steps.map((txt, i) => (
                    <li key={i} className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold text-white">{i + 1}</span>
                      <span className="text-[15px] leading-snug text-white/80">{txt}</span>
                    </li>
                  ))}
                </ol>

                <div className="mt-6 flex gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                  <p className="text-sm text-amber-200">{t("acctCreateIdCheck")}</p>
                </div>

                <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    disabled={addAccountBusy}
                    onClick={() => setAddAccountFor(null)}
                    className="rounded-full border border-white/20 px-6 py-3 text-base font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={addAccountBusy}
                    onClick={performAddAccount}
                    className="group inline-flex items-center justify-center gap-3 rounded-full form-glass-btn py-1.5 pl-6 pr-1.5 text-base font-semibold text-white shadow-sm disabled:pointer-events-none disabled:opacity-60"
                  >
                    {addAccountBusy ? t("acctCreating") : t("acctCreateBtn")}
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/20 transition-colors duration-500 ease-out group-hover:bg-white/30">
                      <KeyRound className="h-4 w-4 text-white" />
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </Portal>
        );
      })()}
      {activationSlip && <ActivationSlipModal slip={activationSlip} onClose={() => setActivationSlip(null)} />}
      {(() => {
        const rec = quickAdd ? residentsData.find((x) => x.id === quickAdd.id) : null;
        const isStatus = quickAdd?.kind === "status";
        const options = !rec
          ? []
          : isStatus
          ? currentStatuses.filter((c) => !(rec.currentStatusIds ?? []).includes(c.id)).sort((x, y) => x.label.localeCompare(y.label)).map((c) => ({ id: c.id, label: c.label }))
          : availableMemberships.filter((m) => !membershipListFor(rec).includes(m.name)).sort((x, y) => x.name.localeCompare(y.name)).map((m) => ({ id: m.id, label: m.name }));
        return (
          <ConfirmDialog
            open={!!quickAdd && !!rec}
            icon={isStatus ? <ListChecks size={32} /> : <Users size={32} />}
            title={isStatus ? t("addStatusLabel") : t("addMembership")}
            body={
              options.length === 0 ? (
                <p className="italic">{isStatus ? t("quickAddNoStatuses") : t("quickAddNoMemberships")}</p>
              ) : (
                <div>
                  <p className="mb-4">{isStatus ? t("quickAddStatusBody") : t("quickAddMembershipBody")}</p>
                  <div className="flex max-h-60 flex-wrap justify-center gap-2 overflow-y-auto" role="group">
                    {options.map((o) => {
                      const on = quickAddIds.includes(o.id);
                      return (
                        <button
                          key={o.id}
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          onClick={() => toggleQuickAdd(o.id)}
                          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                            on ? "bg-[#A3C0BC]/20 text-[#A3C0BC]" : "bg-white/10 text-white"
                          }`}
                        >
                          {on && <Check className="h-3.5 w-3.5" />}
                          {tc(o.label, language as any)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            }
            cancelLabel={t("cancelLabel")}
            confirmLabel={quickAddBusy ? t("savingLabel") : t("quickAddConfirm")}
            confirmDisabled={quickAddIds.length === 0 || quickAddBusy}
            closeWithX
            confirmClassName="bg-[#3B5B8F] hover:bg-[#324F7E] !text-white"
            onCancel={() => { if (!quickAddBusy) setQuickAdd(null); }}
            onConfirm={performQuickAdd}
          />
        );
      })()}
      <ConfirmDialog
        open={slipConfirmFor !== null}
        icon={<KeyRound size={32} />}
        title={t("actPrintNewTitle")}
        body={t("actPrintNewBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("actSlipPrint")}
        confirmClassName="bg-[#3B5B8F] hover:bg-[#324F7E] !text-white"
        onCancel={() => setSlipConfirmFor(null)}
        onConfirm={performPrintNewSlip}
      />
      <StatusModal open={showAddSuccess} type="success" title={t("successTitle")} message={t("residentAddedSuccess")} okLabel={t("okLabel")} onClose={() => setShowAddSuccess(false)} />
      <StatusModal
        open={showRoleChangedModal}
        type="success"
        title={t("roleUpdatedTitle")}
        message={t("roleChangedToResidentMessage")}
        okLabel={t("okLabel")}
        onClose={() => {
          setShowRoleChangedModal(false);
          window.location.href = "/login";
        }}
      />

      {/* Restoring an archived resident happens on the Archive page. */}

      {/* ─── Cancel Unsaved Changes Confirm Modal ─────────────────────────────── */}
      {showCancelConfirm && (
        <Portal><div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[90] px-4">
          <div className="bg-[#0A0E1A] border border-white/10 rounded-[30px] w-full max-w-md p-6 shadow-2xl text-center max-h-[85vh] overflow-y-auto">
            <div className="mb-3 text-gold-300 flex justify-center"><AlertTriangle size={40} /></div>
            <h3 className="text-xl font-bold text-gold-300 mb-3">{t("unsavedChangesTitle")}</h3>
            <p className="text-white/50 mb-5">{t("unsavedChangesMessage")}</p>
            <div className="flex justify-center gap-4">
              <button onClick={() => setShowCancelConfirm(null)} className="px-5 py-2.5 rounded-full border border-white/15 text-white hover:bg-white/10 transition">{t("stayButton")}</button>
              <button
                onClick={() => {
                  setShowCancelConfirm(null);
                  if (showCancelConfirm === "add") setShowAddForm(false);
                  if (showCancelConfirm === "edit") closeEditForm();
                }}
                className="px-5 py-2.5 rounded-full bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm transition"
              >
                {t("discardCloseButton")}
              </button>
            </div>
          </div>
        </div></Portal>
      )}
    </div>
  );
}
