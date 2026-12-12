import { useEffect, useState } from "react";
import { Clock, Lock, Save, ShieldCheck } from "lucide-react";
import api from "../../../lib/api";
import { useLanguage } from "../../../i18n/LanguageContext";
import PasswordConfirmDialog from "../../../components/auth/PasswordConfirmDialog";
import ConfirmDialog from "../../../components/ui/ConfirmDialog";
import StatusModal from "../../../components/ui/StatusModal";
import SectionCard from "../../../components/ui/SectionCard";
import Skeleton from "../../../components/ui/Skeleton";

type Rules = { close_after_hours: number; edit_window_minutes: number };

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
// event and how long they can still edit it. Everyone on staff can read the
// rules; only Head Staff can change them (and must re-enter their password).
export default function FeedbackRulesView({ isHeadStaff }: { isHeadStaff: boolean }) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState<Rules | null>(null);
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [askPw, setAskPw] = useState(false);
  // Each rule card saves on its own: which one is waiting for confirmation.
  const [pending, setPending] = useState<"hours" | "minutes" | "both" | null>(null);
  // "Are you sure?" -> password -> success popup; Cancel asks before throwing edits away (same as Returns).
  const [confirmSave, setConfirmSave] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    api.get("/settings/feedback-rules")
      .then((res) => {
        setSaved(res.data);
        setHours(String(res.data.close_after_hours));
        setMinutes(String(res.data.edit_window_minutes));
      })
      .catch(() => setSaved({ close_after_hours: 12, edit_window_minutes: 30 }));
  }, []);

  const h = clamp(parseInt(hours, 10) || 0, 0, 720);
  const m = clamp(parseInt(minutes, 10) || 0, 0, 1440);
  const validH = h >= 1;
  const validM = /^\d+$/.test(minutes);
  const dirtyH = !!saved && h !== saved.close_after_hours;
  const dirtyM = !!saved && m !== saved.edit_window_minutes;

  const save = async (password: string) => {
    if (!saved || !pending) return;
    const res = await api.put("/settings/feedback-rules", {
      close_after_hours: pending !== "minutes" ? h : saved.close_after_hours,
      edit_window_minutes: pending !== "hours" ? m : saved.edit_window_minutes,
      password,
    });
    setSaved(res.data);
    if (pending !== "minutes") setHours(String(res.data.close_after_hours));
    if (pending !== "hours") setMinutes(String(res.data.edit_window_minutes));
    setAskPw(false);
    setPending(null);
    setSavedOk(true);
  };

  const input = "w-32 max-sm:w-24 rounded-full border border-white/20 bg-transparent px-4 py-3 max-sm:py-2.5 text-center text-2xl max-sm:text-xl font-normal text-white focus:border-white/40 focus:outline-none disabled:opacity-60";
  const chip = (on: boolean) =>
    `rounded-full border px-4 py-1.5 max-sm:px-4 max-sm:py-2 text-sm font-normal transition disabled:cursor-not-allowed disabled:opacity-60 ${
      on ? "mail-tab-on border-transparent" : "border-white/20 text-white/70 hover:bg-white/10 hover:text-white"
    }`;

  const actions = (field: "hours" | "minutes") => {
    const dirty = field === "hours" ? dirtyH : dirtyM;
    const valid = field === "hours" ? validH : validM;
    return (
      <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-5 max-sm:hidden">
        <button
          type="button"
          disabled={!(valid && dirty)}
          onClick={() => { setPending(field); setConfirmSave(true); }}
          className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-[#3B5B8F] text-sm font-normal text-white transition hover:bg-[#324F7E] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:hover:bg-white/10"
        >
          <Save className="h-4 w-4" /> {t("saveLabel")}
        </button>
        {dirty && (
          <button
            type="button"
            onClick={() => {
              if (!saved) return;
              if (field === "hours") setHours(String(saved.close_after_hours));
              else setMinutes(String(saved.edit_window_minutes));
            }}
            className="h-12 w-full rounded-full border border-white/20 text-sm font-normal text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            {t("cancelLabel")}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="-m-3 sm:-m-6 min-h-[calc(100dvh-73px)] dash-canvas p-4 sm:p-8">
      <div className="dash-card rep-plain mb-6 rounded-[32px] p-5 max-sm:hidden sm:p-6">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl page-title-gradient page-title-fit">{t("fbRulesTitle")}</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-white/55">{t("fbRulesSubtitle")}</p>
      </div>

      <div className="space-y-6">
        {!isHeadStaff && (
          <p className="flex items-center gap-2.5 rounded-xl border border-white/20 px-4 py-3 text-sm text-white/70">
            <Lock className="h-4 w-4 shrink-0" /> {t("fbRulesHeadOnly")}
          </p>
        )}

        {!saved ? (
          <div className="space-y-6" aria-busy="true">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-0">
              <div className="lg:pr-8"><SectionCard icon={<Clock className="h-5 w-5" />} title={t("fbRuleCloseTitle")} desc={t("fbRuleCloseDesc")} className="h-full" plain>
                <RuleSkeleton chips={5} />
              </SectionCard></div>
              <div className="lg:border-l lg:border-white/15 lg:pl-8"><SectionCard icon={<ShieldCheck className="h-5 w-5" />} title={t("fbRuleEditTitle")} desc={t("fbRuleEditDesc")} className="h-full" plain>
                <RuleSkeleton chips={5} />
              </SectionCard></div>
            </div>
            <section className="dash-card rep-plain rounded-[32px] p-5 sm:p-6">
              <Skeleton className="h-3.5 w-40" />
              <div className="mt-4 space-y-3">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-5 w-2/3" />
              </div>
            </section>
            {isHeadStaff && <Skeleton className="h-[54px] w-full !rounded-full" />}
          </div>
        ) : (
          <form onSubmit={(e) => e.preventDefault()} noValidate className="space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-0">
              <div className="lg:pr-8"><SectionCard icon={<Clock className="h-5 w-5" />} title={t("fbRuleCloseTitle")} desc={t("fbRuleCloseDesc")} className="h-full" plain>
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, "").slice(0, 3))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleCloseTitle")} />
                  <span className="text-base max-sm:text-[15px] font-normal text-white/70">{t("fbUnitHours")}</span>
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
                {isHeadStaff && actions("hours")}
              </SectionCard></div>

              <div className="lg:border-l lg:border-white/15 lg:pl-8"><SectionCard icon={<ShieldCheck className="h-5 w-5" />} title={t("fbRuleEditTitle")} desc={t("fbRuleEditDesc")} className="h-full" plain>
                <div className="flex flex-wrap items-center gap-3">
                  <input type="text" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 4))} disabled={!isHeadStaff} className={input} aria-label={t("fbRuleEditTitle")} />
                  <span className="text-base max-sm:text-[15px] font-normal text-white/70">{t("fbUnitMinutes")}</span>
                </div>
                {isHeadStaff && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {[0, 15, 30, 60, 120].map((v) => (
                      <button key={v} type="button" onClick={() => setMinutes(String(v))} className={chip(m === v && minutes !== "")}>{v === 0 ? t("fbNoEdits") : `${v} ${t("fbShortMinutes")}`}</button>
                    ))}
                  </div>
                )}
                <p className="mt-4 text-sm text-white/45">{t("fbRuleRange").replace("{a}", "0").replace("{b}", "1440")} · {t("fbRuleZeroNote")}</p>
                {isHeadStaff && actions("minutes")}
              </SectionCard></div>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-normal uppercase tracking-wide text-white/45">{t("fbRulePreview")}</p>
              <ul className="space-y-1.5 text-sm text-white/60">
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />{t("fbPreviewClose").replace("{n}", String(h || 0))}</li>
                <li className="flex items-start gap-2.5"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />{m > 0 ? t("fbPreviewEdit").replace("{n}", String(m)) : t("fbPreviewNoEdit")}</li>
              </ul>
            </div>

            {isHeadStaff && (
              <div className="flex flex-col gap-3 sm:hidden">
                <button
                  type="button"
                  disabled={!((dirtyH || dirtyM) && validH && validM)}
                  onClick={() => { setPending("both"); setConfirmSave(true); }}
                  className="inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-[#3B5B8F] text-sm font-normal text-white transition hover:bg-[#324F7E] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:hover:bg-white/10"
                >
                  <Save className="h-4 w-4" /> {t("saveLabel")}
                </button>
                {(dirtyH || dirtyM) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!saved) return;
                      setHours(String(saved.close_after_hours));
                      setMinutes(String(saved.edit_window_minutes));
                    }}
                    className="h-12 w-full rounded-full border border-white/20 text-sm font-normal text-white/80 transition hover:bg-white/10 hover:text-white"
                  >
                    {t("cancelLabel")}
                  </button>
                )}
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
        onCancel={() => { setConfirmSave(false); setPending(null); }}
        onConfirm={() => { setConfirmSave(false); setAskPw(true); }}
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
        onClose={() => { setAskPw(false); setPending(null); }}
      />
    </div>
  );
}
