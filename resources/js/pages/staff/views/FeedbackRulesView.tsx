import { useEffect, useState } from "react";
import { AlertTriangle, Ban, Clock, Lock, ShieldCheck, Undo2 } from "lucide-react";
import api from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";
import PasswordConfirmDialog from "../../../components/auth/PasswordConfirmDialog";
import SaveButton from "../../../components/ui/SaveButton";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import StatusModal from "../../../components/ui/StatusModal";
import SectionCard from "../../../components/ui/SectionCard";
import Skeleton from "../../../components/ui/Skeleton";

type Rules = { close_after_hours: number; edit_window_minutes: number; void_window_hours: number; return_edit_days: number };

// Placeholder shaped like one rule card's body: number box + unit, preset chips, hint line.
function RuleSkeleton({ chips }: { chips: number }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Skeleton className="h-[62px] w-32 !rounded-full" />
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {Array.from({ length: chips }, (_, i) => <Skeleton key={i} className="h-8 w-[72px] !rounded-full" />)}
      </div>
      <Skeleton className="mt-4 h-4 w-44" />
    </>
  );
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// Settings -> Time Rules: how long members can send feedback after an
// event, how long they can still edit it, and how long staff can void a recorded loss. Everyone on staff can read the
// rules; only Head Staff can change them (and must re-enter their password).
export default function FeedbackRulesView({ isHeadStaff }: { isHeadStaff: boolean }) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState<Rules | null>(null);
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [voidHours, setVoidHours] = useState("");
  const [returnDays, setReturnDays] = useState("");
  const [askPw, setAskPw] = useState(false);
  // "Are you sure?" -> password -> success popup; Cancel asks before throwing edits away (same as Returns).
  const [confirmSave, setConfirmSave] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    api.get("/settings/feedback-rules")
      .then((res) => {
        setSaved(res.data);
        setHours(String(res.data.close_after_hours));
        setMinutes(String(res.data.edit_window_minutes));
        setVoidHours(String(res.data.void_window_hours ?? 24));
        setReturnDays(String(res.data.return_edit_days ?? 14));
      })
      .catch(() => setSaved({ close_after_hours: 12, edit_window_minutes: 30, void_window_hours: 24, return_edit_days: 14 }));
  }, []);

  const h = clamp(parseInt(hours, 10) || 0, 0, 720);
  const m = clamp(parseInt(minutes, 10) || 0, 0, 1440);
  const vh = clamp(parseInt(voidHours, 10) || 0, 0, 168);
  const rd = clamp(parseInt(returnDays, 10) || 0, 0, 90);
  const valid = h >= 1 && /^\d+$/.test(minutes) && vh >= 1 && rd >= 1;
  const dirty = !!saved && (h !== saved.close_after_hours || m !== saved.edit_window_minutes || vh !== saved.void_window_hours || rd !== saved.return_edit_days);

  const save = async (password: string) => {
    const res = await api.put("/settings/feedback-rules", { close_after_hours: h, edit_window_minutes: m, void_window_hours: vh, return_edit_days: rd, password });
    setSaved(res.data);
    setHours(String(res.data.close_after_hours));
    setMinutes(String(res.data.edit_window_minutes));
    setVoidHours(String(res.data.void_window_hours));
    setReturnDays(String(res.data.return_edit_days));
    setAskPw(false);
    setSavedOk(true);
  };

  const input = "dash-card !shadow-[0_8px_20px_rgba(15,23,42,0.16)] w-32 rounded-full px-4 py-3.5 text-center text-2xl font-bold text-white focus:outline-none focus:ring-2 focus:ring-[#4FBEB0]/40 disabled:opacity-60";
  const chip = (on: boolean) =>
    `rounded-full border border-transparent px-4 py-1.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
      on ? "border-transparent bg-gradient-to-r from-[#0B0F14] to-[#18212B] text-white shadow-sm" : "dash-card text-white/65 hover:text-white"
    }`;

  return (
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
      <div className="dash-card mb-6 rounded-[32px] p-5 sm:p-6">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("fbRulesTitle")}</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-white/55">{t("fbRulesSubtitle")}</p>
      </div>

      <div className="space-y-6">
        {!isHeadStaff && (
          <p className="flex items-center gap-2.5 rounded-xl border border-gold-400/25 bg-gold-400/10 px-4 py-3 text-sm text-gold-300">
            <Lock className="h-4 w-4 shrink-0" /> {t("fbRulesHeadOnly")}
          </p>
        )}

        {!saved ? (
          <div className="space-y-6" aria-busy="true">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <SectionCard icon={<Clock className="h-5 w-5" />} title={t("fbRuleCloseTitle")} desc={t("fbRuleCloseDesc")} className="h-full">
                <RuleSkeleton chips={5} />
              </SectionCard>
              <SectionCard icon={<ShieldCheck className="h-5 w-5" />} title={t("fbRuleEditTitle")} desc={t("fbRuleEditDesc")} className="h-full">
                <RuleSkeleton chips={5} />
              </SectionCard>
              <SectionCard icon={<Ban className="h-5 w-5" />} title={t("fbRuleVoidTitle")} desc={t("fbRuleVoidDesc")} className="h-full">
                <RuleSkeleton chips={5} />
              </SectionCard>
              <SectionCard icon={<Undo2 className="h-5 w-5" />} title={t("fbRuleReturnTitle")} desc={t("fbRuleReturnDesc")} className="h-full">
                <RuleSkeleton chips={5} />
              </SectionCard>
            </div>
            <section className="dash-card rounded-[32px] p-5 sm:p-6">
              <Skeleton className="h-3.5 w-40" />
              <div className="mt-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-5 w-2/3" />
              </div>
            </section>
            {isHeadStaff && <Skeleton className="h-[54px] w-full !rounded-full" />}
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); if (isHeadStaff && valid && dirty) setConfirmSave(true); }} noValidate className="space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <SectionCard icon={<Clock className="h-5 w-5" />} title={t("fbRuleCloseTitle")} desc={t("fbRuleCloseDesc")} className="h-full">
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, "").slice(0, 3))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleCloseTitle")} />
                  <span className="text-base font-semibold text-white/70">{t("fbUnitHours")}</span>
                </div>
                {isHeadStaff && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[6, 12, 24, 48, 72].map((v) => (
                      <button key={v} type="button" onClick={() => setHours(String(v))} className={chip(h === v)}>{v} {t("fbShortHours")}</button>
                    ))}
                  </div>
                )}
                {hours !== "" && h < 1 && <p className="mt-3 text-sm text-red-400">{t("fbRuleCloseMin")}</p>}
                <p className="mt-4 text-sm text-white/45">{t("fbRuleRange").replace("{a}", "1").replace("{b}", "720")}</p>
              </SectionCard>

              <SectionCard icon={<ShieldCheck className="h-5 w-5" />} title={t("fbRuleEditTitle")} desc={t("fbRuleEditDesc")} className="h-full">
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 4))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleEditTitle")} />
                  <span className="text-base font-semibold text-white/70">{t("fbUnitMinutes")}</span>
                </div>
                {isHeadStaff && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[0, 15, 30, 60, 120].map((v) => (
                      <button key={v} type="button" onClick={() => setMinutes(String(v))} className={chip(m === v && minutes !== "")}>{v === 0 ? t("fbNoEdits") : `${v} ${t("fbShortMinutes")}`}</button>
                    ))}
                  </div>
                )}
                <p className="mt-4 text-sm text-white/45">{t("fbRuleRange").replace("{a}", "0").replace("{b}", "1440")} · {t("fbRuleZeroNote")}</p>
              </SectionCard>

              <SectionCard icon={<Ban className="h-5 w-5" />} title={t("fbRuleVoidTitle")} desc={t("fbRuleVoidDesc")} className="h-full">
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={voidHours} onChange={(e) => setVoidHours(e.target.value.replace(/\D/g, "").slice(0, 3))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleVoidTitle")} />
                  <span className="text-base font-semibold text-white/70">{t("fbUnitHours")}</span>
                </div>
                {isHeadStaff && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[1, 6, 12, 24, 48].map((v) => (
                      <button key={v} type="button" onClick={() => setVoidHours(String(v))} className={chip(vh === v && voidHours !== "")}>{v} {t("fbShortHours")}</button>
                    ))}
                  </div>
                )}
                {voidHours !== "" && vh < 1 && <p className="mt-3 text-sm text-red-400">{t("fbRuleCloseMin")}</p>}
                <p className="mt-4 text-sm text-white/45">{t("fbRuleRange").replace("{a}", "1").replace("{b}", "168")}</p>
              </SectionCard>

              <SectionCard icon={<Undo2 className="h-5 w-5" />} title={t("fbRuleReturnTitle")} desc={t("fbRuleReturnDesc")} className="h-full">
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={returnDays} onChange={(e) => setReturnDays(e.target.value.replace(/\D/g, "").slice(0, 2))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleReturnTitle")} />
                  <span className="text-base font-semibold text-white/70">{t("fbUnitDays")}</span>
                </div>
                {isHeadStaff && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[3, 7, 14, 30, 60].map((v) => (
                      <button key={v} type="button" onClick={() => setReturnDays(String(v))} className={chip(rd === v && returnDays !== "")}>{v} {t("fbShortDays")}</button>
                    ))}
                  </div>
                )}
                {returnDays !== "" && rd < 1 && <p className="mt-3 text-sm text-red-400">{t("fbRuleReturnMin")}</p>}
                <p className="mt-4 text-sm text-white/45">{t("fbRuleRange").replace("{a}", "1").replace("{b}", "90")}</p>
              </SectionCard>
            </div>

            <section className="dash-card rounded-[32px] p-5 sm:p-6">
              <p className="text-xs font-semibold uppercase tracking-wide text-white/45">{t("fbRulePreview")}</p>
              <ul className="mt-3 space-y-2.5 text-base text-white/85">
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4FBEB0]" />{t("fbPreviewClose").replace("{n}", String(h || 0))}</li>
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4FBEB0]" />{m > 0 ? t("fbPreviewEdit").replace("{n}", String(m)) : t("fbPreviewNoEdit")}</li>
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4FBEB0]" />{t("fbPreviewVoid").replace("{n}", String(vh || 0))}</li>
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#4FBEB0]" />{t("fbPreviewReturn").replace("{n}", String(rd || 0))}</li>
              </ul>
            </section>

            {isHeadStaff && (
              <div className="flex flex-wrap items-center gap-3">
                {dirty && (
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(true)}
                    className="dash-tile inline-flex min-h-[54px] items-center rounded-full px-7 text-sm font-semibold text-white/80 transition hover:text-white"
                  >
                    {t("cancelLabel")}
                  </button>
                )}
                <SaveButton active={valid && dirty} className="min-w-0 flex-1">{t("saveLabel")}</SaveButton>
              </div>
            )}
          </form>
        )}
      </div>

      <ConfirmDialog
        open={confirmSave}
        icon={<ShieldCheck size={32} />}
        title={t("fbRulesConfirmTitle")}
        body={t("fbRulesSureBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("fbRulesSureYes")}
        onCancel={() => setConfirmSave(false)}
        onConfirm={() => { setConfirmSave(false); setAskPw(true); }}
      />

      <ConfirmDialog
        open={confirmDiscard}
        icon={<span className="text-gold-300"><AlertTriangle size={36} /></span>}
        title={t("unsavedChangesTitle")}
        body={t("fbRulesDiscardBody")}
        cancelLabel={t("fbRulesKeepEditing")}
        confirmLabel={t("fbRulesDiscardYes")}
        confirmClassName="bg-gold-400 hover:bg-gold-300 text-black font-semibold shadow-sm"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          if (saved) {
            setHours(String(saved.close_after_hours));
            setMinutes(String(saved.edit_window_minutes));
            setVoidHours(String(saved.void_window_hours));
            setReturnDays(String(saved.return_edit_days));
          }
          setConfirmDiscard(false);
        }}
      />

      <StatusModal
        open={savedOk}
        type="success"
        title={t("successTitle")}
        message={t("fbRulesSaved")}
        okLabel={t("okLabel")}
        onClose={() => setSavedOk(false)}
        z={10100}
      />

      <PasswordConfirmDialog
        open={askPw}
        title={t("fbRulesConfirmTitle")}
        body={t("fbRulesConfirmBody")}
        confirmLabel={t("saveLabel")}
        onConfirm={save}
        onClose={() => setAskPw(false)}
      />
    </div>
  );
}
