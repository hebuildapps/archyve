'use client';

import { useEffect, useState } from 'react';
import { Lock, X } from 'lucide-react';

// Share of real size the screenshot preview is shown at, so the error stays readable
const PREVIEW_SCALE = 0.64;

function describeBrowser(): string {
  const ua = navigator.userAgent;
  const browser = [['Edg/', 'Edge'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([token]) => ua.includes(token));
  const system = [['Android', 'Android'], ['iPhone', 'iOS'], ['iPad', 'iPadOS'], ['Windows', 'Windows'], ['Mac OS', 'macOS'], ['Linux', 'Linux']].find(([token]) => ua.includes(token));
  return [browser?.[1] ?? 'Unknown browser', system?.[1]].filter(Boolean).join(' on ');
}

interface FeedbackToastProps {
  /** JPEG data URL of the page, or null if it could not be captured. */
  screenshot: string | null;
  paperUrl: string;
  errorMessage: string;
  onClose: () => void;
}

export function FeedbackToast({ screenshot, paperUrl, errorMessage, onClose }: FeedbackToastProps) {
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [details] = useState(() => [
    ['Error', errorMessage],
    ['Browser', describeBrowser()],
    ['Time', new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })],
  ]);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'sent') return;
    const timer = setTimeout(onClose, 2500);
    return () => clearTimeout(timer);
  }, [status, onClose]);

  const send = async () => {
    setStatus('sending');
    setSendError(null);
    try {
      const form = new FormData();
      form.append('paperUrl', paperUrl);
      form.append('errorMessage', errorMessage);
      if (screenshot) {
        form.append('screenshot', await (await fetch(screenshot)).blob(), 'screenshot.jpg');
      }
      const res = await fetch('/api/feedback', { method: 'POST', body: form });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error);
      }
      setStatus('sent');
    } catch (err) {
      setSendError((err instanceof Error && err.message) || 'Could not send feedback');
      setStatus('idle');
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Send feedback"
      className="fixed bottom-6 right-6 z-[9999] w-[380px] max-w-[calc(100vw-3rem)] max-h-[calc(100dvh-3rem)] overflow-y-auto rounded-2xl bg-[#0f1117] border border-[#232733] shadow-2xl text-left"
    >
      <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3">
        <div>
          <h2 className="text-[13px] font-semibold text-[#f5f5f7] leading-tight">Send feedback</h2>
          <p className="text-xs text-[#9aa2b1] mt-1 leading-relaxed">
            Tell us this paper failed. Here is what we&apos;ll receive.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8e8e93] hover:text-[#f5f5f7] transition-colors p-1 -m-1 cursor-pointer"
          aria-label="Close"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-4 pb-4 space-y-3">
        {screenshot && (
          <div className="relative h-[160px] overflow-hidden rounded-lg border border-[#232733] bg-[#0d0d0f]">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimise */}
            <img
              src={screenshot}
              alt="Screenshot of this page"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 max-w-none"
              style={{ width: `max(100%, ${Math.round(window.innerWidth * PREVIEW_SCALE)}px)` }}
            />
          </div>
        )}

        <label className="block">
          <span className="block text-[11px] text-[#9aa2b1] mb-1.5">Paper link</span>
          <span className="relative block">
            <input
              type="text"
              value={paperUrl}
              readOnly
              required
              title={paperUrl}
              className="block w-full pl-3 pr-8 py-2 rounded-lg bg-white/[0.04] border border-[#232733] text-xs text-[#8e8e93] text-ellipsis cursor-not-allowed outline-none focus-visible:border-[#636369]"
            />
            <Lock className="absolute right-3 top-1/2 -translate-y-1/2 w-3 h-3 text-[#636369] pointer-events-none" />
          </span>
        </label>

        <dl className="space-y-1.5 text-xs">
          {details.map(([label, value]) => (
            <div key={label} className="flex gap-3">
              <dt className="w-14 shrink-0 text-[#9aa2b1]">{label}</dt>
              <dd className="min-w-0 break-words text-[#d6d8de]">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="flex items-center justify-end gap-3 px-4 py-3 border-t border-[#232733]">
        <p role="status" className={`flex-1 text-xs ${sendError ? 'text-[#ff8a80]' : 'text-[#9aa2b1]'}`}>
          {sendError ?? (status === 'sent' ? 'Thanks, we got it.' : '')}
        </p>
        <button
          type="button"
          onClick={send}
          disabled={status !== 'idle'}
          className="px-5 py-2 rounded-xl text-xs font-medium bg-[#B7FF38] text-black hover:bg-[#a6ec2e] transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default"
        >
          {status === 'sending' ? 'Sending…' : status === 'sent' ? 'Sent' : 'Send'}
        </button>
      </div>
    </div>
  );
}
