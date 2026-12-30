'use client';

import { useEffect, useState } from 'react';
import styles from './FeedbackToast.module.css';

interface FeedbackToastProps {
  /** JPEG data URL of the page, or null if it could not be captured. */
  screenshot: string | null;
  paperUrl: string;
  errorMessage: string;
  onClose: () => void;
}

export function FeedbackToast({ screenshot, paperUrl, errorMessage, onClose }: FeedbackToastProps) {
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent'>('idle');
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
      className="fixed bottom-6 right-6 z-[9999] w-[340px] max-w-[calc(100vw-3rem)] p-4 rounded-2xl bg-[#0f1117] border border-[#232733] shadow-2xl text-left"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-[13px] font-semibold text-[#f5f5f7] leading-tight">Send feedback</h2>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8e8e93] hover:text-[#f5f5f7] text-xs transition-colors p-1 -m-1 cursor-pointer"
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      {screenshot && (
        // eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimise
        <img
          src={screenshot}
          alt="Screenshot of this page"
          className="block w-full max-h-[200px] object-cover rounded-lg border border-[#232733] mb-3"
        />
      )}

      <input
        type="text"
        value={paperUrl}
        readOnly
        required
        aria-label="Paper link"
        title={paperUrl}
        className="block w-full px-3 py-2 rounded-lg bg-white/[0.04] border border-[#232733] text-xs text-[#8e8e93] text-ellipsis cursor-not-allowed outline-none focus-visible:border-[#636369]"
      />

      <div className="flex items-center justify-end gap-3 mt-3">
        <p role="status" className={`flex-1 text-xs ${sendError ? 'text-[#ff8a80]' : 'text-[#9aa2b1]'}`}>
          {sendError ?? (status === 'sent' ? 'Thanks, we got it.' : '')}
        </p>
        <button type="button" onClick={send} disabled={status !== 'idle'} className={styles.send}>
          <span>{status === 'sending' ? 'Sending…' : status === 'sent' ? 'Sent' : 'Send'}</span>
        </button>
      </div>
    </div>
  );
}
