import { useState, useEffect, useRef } from "react";
import { KeyRound, Home, User, Phone, Pencil, ChevronRight } from "lucide-react";
import ChangePasswordForm from "../../../components/auth/ChangePasswordForm";
import SectionCard from "../../../components/ui/SectionCard";
import api from "../../../lib/api";
import { HEADER_BACK_EVENT } from "../../../components/layout/PhoneChrome";
import { useLanguage } from "../../../i18n/LanguageContext";
import StatusModal from "../../../components/ui/StatusModal";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import Skeleton from "../../../components/ui/Skeleton";

interface SettingsViewProps {
  member: {
    id: string;
    name: string;
  };
}

export default function SettingsView({ member }: SettingsViewProps) {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<any | null>(null);
  const initials = (member.name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "R";

  // Section switcher -- same pill-tab pattern as the staff Settings page
  // (Age & Status Categories): one focused card at a time, with a brief
  // skeleton flash on switch so the change reads as navigation.
  type SettingsTab = "profile" | "password";
  const [activeTab, setActiveTab] = useState<SettingsTab>("profile");
  // Phones: the page is a short list (profile, then "Login and recovery"); the Change Password row opens the form on its own screen.
  const [phonePw, setPhonePw] = useState(false);
  // On phones the header shows "‹ My Profile" while the password screen is open.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: phonePw ? () => { switchTabRef.current("profile"); setPhonePw(false); } : null, label: phonePw ? t("myProfile") : "" } }));
    return () => { window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: null, label: "" } })); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phonePw]);
  const [tabSwitching, setTabSwitching] = useState(false);
  const tabTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchTab = (next: SettingsTab) => {
    if (next === activeTab) return;
    setTabSwitching(true);
    setActiveTab(next);
    if (tabTimer.current) clearTimeout(tabTimer.current);
    tabTimer.current = setTimeout(() => setTabSwitching(false), 350);
  };
  useEffect(() => () => { if (tabTimer.current) clearTimeout(tabTimer.current); }, []);
  const switchTabRef = useRef(switchTab);
  switchTabRef.current = switchTab;

  useEffect(() => {
    api.get("/me").then((res) => setProfile(res.data)).catch(() => setProfile(null));
  }, []);

  // ─── Edit contact number ────────────────────────────────────────────────
  const [editingContact, setEditingContact] = useState(false);
  const [contactValue, setContactValue]     = useState("");
  const [contactError, setContactError]     = useState("");
  const [contactSaving, setContactSaving]   = useState(false);
  const [confirmContactOpen, setConfirmContactOpen] = useState(false);

  // Nothing to save if the field still matches what's already on the
  // profile -- covers both "opened Edit and clicked Save without typing
  // anything" and "typed it back to the original value".
  const contactUnchanged = contactValue === (profile?.contact_number || "").replace(/\D/g, "");

  const openEditContact = () => {
    setContactValue((profile?.contact_number || "").replace(/\D/g, "").slice(0, 11));
    setContactError("");
    setEditingContact(true);
  };

  const requestSaveContact = () => {
    setContactError("");
    const digits = contactValue.replace(/\D/g, "");
    if (!digits) {
      setContactError(t("contactNumberRequired"));
      return;
    }
    if (!digits.startsWith("09")) {
      setContactError(t("contactNumberMustStart09"));
      return;
    }
    if (digits.length !== 11) {
      setContactError(t("mustBe11Digits"));
      return;
    }
    setConfirmContactOpen(true);
  };

  const handleSaveContact = async () => {
    setConfirmContactOpen(false);
    setContactSaving(true);
    try {
      const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute("content");

      const res = await fetch(`/users/${member.id}/contact-number`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...(csrfToken && { "X-CSRF-TOKEN": csrfToken }),
        },
        body: JSON.stringify({ contact_number: contactValue.replace(/\D/g, "") }),
      });

      const data = await res.json();

      if (res.ok) {
        setProfile((prev: any) => ({ ...prev, contact_number: data.contact_number }));
        setEditingContact(false);
      } else {
        setContactError(data.errors?.contact_number?.[0] || data.message || t("updateFailed"));
      }
    } catch {
      setContactError(t("networkError"));
    } finally {
      setContactSaving(false);
    }
  };

  const [pwSuccess, setPwSuccess] = useState("");

  return (
    <div className={`h-[calc(100dvh-73px)] overflow-y-auto dash-canvas p-4 sm:p-8 ${phonePw ? "max-sm:!pt-0 member-settings-flush" : "max-sm:!pt-[calc(76px+1rem)]"}`}>
    <div className="space-y-6 max-sm:space-y-0">
      <div className="dash-card rep-plain rounded-[32px] p-5 sm:p-6 max-sm:hidden">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("settings")}</h1>
        <p className="mt-1.5 text-sm text-white/55 max-w-xl">{t("memberSettingsSubtitle")}</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-0">
      {/* Left: who you are, and the menu -- same card as the staff My Account page. */}
      {/* Phones: a compact profile header like the staff My Account page (photo, name, ID and role). */}
      <div className={`sm:hidden${phonePw ? " hidden" : ""}`}>
        <div className="fb-avatar relative mx-auto mt-1 flex h-[104px] w-[104px] items-center justify-center overflow-hidden rounded-full bg-[#123A38]">
          {!profile ? <Skeleton className="h-full w-full !rounded-full" /> : profile.validation_id_url ? (
            <img src={profile.validation_id_url} alt="" className="h-full w-full object-cover object-[50%_14%]" />
          ) : (
            <span className="text-3xl font-bold text-white">{initials}</span>
          )}
        </div>
        <h2 className="mt-3 break-words text-center text-[22px] font-bold leading-tight text-white">{member.name}</h2>
        <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-white/60">
          <span className="font-mono">{profile?.user_code ?? ""}</span>
          <span aria-hidden="true">&middot;</span>
          <span>{t("memberRole")}</span>
        </p>
      </div>
      <aside className="max-sm:hidden lg:sticky lg:top-4 lg:border-r lg:border-white/15 lg:pr-8">
        <div>
          <div className="fb-avatar relative mx-auto flex h-[140px] w-[140px] items-center justify-center overflow-hidden rounded-full bg-[#123A38]">
            {!profile ? <Skeleton className="h-full w-full !rounded-full" /> : profile.validation_id_url ? (
              <img src={profile.validation_id_url} alt="" className="h-full w-full object-cover object-[50%_14%]" />
            ) : (
              <span className="text-4xl font-bold text-white">{initials}</span>
            )}
          </div>
          <h2 className="mt-4 break-words text-center text-[22px] font-bold leading-tight text-white">{member.name}</h2>
          <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-white/60">
            <span className="font-mono">{profile?.user_code ?? ""}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{t("memberRole")}</span>
          </p>
          {profile && (
            <div className="mt-5 grid grid-cols-2 divide-x divide-white/10 border-y border-white/10 py-3 text-center">
              <div className="min-w-0 px-1">
                <p className="text-[18px] font-bold leading-tight text-white">{profile.age != null ? profile.age : "—"}</p>
                <p className="mt-0.5 truncate text-[12px] text-white/60">{t("ageLabel")}</p>
              </div>
              <div className="min-w-0 px-1">
                <p className="truncate text-[18px] font-bold leading-tight text-white">{profile.household ? profile.household.code : "—"}</p>
                <p className="mt-0.5 truncate text-[12px] text-white/60">{t("householdLabel")}</p>
              </div>
            </div>
          )}

          <nav className="mt-5 divide-y divide-white/10 border-y border-white/10">
            {([
              { key: "profile" as const, label: t("myProfile") },
              { key: "password" as const, label: t("changePassword") },
            ]).map((it) => {
              const on = activeTab === it.key;
              return (
                <button
                  key={it.key}
                  type="button"
                  onClick={() => switchTab(it.key)}
                  className={`acct-row flex w-full items-center gap-4 px-1 py-4 text-left text-[15px] font-normal transition ${on ? "text-[#6EA8FF]" : "text-white hover:bg-white/5"}`}
                >
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-white/50" />
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      <div className="min-w-0 space-y-6 lg:pl-8">
      {/* PROFILE / HOUSEHOLD INFO — UC-5 profiling display. Darkened like
          every other core content/edit card in the app -- this is where the
          resident actually edits their own contact number. */}
      {activeTab === "profile" && (
      <div>
        <div>
          <div className="flex items-center gap-4">
            <div className="hidden">
              <User className="h-5 w-5 text-[#A3C0BC]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-medium text-white">{t("myProfile")}</h2>
              <p className="mt-0.5 text-sm text-white/50">{t("memProfileDesc")}</p>
            </div>
          </div>

          {!profile || tabSwitching ? (
            <div className="mt-6 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full rounded-full" />
              ))}
            </div>
          ) : (
            <div className="mt-4">
              <div className="flex items-center justify-between gap-3 dash-field line-row px-5 py-3">
                <span className="text-sm text-white/50">{t("addressLabel")}</span>
                <span className="min-w-0 break-words text-right text-sm font-normal text-white">{profile.address || t("notSet")}</span>
              </div>

              {/* Contact number -- the one field on this card residents can
                  actually edit themselves; everything else here (address,
                  age, household) is set by Staff during profiling. */}
              <div className={`dash-field line-row px-5 py-3`}>
                {!editingContact ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-1.5 text-sm text-white/50">
                      <Phone className="h-3.5 w-3.5" /> {t("contactNumberLabel")}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-normal text-white">{profile.contact_number || t("notSet")}</span>
                      <button
                        onClick={openEditContact}
                        title={t("editLabel")}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/40 hover:bg-white/10 transition -my-1 -mr-2"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <span className="text-sm text-white/50">{t("contactNumberLabel")}</span>
                    <div className="mt-2 flex gap-2 max-sm:flex-wrap">
                      <input
                        type="tel"
                        value={contactValue}
                        onChange={(e) => setContactValue(e.target.value.replace(/\D/g, "").slice(0, 11))}
                        inputMode="numeric"
                        maxLength={11}
                        placeholder={t("contactNumberPlaceholder")}
                        disabled={contactSaving}
                        className="min-w-0 flex-1 max-sm:basis-full rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/40 focus:border-[#A3C0BC]/70 disabled:opacity-50"
                      />
                      <button
                        onClick={requestSaveContact}
                        disabled={contactSaving || !contactValue.trim() || contactUnchanged}
                        className="shrink-0 rounded-full border border-[#3B5B8F] bg-[#3B5B8F] hover:bg-[#324F7E] !text-white text-sm font-semibold px-5 h-10 max-sm:flex-1 disabled:opacity-50 transition"
                      >
                        {contactSaving ? t("savingLabel") : t("saveLabel")}
                      </button>
                      <button
                        onClick={() => setEditingContact(false)}
                        disabled={contactSaving}
                        className="file-btn shrink-0 rounded-full text-sm font-semibold px-5 h-10 max-sm:flex-1 disabled:opacity-50 transition"
                      >
                        {t("cancelLabel")}
                      </button>
                    </div>
                    {contactValue.length > 0 && !contactValue.startsWith("09") && (
                      <p className="mt-1.5 px-2 text-xs text-red-400">{t("contactNumberMustStart09")}</p>
                    )}
                    {contactValue.startsWith("09") && contactValue.length < 11 && (
                      <p className="mt-1.5 px-2 text-xs text-white/50">{contactValue.length}/11</p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 dash-field line-row px-5 py-3">
                <span className="text-sm text-white/50">{t("ageLabel")}</span>
                <span className="text-sm font-normal text-white">
                  {profile.age != null ? `${profile.age} ${t("yrsOld")}` : t("notSet")}
                  {profile.age_group ? ` · ${profile.age_group}` : ""}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 dash-field line-row px-5 py-3">
                <span className="flex items-center gap-1.5 text-sm text-white/50">
                  <Home className="h-3.5 w-3.5" /> {t("householdLabel")}
                </span>
                <span className="flex items-center gap-2 text-sm font-normal text-white">
                  {profile.household ? profile.household.code : t("notSet")}
                  {profile.is_household_head && (
                    <span className="rounded-full bg-gold-400/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-gold-300">
                      {t("headBadge")}
                    </span>
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
      )}

      {/* LANGUAGE — UC-17 Switch Interface Language */}
      {/* Phones: "Login and recovery" list, like the staff My Account page. */}
      {activeTab === "profile" && (
        <div className="sm:hidden">
          <h2 className="text-lg font-black text-white">{t("loginRecoveryTitle")}</h2>
          <p className="mt-0.5 text-sm text-white/50">{t("loginRecoveryDesc")}</p>
          <div className="mt-4 divide-y divide-white/10 rounded-2xl border border-white/15">
            <button
              type="button"
              onClick={() => { switchTab("password"); setPhonePw(true); }}
              className="acct-row flex w-full items-center gap-4 px-4 py-4 text-left text-[15px] font-normal text-white active:bg-white/5"
            >
              <span className="min-w-0 flex-1 truncate">{t("changePassword")}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-white/50" />
            </button>
          </div>
        </div>
      )}

      {activeTab === "password" && (
        <>
        <SectionCard plain titleBold icon={<KeyRound className="h-5 w-5" />} title={t("changePassword")} desc={t("secChangePasswordDesc")}>
          {tabSwitching ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full rounded-full" />
              ))}
            </div>
          ) : (
            <ChangePasswordForm userId={member.id} onDone={() => setPwSuccess(t("passwordUpdatedSuccess"))} />
          )}
        </SectionCard>
        </>
      )}

      </div>
      </div>

      {/* Peripheral alert modals -- the shared StatusModal, same as every
          other page's success/warning/error popups. The contact-number save
          error used to render as raw inline text (including a raw backend
          exception message when the input was too long for the column) right
          under the Save/Cancel buttons -- moved to the same popup every other
          error on this page already uses, for consistency and so a long
          backend message doesn't run into the buttons above it. */}
      <StatusModal open={!!contactError} type="error" title={t("errorLabel")} message={contactError} okLabel={t("okLabel")} onClose={() => setContactError("")} />
      <StatusModal open={!!pwSuccess} type="success" title={t("successTitle")} message={pwSuccess} okLabel={t("okLabel")} onClose={() => setPwSuccess("")} />

      <ConfirmDialog
        open={confirmContactOpen}
        icon={<Phone size={32} />}
        title={t("confirmUpdateContactTitle")}
        body={t("confirmUpdateContactBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setConfirmContactOpen(false)}
        onConfirm={handleSaveContact}
      />

    </div>
    </div>
  );
}
