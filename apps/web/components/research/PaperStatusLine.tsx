'use client';

import React, { useEffect, useState } from 'react';
import { describeNoNotices, describeNotice } from '@/lib/integrity/describe';
import type { PaperStatus } from '@/lib/integrity/status';

interface PaperStatusLineProps {
  doi?: string | null;
  /** The link the reader opened, which can name an older arXiv version. */
  openedUrl: string;
}

type Loaded = { doi: string; status: PaperStatus | null; latestVersion: number | null };

/** Whether the paper has been retracted, corrected, republished or replaced by a newer version. */
export function PaperStatusLine({ doi, openedUrl }: PaperStatusLineProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!doi) return;
    const abort = new AbortController();
    fetch(`/api/status?doi=${encodeURIComponent(doi)}`, { signal: abort.signal })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((body) => {
        if (!abort.signal.aborted) setLoaded({ doi, status: body?.status ?? null, latestVersion: body?.latestVersion ?? null });
      });
    return () => abort.abort();
  }, [doi]);

  if (!doi) return null;
  const line = 'text-xs text-muted-foreground leading-relaxed';
  if (loaded?.doi !== doi) return <p className={`${line} mb-8`}>Checking for retractions and newer versions…</p>;

  const { status, latestVersion } = loaded;
  if (!status) return <p className={`${line} mb-8`}>Retractions could not be checked right now.</p>;

  const openedVersion = Number(openedUrl.match(/arxiv\.org\/[a-z]+\/[^?#]*?v(\d+)(?:\.pdf)?(?:[/?#]|$)/i)?.[1]) || null;
  const outdated = openedVersion && latestVersion && openedVersion < latestVersion;
  const serious = status.notices.some(({ kind }) => kind !== 'correction');

  return (
    <section aria-label="Paper status" className="mb-8 space-y-2">
      {status.notices.length > 0 ? (
        <ul className={`rounded-2xl border bg-card p-4 space-y-1.5 text-sm leading-relaxed ${serious ? 'border-red-600/60 dark:border-red-400' : 'border-border'}`}>
          {status.notices.map((notice) => (
            <li key={`${notice.kind}-${notice.doi}`} className={`text-foreground ${notice.kind === 'correction' ? '' : 'font-semibold'}`}>
              {describeNotice(notice)}{' '}
              {notice.doi && (
                <a href={`https://doi.org/${notice.doi}`} target="_blank" rel="noopener noreferrer" className="text-brand-primary font-normal underline underline-offset-2">
                  Read the notice
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={line}>{describeNoNotices(status)}</p>
      )}
      {status.published && (
        <p className={line}>
          This is a preprint. A published version is listed in{' '}
          <a href={status.published.url} target="_blank" rel="noopener noreferrer" className="text-brand-primary underline underline-offset-2">
            {status.published.venue}
          </a>.
          {status.published.retracted && <strong className="text-foreground"> OpenAlex marks this work as retracted.</strong>}
        </p>
      )}
      {outdated && (
        <p className={line}>
          Your link is to version {openedVersion}. Version {latestVersion} is the latest.
        </p>
      )}
    </section>
  );
}
