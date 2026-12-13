import { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { KeyRound, ShieldCheck, Smartphone, BellRing, Crown, CheckCircle2, AlertTriangle, ChevronRight, Clock } from "lucide-react";
import api, { apiErrorMessage } from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";
import ChangePasswordForm from "../../../components/auth/ChangePasswordForm";
import PasswordConfirmDialog from "../../../components/auth/PasswordConfirmDialog";
import SaveButton from "../../../components/ui/SaveButton";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import StatusModal from "../../../components/ui/StatusModal";
import SectionCard from "../../../components/ui/SectionCard";
import Skeleton from "../../../components/ui/Skeleton";
import SimplePager from "../../../components/ui/SimplePager";
import usePager from "../../../hooks/usePager";
import { HEADER_BACK_EVENT } from "../../../components/layout/PhoneChrome";
import PhoneProfileSection from "../../../components/account/PhoneProfileSection";
import { notifyStaffAlertsChanged, setSecurityUnread } from "../../../lib/staffAlertsStore";

type Me = {
  id: number;
  user_code: string;
  first_name: string;
  last_name: string;
  is_head_staff: boolean;
  last_login_at: string | null;
  two_factor_enabled: boolean;
  validation_id_url?: string | null;
  address?: string | null;
  contact_number?: string | null;
  age?: number | null;
  age_group?: string | null;
  household?: { code: string } | null;
};
type SecAlert = { id: number; type: string; title: string; message: string; read: boolean; created_at: string };

export default function MyAccountView() {
  const { t, locale } = useLanguage();
  const [me, setMe] = useState<Me | null>(null);
  const [alerts, setAlerts] = useState<SecAlert[]>([]);
  const [transfer, setTransfer] = useState<{ from_name: string | null; expires_at: string } | null>(null);
  const [pwDone, setPwDone] = useState(false);
  const [notice, setNotice] = useState("");
  // Which settings section is open on the right (picked from the list on the left).
  const [section, setSection] = useState<"password" | "twostep" | "alerts">("password");
  // Phones: the page is a short menu (like a settings app); picking a row opens that section.
  const [phoneOpen, setPhoneOpen] = useState(false);
  // On phones the header shows "‹ My Account" while a section is open.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: phoneOpen ? () => setPhoneOpen(false) : null, label: phoneOpen ? t("myaccount") : "" } }));
    return () => { window.dispatchEvent(new CustomEvent(HEADER_BACK_EVENT, { detail: { onBack: null, onSearch: null, label: "" } })); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phoneOpen]);

  // two-step login
  const [tfaSetup, setTfaSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [tfaCode, setTfaCode] = useState("");
  const [tfaError, setTfaError] = useState("");
  const [tfaBusy, setTfaBusy] = useState(false);
  const [askSetupPw, setAskSetupPw] = useState(false);
  const [offCode, setOffCode] = useState("");
  const [askOffPw, setAskOffPw] = useState(false);
  const [offOpen, setOffOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  // "Are you sure?" and "discard changes?" steps
  const [askSetupSure, setAskSetupSure] = useState(false);
  const [askOnSure, setAskOnSure] = useState(false);
  const [askOffSure, setAskOffSure] = useState(false);
  const [askDiscardSetup, setAskDiscardSetup] = useState(false);
  const [askDiscardOff, setAskDiscardOff] = useState(false);

  const alertsRef = useRef<SecAlert[]>([]);
  alertsRef.current = alerts;

  const load = useCallback(async () => {
    try {
      const [m, a, tr] = await Promise.all([
        api.get("/me"),
        api.get("/security/alerts"),
        api.get("/staff/head-transfer"),
      ]);
      setMe(m.data);
      setAlerts(a.data.data ?? []);
      setTransfer(tr.data.transfer ?? null);
    } catch { /* the api client already handles sign-outs */ }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Opening this page counts as reading the alerts -- they stay highlighted
  // while you look, and are marked read when you leave.
  useEffect(() => () => {
    if (alertsRef.current.some((a) => !a.read)) {
      api.post("/security/alerts/read-all").then(() => { setSecurityUnread(0); notifyStaffAlertsChanged(); }).catch(() => {});
    }
  }, []);

  const minLength = 8; // one password rule for everyone (see lib/passwordPolicy)

  const startSetup = async (password: string) => {
    const res = await api.post("/two-factor/setup", { password });
    setTfaSetup({ secret: res.data.secret, uri: res.data.uri });
    setTfaCode("");
    setTfaError("");
    setAskSetupPw(false);
  };

  const confirmSetup = (e: React.FormEvent) => {
    e.preventDefault();
    if (tfaCode.length === 6 && !tfaBusy) setAskOnSure(true);
  };

  const finishSetup = async () => {
    setAskOnSure(false);
    setTfaBusy(true);
    setTfaError("");
    try {
      await api.post("/two-factor/confirm", { code: tfaCode });
      setTfaSetup(null);
      setNotice(t("secTwoStepOnNotice"));
      await load();
    } catch (err: any) {
      setTfaError(err?.response?.data?.errors?.code?.[0] || apiErrorMessage(err));
    } finally {
      setTfaBusy(false);
    }
  };

  const turnOff = async (password: string) => {
    await api.post("/two-factor/disable", { password, code: offCode });
    setAskOffPw(false);
    setOffOpen(false);
    setOffCode("");
    setNotice(t("secTwoStepOffNotice"));
    await load();
  };

  const discardSetup = () => {
    setAskDiscardSetup(false);
    setTfaSetup(null);
    setTfaCode("");
    setTfaError("");
  };

  const cancelOff = () => {
    if (offCode) setAskDiscardOff(true);
    else setOffOpen(false);
  };

  const discardOff = () => {
    setAskDiscardOff(false);
    setOffOpen(false);
    setOffCode("");
  };

  const accept = async (password: string, otp: string) => {
    await api.post("/staff/head-transfer/accept", { password, otp });
    setAcceptOpen(false);
    window.location.reload(); // new role -> reload so the whole page reflects it
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale) : t("secNever"));
  const pretty = (s: string) => s.replace(/(.{4})/g, "$1 ").trim();

  const initials = me ? `${me.first_name?.[0] ?? ""}${me.last_name?.[0] ?? ""}`.toUpperCase() || "S" : "";
  const unread = alerts.filter((a) => !a.read).length;
  const alertPager = usePager(alerts, 5);
  const pill = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-normal";
  const ghostBtn = "rounded-full border border-white/20 px-5 py-2 text-sm font-normal text-white transition hover:bg-white/10";

  // The picked section as one card (icon + title + short text + status, then the form).
  const row = (key: "password" | "twostep" | "alerts", Icon: any, title: string, desc: string, badge: React.ReactNode, content: React.ReactNode) =>
    section === key ? (
      <SectionCard key={key} flatOnPhone plain titleBold={key === "password"} icon={<Icon className="h-5 w-5" />} title={title} desc={desc} action={badge ?? undefined}>
        {content}
      </SectionCard>
    ) : null;

  return (
    <div className={`-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8 ${phoneOpen ? "max-sm:pt-2.5" : "max-sm:pt-0"}`}>
    <div className="space-y-6 max-sm:space-y-0">
      <div className="dash-card rep-plain rounded-[32px] p-5 sm:p-6 max-sm:hidden">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("myaccount")}</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-white/55">{t("secMyAccountSubtitle")}</p>
      </div>

      <div className="res-nogap grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)_320px] lg:gap-0">
        {/* Left: who you are, and the menu -- one card. */}
        {/* Phones: profile on top (same look as a resident's profile), then a short settings list. */}
        {!phoneOpen && (
          <div className="sm:hidden">
            <div className="fb-avatar relative mx-auto mt-2 flex h-[104px] w-[104px] items-center justify-center overflow-hidden rounded-full bg-[#123A38]">
              {!me ? <Skeleton className="h-full w-full !rounded-full" /> : me.validation_id_url ? (
                <img src={me.validation_id_url} alt="" className="h-full w-full object-cover object-[50%_14%]" />
              ) : (
                <span className="text-3xl font-bold text-white">{initials}</span>
              )}
            </div>
            {me ? (
              <>
                <h2 className="mt-3 break-words text-center text-[22px] font-bold leading-tight text-white">{me.first_name} {me.last_name}</h2>
                <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-white/60">
                  <span className="font-mono">{me.user_code}</span>
                  <span aria-hidden="true">&middot;</span>
                  <span className="inline-flex items-center gap-1.5">
                    {me.is_head_staff ? <><Crown className="h-3.5 w-3.5" /> {t("secHeadStaff")}</> : t("staffOption")}
                  </span>
                </p>
                <p className="mt-1 text-center text-[12px] text-white/45">{t("secLastSignIn")}: {when(me.last_login_at)}</p>
              </>
            ) : (
              <div className="mt-3 flex flex-col items-center"><Skeleton className="h-6 w-40" /><Skeleton className="mt-2 h-4 w-24" /></div>
            )}

            <div className="mt-6">
              <PhoneProfileSection userId={me?.id ?? ""} profile={me} onContactSaved={(c) => setMe((prev) => (prev ? { ...prev, contact_number: c } : prev))} />
            </div>
            {([
              {
                title: t("loginRecoveryTitle"), desc: t("loginRecoveryDesc"),
                rows: [
                  { key: "password" as const, label: t("changePassword"), badge: null as string | null },
                  { key: "twostep" as const, label: t("secTwoStepTitle"), badge: me ? (me.two_factor_enabled ? t("secStatusOn") : t("secStatusOff")) : null },
                ],
              },
              {
                title: t("alertsSectionTitle"), desc: t("alertsSectionDesc"),
                rows: [
                  { key: "alerts" as const, label: t("secAlertsTitle"), badge: unread > 0 ? String(unread) : null },
                ],
              },
            ]).map((group) => (
              <div key={group.title}>
                <h2 className="mt-8 text-lg font-black text-white">{group.title}</h2>
                <p className="mt-0.5 text-sm text-white/50">{group.desc}</p>
                <div className="mt-4 divide-y divide-white/10 rounded-2xl border border-white/15">
                  {group.rows.map((it) => (
                    <button
                      key={it.key}
                      type="button"
                      onClick={() => { setSection(it.key); setPhoneOpen(true); }}
                      className="acct-row flex w-full items-center gap-4 px-4 py-4 text-left text-[15px] font-normal text-white active:bg-white/5"
                    >
                      <span className="min-w-0 flex-1 truncate">{it.label}</span>
                      {it.badge && <span className="text-[13px] text-white/55">{it.badge}</span>}
                      <ChevronRight className="h-5 w-5 shrink-0 text-white/50" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <aside className="max-sm:hidden lg:border-r lg:border-white/15 lg:pr-8">
          <div>
            <div className="fb-avatar relative mx-auto flex h-[140px] w-[140px] items-center justify-center overflow-hidden rounded-full bg-[#123A38]">
              {!me ? <Skeleton className="h-full w-full !rounded-full" /> : me.validation_id_url ? (
                <img src={me.validation_id_url} alt="" className="h-full w-full object-cover object-[50%_14%]" />
              ) : (
                <span className="text-4xl font-bold text-white">{initials}</span>
              )}
            </div>
            {me ? (
              <>
                <h2 className="mt-4 break-words text-center text-[22px] font-bold leading-tight text-white">{me.first_name} {me.last_name}</h2>
                <p className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] text-white/60">
                  <span className="font-mono">{me.user_code}</span>
                  <span aria-hidden="true">&middot;</span>
                  <span className="inline-flex items-center gap-1.5">
                    {me.is_head_staff ? <><Crown className="h-3.5 w-3.5" /> {t("secHeadStaff")}</> : t("staffOption")}
                  </span>
                </p>
                <p className="mt-1 text-center text-[12px] text-white/45">{t("secLastSignIn")}: {when(me.last_login_at)}</p>
                <div className="mt-5 grid grid-cols-2 divide-x divide-white/10 border-y border-white/10 py-3 text-center">
                  <div className="min-w-0 px-1">
                    <p className="text-[18px] font-bold leading-tight text-white">{me.two_factor_enabled ? t("secStatusOn") : t("secStatusOff")}</p>
                    <p className="mt-0.5 truncate text-[12px] text-white/60">{t("secTwoStepTitle")}</p>
                  </div>
                  <div className="min-w-0 px-1">
                    <p className="text-[18px] font-bold leading-tight text-white">{unread}</p>
                    <p className="mt-0.5 truncate text-[12px] text-white/60">{t("secAlertsTitle")}</p>
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-4 flex flex-col items-center"><Skeleton className="h-6 w-40" /><Skeleton className="mt-2 h-4 w-24" /></div>
            )}

            <nav className="mt-5 divide-y divide-white/10 border-y border-white/10">
              {([
                { key: "password", label: t("changePassword"), badge: null as string | null },
                { key: "twostep", label: t("secTwoStepTitle"), badge: me ? (me.two_factor_enabled ? t("secStatusOn") : t("secStatusOff")) : null },
                { key: "alerts", label: t("secAlertsTitle"), badge: unread > 0 ? String(unread) : null },
              ] as const).map((it) => {
                const on = section === it.key;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => setSection(it.key)}
                    className={`acct-row flex w-full items-center gap-4 px-1 py-4 text-left text-[15px] font-normal transition ${on ? "text-[#6EA8FF]" : "text-white hover:bg-white/5"}`}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {it.badge && <span className="text-[13px] text-white/55">{it.badge}</span>}
                    <ChevronRight className="h-5 w-5 shrink-0 text-white/50" />
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Middle: the picked section. */}
        <div className={`min-w-0 space-y-5 lg:px-8${phoneOpen ? "" : " max-sm:hidden"}`}>
          {row("password", KeyRound, t("changePassword"), t("secChangePasswordDesc"), null, (<>
            {pwDone ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-[#A3C0BC]"><CheckCircle2 className="h-5 w-5" /> {t("secPasswordChangedNote")}</p>
                <button onClick={() => setPwDone(false)} className={ghostBtn}>{t("secChangeAgain")}</button>
              </div>
            ) : (
              !me ? (
                <div className="space-y-5" aria-busy="true">
                  {[0, 1, 2].map((i) => (
                    <div key={i}><Skeleton className="h-4 w-32" /><Skeleton className="mt-2 h-[54px] w-full !rounded-full" /></div>
                  ))}
                  <Skeleton className="h-[54px] w-full !rounded-full" />
                </div>
              ) : <div className="max-w-2xl"><ChangePasswordForm userId={me.id} minLength={minLength} confirmFirst onDone={() => { setPwDone(true); setNotice(t("secPasswordChangedNote")); load(); }} /></div>
            )}
          </>))}

          {row("twostep", Smartphone, t("secTwoStepTitle"), t("secTwoStepDesc"), me && !tfaSetup ? (
            <span className={`${pill} ${me.two_factor_enabled ? "bg-white/10 text-white" : "bg-white/10 text-white/80"}`}>
              {me.two_factor_enabled ? t("secStatusOn") : t("secStatusOff")}
            </span>
          ) : null, (<>
            {!me ? (
              <div className="space-y-4" aria-busy="true">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-[52px] w-full max-w-[300px] !rounded-full" />
              </div>
            ) : tfaSetup ? (
              <form onSubmit={confirmSetup} className="space-y-6">
                <p className="text-sm text-white/65">{t("secTwoStepScan")}</p>
                <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                  <div className="shrink-0 rounded-2xl bg-white p-3"><QRCodeSVG value={tfaSetup.uri} size={168} /></div>
                  <div className="min-w-0 text-sm text-white/65">
                    <p className="font-semibold text-white">{t("secTwoStepManual")}</p>
                    <p className="mt-2 break-all rounded-xl border border-white/15 bg-white/10 px-3 py-2 font-mono text-base tracking-wider text-white">{pretty(tfaSetup.secret)}</p>
                    <p className="mt-2 text-xs text-white/45">{t("secTwoStepManualHint")}</p>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-semibold text-white">{t("secAuthCodeLabel")}</label>
                  <input
                    value={tfaCode}
                    onChange={(e) => setTfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="000000"
                    className="w-full max-w-xs rounded-full border border-white/25 bg-white/10 px-5 py-3.5 text-center text-xl tracking-[0.4em] text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20 focus:border-[#A3C0BC]/50"
                  />
                  {tfaError && <p className="mt-2 px-2 text-sm text-red-400">{tfaError}</p>}
                </div>
                <div className="flex flex-wrap gap-3">
                  <SaveButton className="min-w-[220px]" active={tfaCode.length === 6 && !tfaBusy}>{tfaBusy ? t("savingLabel") : t("secTurnOn")}</SaveButton>
                  <button type="button" onClick={() => setAskDiscardSetup(true)} className={ghostBtn}>{t("cancel")}</button>
                </div>
              </form>
            ) : me.two_factor_enabled ? (
              <div className="space-y-4">
                <p className="flex items-center gap-3 text-sm font-semibold text-[#A3C0BC] max-sm:text-[13px] max-sm:font-normal max-sm:!text-white/60"><ShieldCheck className="h-5 w-5 shrink-0 max-sm:h-[18px] max-sm:w-[18px]" /> {t("secTwoStepIsOn")}</p>
                {!offOpen ? (
                  <button onClick={() => setOffOpen(true)} className="rounded-full border border-red-400/40 px-5 py-2 text-sm font-semibold text-red-300 transition hover:bg-red-500/10 max-sm:w-full max-sm:py-3 max-sm:text-[15px] max-sm:font-medium">{t("secTurnOff")}</button>
                ) : (
                  <div className="max-w-xs space-y-3">
                    <label className="block text-sm font-semibold text-white/80">{t("secAuthCodeLabel")}</label>
                    <input value={offCode} onChange={(e) => setOffCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="000000"
                      className="w-full rounded-full border border-white/25 bg-white/10 px-5 py-3 text-center text-lg tracking-[0.4em] text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[#A3C0BC]/20" />
                    <div className="flex gap-3">
                      <button onClick={() => setAskOffSure(true)} disabled={offCode.length !== 6} className="rounded-full bg-red-500 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-40">{t("secTurnOff")}</button>
                      <button onClick={cancelOff} className={ghostBtn}>{t("cancel")}</button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-white/65">{t("secTwoStepIsOff")}{me.is_head_staff ? ` ${t("secTwoStepHeadAdvice")}` : ""}</p>
                <SaveButton type="button" icon={ShieldCheck} className="w-full sm:w-auto sm:min-w-[300px]" active onClick={() => setAskSetupSure(true)}>{t("secSetUpTwoStep")}</SaveButton>
              </div>
            )}
          </>))}


      {row("alerts", BellRing, t("secAlertsTitle"), t("secAlertsDesc"), unread > 0 ? <span className={`${pill} bg-red-500/15 text-red-500`}>{unread}</span> : null, (<>
        {!me || alertPager.switching ? (
          <div className="space-y-2.5" aria-busy="true">
            {Array.from({ length: !me ? 3 : Math.max(1, alertPager.shown.length) }, (_, i) => (
              <div key={i} className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                <div className="flex items-center justify-between gap-3"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-28" /></div>
                <Skeleton className="mt-2.5 h-3.5 w-full" />
              </div>
            ))}
          </div>
        ) : alerts.length === 0 ? (
          <p className="py-4 text-center text-sm text-white/45">{t("secNoAlerts")}</p>
        ) : (
          <ul className="space-y-2.5">
            {alertPager.shown.map((a) => (
              <li key={a.id} className={`rounded-xl border px-4 py-3 ${a.read ? "border-white/10 bg-white/[0.03]" : "border-[#A3C0BC]/40 bg-[#A3C0BC]/10"}`}>
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p className="flex items-center gap-2 text-sm font-bold text-white">{!a.read && <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-red-500" />}{a.title}</p>
                  <span className="shrink-0 text-xs text-white/40">{new Date(a.created_at).toLocaleString(locale)}</span>
                </div>
                <p className="mt-1 text-sm text-white/65">{a.message}</p>
              </li>
            ))}
          </ul>
        )}
        <SimplePager className="mt-4" page={alertPager.page} totalPages={alertPager.totalPages} onChange={alertPager.go} loading={alertPager.switching} />
      </>))}
        </div>

        {/* Right: a quick security check. */}
        <aside className="space-y-5 max-sm:hidden lg:col-span-2 xl:col-span-1 xl:border-l xl:border-white/15 xl:pl-8">
          <section>
            {!me ? (
              <Skeleton className="h-40 w-full !rounded-2xl" />
            ) : (() => {
              const checks = [
                { key: "twostep", label: t("secTwoStepTitle"), note: me.two_factor_enabled ? t("secTwoStepIsOn") : t("secTwoStepIsOff"), done: me.two_factor_enabled, go: "twostep" as const },
                { key: "alerts", label: t("secUnreadAlerts"), note: String(unread), done: unread === 0, go: "alerts" as const },
              ];
              const doneN = checks.filter((c) => c.done).length;
              const R = 38;
              const C = 2 * Math.PI * R;
              const pct = Math.round((doneN / checks.length) * 100);
              return (
                <>
                  <div className="flex flex-col items-center text-center">
                    <span className="relative flex h-28 w-28 items-center justify-center">
                      <svg viewBox="0 0 90 90" className="absolute inset-0 -rotate-90">
                        
                        <circle cx="45" cy="45" r={R} fill="none" stroke="rgba(163,192,188,0.18)" strokeWidth="8" />
                        <circle cx="45" cy="45" r={R} fill="none" stroke="#A3C0BC" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${C * (pct || 4) / 100} ${C}`} />
                      </svg>
                      <span className="relative font-display text-2xl font-normal text-white">{doneN}<span className="text-base text-white/45">/{checks.length}</span></span>
                    </span>
                    <p className="mt-3 font-display text-lg font-normal text-white">{t("accSecurityCheck")}</p>
                    <p className="text-sm text-white/55">{t("accChecksPassed").replace("{a}", String(doneN)).replace("{b}", String(checks.length))}</p>
                    <span className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-normal ${doneN === checks.length ? "bg-white/10 text-white" : "bg-white/10 text-white/80"}`}>
                      {doneN === checks.length ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                      {doneN === checks.length ? t("accAllGood") : t("accNeedsAttention")}
                    </span>
                  </div>
                  <ul className="mt-6 divide-y divide-white/10 border-y border-white/10">
                    {checks.map((c) => (
                      <li key={c.key}>
                        <button type="button" onClick={() => setSection(c.go)} className="flex w-full items-center gap-3 px-1 py-3.5 text-left transition hover:bg-white/5">
                          {c.done ? <CheckCircle2 className="h-5 w-5 shrink-0 text-[#A3C0BC]" /> : <AlertTriangle className="h-5 w-5 shrink-0 text-[#A3C0BC]" />}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-normal text-white">{c.label}</span>
                            <span className="block truncate text-xs text-white/55">{c.note}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-start gap-3 border-b border-white/10 px-1 py-3.5">
                    <Clock className="h-5 w-5 shrink-0 text-[#A3C0BC]" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-normal uppercase tracking-wide text-white/55">{t("secLastSignIn")}</p>
                      <p className="text-sm font-normal text-white">{when(me.last_login_at)}</p>
                      <p className="mt-0.5 text-xs text-white/50">{t("secLastSignInHint")}</p>
                    </div>
                  </div>
                  {me.is_head_staff && (
                    <p className="mt-4 px-1 text-sm leading-relaxed text-white/70">
                      <span className="font-normal text-white">{t("secYouAreHead")}</span> {t("secHeadStricterNote")}
                    </p>
                  )}
                </>
              );
            })()}
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={askSetupSure}
        icon={<Smartphone size={36} />}
        title={t("secAskSetupTitle")}
        body={t("secAskSetupBody")}
        confirmLabel={t("secAskSetupYes")}
        onCancel={() => setAskSetupSure(false)}
        onConfirm={() => { setAskSetupSure(false); setAskSetupPw(true); }}
      />
      <ConfirmDialog
        open={askOnSure}
        icon={<ShieldCheck size={36} />}
        title={t("secAskOnTitle")}
        body={t("secAskOnBody")}
        confirmLabel={t("secAskOnYes")}
        onCancel={() => setAskOnSure(false)}
        onConfirm={finishSetup}
      />
      <ConfirmDialog
        open={askOffSure}
        tone="danger"
        icon={<AlertTriangle size={36} />}
        title={t("secAskOffTitle")}
        body={t("secAskOffBody")}
        confirmLabel={t("secAskOffYes")}
        onCancel={() => setAskOffSure(false)}
        onConfirm={() => { setAskOffSure(false); setAskOffPw(true); }}
      />
      <ConfirmDialog
        open={askDiscardSetup}
        tone="warning"
        icon={<AlertTriangle size={36} />}
        title={t("secDiscardTitle")}
        body={t("secDiscardSetupBody")}
        cancelLabel={t("secKeepEditing")}
        confirmLabel={t("secDiscardYes")}
        onCancel={() => setAskDiscardSetup(false)}
        onConfirm={discardSetup}
      />
      <ConfirmDialog
        open={askDiscardOff}
        tone="warning"
        icon={<AlertTriangle size={36} />}
        title={t("secDiscardTitle")}
        body={t("secDiscardTypedBody")}
        cancelLabel={t("secKeepEditing")}
        confirmLabel={t("secDiscardYes")}
        onCancel={() => setAskDiscardOff(false)}
        onConfirm={discardOff}
      />
      <StatusModal open={!!notice} type="success" title={t("successTitle")} message={notice} onClose={() => setNotice("")} z={9999} />

      <PasswordConfirmDialog open={askSetupPw} title={t("secSetUpTwoStep")} body={t("secConfirmWithPassword")} confirmLabel={t("secContinue")} onConfirm={startSetup} onClose={() => setAskSetupPw(false)} />
      <PasswordConfirmDialog open={askOffPw} title={t("secTurnOff")} body={t("secTurnOffBody")} confirmLabel={t("secTurnOff")} tone="danger" onConfirm={turnOff} onClose={() => setAskOffPw(false)} />
      <PasswordConfirmDialog open={acceptOpen} title={t("secAcceptHeadRole")} body={t("secAcceptBody")} confirmLabel={t("secAcceptHeadRole")} requireOtp twoFactorOn={!!me?.two_factor_enabled} onConfirm={accept} onClose={() => setAcceptOpen(false)} />
    </div>
    </div>
  );
}
