import { useState } from "react";
import { Phone, Home, Pencil } from "lucide-react";
import api, { apiErrorMessage } from "../../lib/api";
import { useLanguage } from "../../i18n/LanguageContext";
import Skeleton from "../ui/Skeleton";
import StatusModal from "../ui/StatusModal";
import ConfirmDialog from "../ui/ConfirmDialog";

/**
 * Phones: "My Profile" as plain lines (address, contact number, age, household), the same on the staff
 * My Account page and the member Settings page. The contact number is the one line a person can edit.
 */
export default function PhoneProfileSection({ userId, profile, onContactSaved }: {
  userId: number | string;
  profile: any | null;
  onContactSaved: (contact: string) => void;
}) {
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const current = (profile?.contact_number || "").replace(/\D/g, "");
  const unchanged = value === current;

  const openEdit = () => { setValue(current.slice(0, 11)); setError(""); setEditing(true); };
  const requestSave = () => {
    const digits = value.replace(/\D/g, "");
    if (!digits) return setError(t("contactNumberRequired"));
    if (!digits.startsWith("09")) return setError(t("contactNumberMustStart09"));
    if (digits.length !== 11) return setError(t("mustBe11Digits"));
    setConfirmOpen(true);
  };
  const save = async () => {
    setConfirmOpen(false);
    setSaving(true);
    try {
      await api.patch(`/users/${userId}/contact-number`, { contact_number: value.replace(/\D/g, "") });
      onContactSaved(value.replace(/\D/g, ""));
      setEditing(false);
    } catch (e: any) {
      setError(e?.response?.data?.errors?.contact_number?.[0] || apiErrorMessage(e) || t("updateFailed"));
    } finally {
      setSaving(false);
    }
  };

  const line = "profile-line flex items-center justify-between gap-3 py-3";
  const label = "flex items-center gap-1.5 text-sm text-white/50";
  const val = "min-w-0 break-words text-right text-sm text-white";

  return (
    <div className="sm:hidden">
      <h2 className="text-lg font-black text-white">{t("myProfile")}</h2>
      <p className="mt-0.5 text-sm text-white/50">{t("memProfileDesc")}</p>
      {!profile ? (
        <div className="mt-4 space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
      ) : (
        <div className="mt-3">
          <div className={line}><span className={label}>{t("addressLabel")}</span><span className={val}>{profile.address || t("notSet")}</span></div>

          {!editing ? (
            <div className={line}>
              <span className={label}><Phone className="h-3.5 w-3.5" /> {t("contactNumberLabel")}</span>
              <span className="flex items-center gap-2">
                <span className="text-sm text-white">{profile.contact_number || t("notSet")}</span>
                <button type="button" onClick={openEdit} title={t("editLabel")} className="-my-1 -mr-2 inline-flex h-8 w-8 items-center justify-center rounded-full text-white/40 transition hover:bg-white/10">
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          ) : (
            <div className="profile-line py-3">
              <span className="text-sm text-white/50">{t("contactNumberLabel")}</span>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                value={value}
                onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 11))}
                placeholder={t("contactNumberPlaceholder")}
                disabled={saving}
                className="add-field mt-2 h-11 w-full rounded-full bg-white/10 px-4 text-sm text-white placeholder-white/40 focus:outline-none"
              />
              <div className="mt-3 flex gap-2">
                <button type="button" onClick={requestSave} disabled={saving || !value.trim() || unchanged} className="h-10 flex-1 rounded-full border border-[#3B5B8F] bg-[#3B5B8F] text-sm font-semibold !text-white transition hover:bg-[#324F7E] disabled:opacity-50">
                  {saving ? t("savingLabel") : t("saveLabel")}
                </button>
                <button type="button" onClick={() => setEditing(false)} disabled={saving} className="file-btn h-10 flex-1 rounded-full text-sm font-semibold transition disabled:opacity-50">
                  {t("cancelLabel")}
                </button>
              </div>
            </div>
          )}

          <div className={line}>
            <span className={label}>{t("ageLabel")}</span>
            <span className={val}>{profile.age != null ? `${profile.age} ${t("yrsOld")}` : t("notSet")}{profile.age_group ? ` · ${profile.age_group}` : ""}</span>
          </div>
          <div className={line}>
            <span className={label}><Home className="h-3.5 w-3.5" /> {t("householdLabel")}</span>
            <span className={val}>{profile.household ? profile.household.code : t("notSet")}</span>
          </div>
        </div>
      )}

      <StatusModal open={!!error} type="error" title={t("errorLabel")} message={error} okLabel={t("okLabel")} onClose={() => setError("")} />
      <ConfirmDialog
        open={confirmOpen}
        icon={<Phone size={32} />}
        title={t("confirmUpdateContactTitle")}
        body={t("confirmUpdateContactBody")}
        cancelLabel={t("cancelLabel")}
        confirmLabel={t("yesUpdate")}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={save}
      />
    </div>
  );
}
