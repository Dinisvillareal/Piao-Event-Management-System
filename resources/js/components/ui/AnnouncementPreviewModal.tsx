import React, { useState, useEffect } from "react";
import { Smartphone, MessageCircle, Copy, Check, ExternalLink, Send, X, Users } from "lucide-react";
import api, { apiErrorMessage } from "../../lib/api";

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
    window.open("https://www.facebook.com/", "_blank", "noopener,noreferrer");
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-3xl border border-white/10 bg-[#0F1620] p-6 text-white shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold">Announcement Preview</h2>
            <p className="text-xs text-white/55">
              Preview the generated announcement below, then copy or send it when ready.
            </p>
          </div>
          <button onClick={onClose} className="rounded-full p-2 text-white/60 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="rounded-2xl border border-[#4FBEB0]/30 bg-[#4FBEB0]/10 px-4 py-2.5 text-xs text-[#7DD8CB] leading-relaxed">
          <span className="font-bold">Event saved to the system.</span>{" "}
          Reminder: Announcements are no longer posted automatically. Review the message below and copy or send it to residents when ready (or close to skip).
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => { setTab("sms"); setFeedback(null); }}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold transition ${
              tab === "sms" ? "bg-[#4FBEB0] text-[#0B0F14]" : "bg-white/5 text-white/70 hover:text-white"
            }`}
          >
            <Smartphone className="h-4 w-4" />
            SMS ({preview.recipient_count} households)
          </button>
          <button
            type="button"
            onClick={() => { setTab("facebook"); setFeedback(null); }}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold transition ${
              tab === "facebook" ? "bg-[#4FBEB0] text-[#0B0F14]" : "bg-white/5 text-white/70 hover:text-white"
            }`}
          >
            <MessageCircle className="h-4 w-4" />
            Facebook Post
          </button>
        </div>

        {tab === "sms" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-white/60">
              <span>SMS Message Preview</span>
              <span>{smsText.length} chars • {smsSegments} SMS segment(s)</span>
            </div>
            <div className="w-full whitespace-pre-wrap rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-sm text-white/90 leading-relaxed select-all">
              {smsText}
            </div>

            {preview.recipient_count > 0 && (
              <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setShowNumbers((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-white/70 hover:text-white"
                  >
                    <Users className="h-3.5 w-3.5 text-[#4FBEB0]" />
                    {showNumbers ? "Hide" : "View"} {preview.recipient_count} household number(s)
                  </button>
                  <button
                    type="button"
                    onClick={copyRecipientNumbers}
                    className="inline-flex items-center gap-1 text-[#4FBEB0] hover:underline font-semibold"
                  >
                    {copiedNumbers ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedNumbers ? "Copied Numbers" : "Copy Numbers"}
                  </button>
                </div>
                {showNumbers && (
                  <p className="mt-2 max-h-20 overflow-y-auto break-all text-white/60 leading-relaxed">
                    {preview.recipient_numbers.join(", ")}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => copyToClipboard(smsText)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold hover:bg-white/10"
              >
                {copied ? <Check className="h-4 w-4 text-[#4FBEB0]" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied" : "Copy Message"}
              </button>
              <button
                type="button"
                onClick={openNativeSmsApp}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold hover:bg-white/15"
              >
                <ExternalLink className="h-4 w-4" />
                Open in Phone Messages
              </button>
              <button
                type="button"
                disabled={sending || !smsText.trim()}
                onClick={handleApiSendSms}
                className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#4FBEB0] px-4 py-2 text-xs font-bold text-[#0B0F14] hover:opacity-90 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {sending ? "Sending..." : "Send via SMS Gateway"}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <span className="block text-xs text-white/60 mb-1">Post Headline</span>
              <div className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-sm font-semibold text-white select-all">
                {fbTitle}
              </div>
            </div>
            <div>
              <span className="block text-xs text-white/60 mb-1">Post Body</span>
              <div className="w-full whitespace-pre-wrap rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-sm text-white/90 leading-relaxed select-all">
                {fbBody}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => copyToClipboard(fullFbPost)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-xs font-semibold hover:bg-white/10"
              >
                {copied ? <Check className="h-4 w-4 text-[#4FBEB0]" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied Post" : "Copy Post"}
              </button>
              <button
                type="button"
                onClick={openFacebookExternal}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold hover:bg-white/15"
              >
                <ExternalLink className="h-4 w-4" />
                Copy & Open Facebook
              </button>
              <button
                type="button"
                disabled={sending || !fbBody.trim()}
                onClick={handleApiPostFb}
                className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-[#4FBEB0] px-4 py-2 text-xs font-bold text-[#0B0F14] hover:opacity-90 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {sending ? "Posting..." : "Post via Page API"}
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-medium ${
              feedback.type === "ok"
                ? "bg-[#4FBEB0]/15 text-[#7DD8CB] border border-[#4FBEB0]/30"
                : "bg-red-500/15 text-red-300 border border-red-500/30"
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
}