import { getFacebookLink } from "./FacebookLinkButton";
import React, { useState, useEffect } from "react";
import { Smartphone, MessageCircle, Copy, Check, ExternalLink, Send, X, Users } from "lucide-react";
import api, { apiErrorMessage } from "../../lib/api";
import Portal from "./Portal";
import { useLanguage } from "../../i18n/LanguageContext";
import StatusModal from "./StatusModal";

export interface AnnouncementPreviewData {
  event_id: number;
  facebook_title: string;
  facebook_body: string;
  sms_text: string;
  recipient_numbers: string[];
  recipient_count: number;
}

interface Props {
  open: boolean;
  preview: AnnouncementPreviewData | null;
  onClose: () => void;
}

export default function AnnouncementPreviewModal({ open, preview, onClose }: Props) {
  const { t } = useLanguage();
  const [tab, setTab] = useState<"sms" | "facebook">("sms");
  const [copied, setCopied] = useState(false);
  const [copiedNumbers, setCopiedNumbers] = useState(false);
  const [showNumbers, setShowNumbers] = useState(false);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (preview) {
      setTab("sms");
      setFeedback(null);
      setCopied(false);
      setCopiedNumbers(false);
      setShowNumbers(false);
    }
  }, [preview]);

  if (!open || !preview) return null;

  const smsText = preview.sms_text;
  const fbTitle = preview.facebook_title;
  const fbBody = preview.facebook_body;
  const fullFbPost = `${fbTitle}\n\n${fbBody}`.trim();
  const smsSegments = Math.max(1, Math.ceil(smsText.length / 160));

  const copyToClipboard = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyRecipientNumbers = async () => {
    await navigator.clipboard.writeText(preview.recipient_numbers.join(", "));
    setCopiedNumbers(true);
    setTimeout(() => setCopiedNumbers(false), 2000);
  };

  const openNativeSmsApp = async () => {
    await copyToClipboard(smsText);
    const body = encodeURIComponent(smsText);
    window.location.href = `sms:?body=${body}`;
  };

  const openFacebookExternal = async () => {
    await copyToClipboard(fullFbPost);
    const link = (await getFacebookLink()) || "https://www.facebook.com/";
    window.open(link, "_blank", "noopener,noreferrer");
  };

  const handleApiSendSms = async () => {
    setSending(true);
    setFeedback(null);
    try {
      const res = await api.post(`/events/${preview.event_id}/dispatch-sms`, { message: smsText });
      setFeedback({ type: "ok", text: res.data?.message || "SMS sent via gateway." });
    } catch (e) {
      setFeedback({ type: "err", text: apiErrorMessage(e, "Failed to send SMS.") });
    } finally {
      setSending(false);
    }
  };

  const handleApiPostFb = async () => {
    setSending(true);
    setFeedback(null);
    try {
      const res = await api.post(`/events/${preview.event_id}/dispatch-facebook`, {
        title: fbTitle,
        message: fbBody,
      });
      setFeedback({ type: "ok", text: res.data?.message || "Posted to Facebook Page." });
    } catch (e) {
      setFeedback({ type: "err", text: apiErrorMessage(e, "Failed to post to Facebook.") });
    } finally {
      setSending(false);
    }
  };

  const tabBtn = (on: boolean) =>
    `inline-flex flex-1 items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold transition max-sm:text-[13px] max-sm:font-semibold sm:flex-none sm:px-5 ${
      on ? "bg-[#4FBEB0] text-[#0B0F14] max-sm:bg-[#3B5B8F] max-sm:text-white" : "border border-white/10 bg-white/5 text-white/70 hover:text-white"
    }`;
  const ghostBtn = "inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-5 py-3 text-sm font-semibold text-white transition max-sm:text-[13px] max-sm:font-medium hover:bg-white/10";
  const primaryBtn = "inline-flex items-center justify-center gap-2 rounded-full bg-[#4FBEB0] px-6 py-3 text-sm font-bold text-[#0B0F14] transition max-sm:bg-[#3B5B8F] max-sm:text-[13px] max-sm:font-semibold max-sm:text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
  const box = "w-full whitespace-pre-wrap break-words rounded-2xl border border-white/10 bg-white/[0.04] p-4 sm:p-5 text-base leading-relaxed text-white/90 max-sm:text-[13px] select-all";

  // Same surface class the other dialogs use (bg-[#0A0E1A]), so the light theme turns the whole card white
  // instead of leaving a dark card with half-remapped boxes inside it.
  return (
    <Portal>
      <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm max-sm:px-6 sm:p-6" onClick={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("announcementPreviewTitle")}
          onClick={(e) => e.stopPropagation()}
          className="max-h-[92vh] w-full max-w-3xl space-y-6 overflow-y-auto rounded-[28px] border border-white/10 bg-[#0A0E1A] p-5 text-white shadow-2xl max-sm:px-6 sm:p-8"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-2xl font-extrabold max-sm:text-[18px] max-sm:font-semibold">{t("announcementPreviewTitle")}</h2>
              <p className="mt-1 text-sm text-white/60 max-sm:text-[12px] sm:text-base">
                Preview the generated announcement below, then copy or send it when ready.
              </p>
            </div>
            <button onClick={onClose} aria-label={t("closeBtnLabel")} className="shrink-0 rounded-full p-2.5 text-white/60 transition hover:bg-white/10 hover:text-white">
              <X className="h-6 w-6" />
            </button>
          </div>

          <div className="rounded-2xl border border-[#A3C0BC]/30 bg-[#A3C0BC]/10 px-5 py-4 text-sm leading-relaxed text-[#A3C0BC] max-sm:border-white/10 max-sm:bg-white/[0.04] max-sm:px-4 max-sm:py-3 max-sm:text-[12px] max-sm:text-white/70">
            <span className="font-bold">Event saved to the system.</span>{" "}
            Reminder: Announcements are no longer posted automatically. Review the message below and copy or send it to residents when ready (or close to skip).
          </div>

<div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={() => { setTab("sms"); setFeedback(null); }} className={tabBtn(tab === "sms")}>
              <Smartphone className="h-4 w-4" />
              SMS ({preview.recipient_count} with numbers)
            </button>
            <button type="button" onClick={() => { setTab("facebook"); setFeedback(null); }} className={tabBtn(tab === "facebook")}>
              <MessageCircle className="h-4 w-4" />
              Facebook Post
            </button>
          </div>

          {tab === "sms" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-white/60 max-sm:text-[12px]">
                <span className="font-semibold">SMS Message Preview</span>
                <span>{smsText.length} chars • {smsSegments} SMS segment(s)</span>
              </div>
              <div className={`${box} min-h-[7.5rem]`}>{smsText}</div>

{preview.recipient_count > 0 && (
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm max-sm:text-[12px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNumbers((v) => !v)}
                      aria-expanded={showNumbers}
                      className="inline-flex items-center gap-2 py-1 font-medium text-white/75 hover:text-white"
                    >
                      <Users className="h-4 w-4 text-[#A3C0BC]" />
                      {showNumbers ? "Hide" : "View"} {preview.recipient_count} reachable household number(s)
                    </button>
                    <button
                      type="button"
                      onClick={copyRecipientNumbers}
                      className="inline-flex items-center gap-1.5 py-1 font-semibold text-[#A3C0BC] hover:underline"
                    >
                      {copiedNumbers ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copiedNumbers ? "Copied Numbers" : "Copy Numbers"}
                    </button>
                  </div>
                  {showNumbers && (
                    <p className="mt-3 max-h-32 overflow-y-auto break-all border-t border-white/10 pt-3 leading-relaxed text-white/65">
                      {preview.recipient_numbers.join(", ")}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap sm:items-center">
                <button type="button" onClick={() => copyToClipboard(smsText)} className={ghostBtn}>
                  {copied ? <Check className="h-4 w-4 text-[#A3C0BC]" /> : <Copy className="h-4 w-4" />}
                  {copied ? "Copied" : "Copy Message"}
                </button>
                <button type="button" onClick={openNativeSmsApp} className={ghostBtn}>
                  <ExternalLink className="h-4 w-4" />
                  Open in Phone Messages
                </button>
                <button type="button" disabled={sending || !smsText.trim()} onClick={handleApiSendSms} className={`${primaryBtn} sm:ml-auto`}>
                  <Send className="h-4 w-4" />
                  {sending ? "Sending..." : "Send via SMS Gateway"}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <span className="mb-1.5 block text-sm font-semibold text-white/60 max-sm:text-[12px]">Post Headline</span>
                <div className="w-full break-words rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-base font-semibold text-white max-sm:text-[13px] select-all">
                  {fbTitle}
                </div>
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-semibold text-white/60 max-sm:text-[12px]">Post Body</span>
                <div className={`${box} min-h-[9rem]`}>{fbBody}</div>
              </div>
              <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap sm:items-center">
                <button type="button" onClick={() => copyToClipboard(fullFbPost)} className={ghostBtn}>
                  {copied ? <Check className="h-4 w-4 text-[#A3C0BC]" /> : <Copy className="h-4 w-4" />}
                  {copied ? "Copied Post" : "Copy Post"}
                </button>
                <button type="button" onClick={openFacebookExternal} className={ghostBtn}>
                  <ExternalLink className="h-4 w-4" />
                  Copy & Open Facebook
                </button>
                <button type="button" disabled={sending || !fbBody.trim()} onClick={handleApiPostFb} className={`${primaryBtn} sm:ml-auto`}>
                  <Send className="h-4 w-4" />
                  {sending ? "Posting..." : "Post via Page API"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* The result of a send/post is reported with the app's own status pop-up, like every other module. */}
      <StatusModal
        open={!!feedback}
        type={feedback?.type === "ok" ? "success" : "error"}
        title={feedback?.type === "ok" ? "Announcement sent" : "Could not send"}
        message={feedback?.text ?? ""}
        onClose={() => setFeedback(null)}
        z={90}
      />
    </Portal>
  );
}
