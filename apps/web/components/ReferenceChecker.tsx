'use client';

import React, { useRef, useState } from 'react';
import type { CheckedReference, Finding } from '@/lib/integrity/checkReferences';
import { annotateBibtex, isBibtex } from '@/lib/integrity/bibliography';
import { describeNotice, formatDate } from '@/lib/integrity/describe';
import { groupReferences, wasFullyChecked } from '@/lib/integrity/groupReferences';

const LINK = 'text-brand-primary underline underline-offset-2';

function FindingText({ finding }: { finding: Finding }) {
  switch (finding.kind) {
    case 'other_paper': return <>The DOI leads to a record titled “{finding.title}”.</>;
    case 'unknown_doi': return <>This DOI does not exist. Check it for a typing mistake.</>;
    case 'found_doi': return (
      <>No DOI in your list. Crossref has <a className={LINK} href={`https://doi.org/${finding.doi}`} target="_blank" rel="noopener noreferrer">{finding.doi}</a> for “{finding.title}”.</>
    );
    case 'no_record': return finding.expected
      ? <>No matching record in Crossref. Most journal papers have one, so check that this paper exists and that its title and author are right. NeurIPS, ICLR and some other venues do not register theirs.</>
      : <>No matching record in Crossref. That is normal for books, reports and websites. For a paper, check that the details are right.</>;
    case 'ambiguous': return <>Several Crossref records have this title and author. Add the DOI of the one you mean.</>;
    case 'not_checked': return (
      <>{{
        limit: 'Not searched, because this list has too many references without a DOI.',
        time: 'Not searched, because the registries were slow. Check this reference again on its own.',
        unavailable: 'Could not be checked, because a registry did not respond.',
        not_listed: 'The DOI exists, but Crossref and OpenAlex do not list it, so it could not be checked.',
      }[finding.why]}</>
    );
    case 'published': return (
      <>
        You cite the preprint. A published version is listed in{' '}
        <a className={LINK} href={finding.url} target="_blank" rel="noopener noreferrer">{finding.venue}</a>.
        {finding.retracted && ' OpenAlex marks that work as retracted.'}
      </>
    );
  }
}

function Group({ title, note, references }: { title: string; note?: string; references: CheckedReference[] }) {
  if (references.length === 0) return null;
  return (
    <section>
      <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary font-semibold">{title} ({references.length})</h2>
      {note && <p className="text-xs text-muted-foreground mt-1.5">{note}</p>}
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {references.map((reference, index) => (
          <li key={`${reference.key}-${index}`} className="py-3.5 text-sm leading-relaxed">
            <p className="text-foreground">{reference.title ?? reference.doi}</p>
            <p className="text-xs font-mono text-muted-foreground mt-0.5 break-all">{reference.key}{reference.doi ? ` · ${reference.doi}` : ''}</p>
            {reference.status?.notices.map((notice) => (
              <p key={`${notice.kind}-${notice.doi}`} className="mt-1.5 text-foreground font-medium">
                {describeNotice(notice)}{' '}
                {notice.doi && <a className={`${LINK} font-normal`} href={`https://doi.org/${notice.doi}`} target="_blank" rel="noopener noreferrer">Read the notice</a>}
              </p>
            ))}
            {reference.findings.map((finding) => (
              <p key={finding.kind} className="mt-1.5 text-muted-foreground"><FindingText finding={finding} /></p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The user's own file with found DOIs added, and a comment above entries that need attention. */
function correctedFile(text: string, references: CheckedReference[]): string {
  return annotateBibtex(text, references.map((reference) => {
    const found = reference.findings.find((finding) => finding.kind === 'found_doi');
    const serious = reference.status?.notices.map(describeNotice) ?? [];
    const other = reference.findings.find((finding) => finding.kind === 'other_paper');
    if (other) serious.push(`The DOI leads to a record titled "${other.title}".`);
    return { key: reference.key, doi: found?.doi, comment: serious.join(' ') || undefined };
  }));
}

export function ReferenceChecker() {
  const [text, setText] = useState('');
  const [checkedText, setCheckedText] = useState('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [references, setReferences] = useState<CheckedReference[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const check = async () => {
    setRunning(true);
    setError(null);
    setReferences(null);
    setProgress({ done: 0, total: 0 });
    try {
      const response = await fetch('/api/references', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => null))?.error);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      let finished = false;
      for (;;) {
        const { done, value } = await reader.read();
        buffer += value ?? '';
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line);
          if (event.type === 'progress') setProgress(event);
          if (event.type === 'error') throw new Error(event.message);
          if (event.type === 'result') {
            finished = true;
            setCheckedText(text);
            setReferences(event.references);
          }
        }
        if (done) break;
      }
      if (!finished) throw new Error('The connection closed before the check finished. Please try again.');
    } catch (failure) {
      const message = failure instanceof Error && !(failure instanceof TypeError) && failure.message;
      setError(message || 'The check could not be completed. Please try again.');
    } finally {
      setRunning(false);
    }
  };

  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([correctedFile(checkedText, references ?? [])], { type: 'application/x-bibtex' }));
    link.download = 'references-checked.bib';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const groups = references && groupReferences(references);
  const checkedOn = references?.map(({ status }) => status?.checkedAt).filter(Boolean).sort()[0] ?? null;

  return (
    <>
      <label htmlFor="references" className="block text-sm font-semibold mb-2">BibTeX, or one reference or DOI per line</label>
      <textarea
        id="references"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={10}
        spellCheck={false}
        placeholder={'@article{key,\n  title = {…},\n  doi = {10.1038/…}\n}'}
        className="w-full rounded-2xl border border-border bg-card p-4 text-xs font-mono leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary resize-y"
      />
      <input
        ref={fileInput}
        type="file"
        accept=".bib,.txt"
        className="hidden"
        aria-label="Reference file"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) setText(await file.text());
        }}
      />
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <button type="button" onClick={check} disabled={running || !text.trim()} className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed">
          {running ? 'Checking…' : 'Check references'}
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} disabled={running} className="btn-ghost">Choose a file</button>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed mt-4">
        Archyve does not store your list. Its DOIs, titles and authors are sent to Crossref, OpenAlex and doi.org to look them up.
      </p>

      <div aria-live="polite" className="mt-10">
        {running && (
          <p className="text-sm text-muted-foreground">
            {progress.total > 0 ? `Searching by title: ${progress.done} of ${progress.total}` : 'Looking up DOIs…'}
          </p>
        )}
        {error && <p role="alert" className="text-sm text-foreground">{error}</p>}
        {groups && references && (
          <div className="space-y-10">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <p className="text-sm leading-relaxed max-w-md">
                {groups.attention.length > 0
                  ? `${groups.attention.length} of ${references.length} references need your attention.`
                  : groups.unchecked.length === references.length
                    ? 'None of these references could be fully checked.'
                    : `No known problem was found in ${references.length - groups.unchecked.length} of ${references.length} references.`}
                {groups.unchecked.length > 0 && groups.unchecked.length < references.length && ` ${groups.unchecked.length} could not be fully checked.`}
              </p>
              {isBibtex(checkedText) && (
                <button type="button" onClick={download} className="btn-ghost">Download checked .bib</button>
              )}
            </div>
            <Group title="Needs attention" references={groups.attention} />
            <Group title="Corrected" note="Read the correction before you rely on the affected part." references={groups.corrected} />
            <Group title="Could be updated" note="Suggestions only. Keep the preprint if you mean that exact version." references={groups.update} />
            <Group title="Could not be fully checked" references={groups.unchecked} />
            {groups.clear.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  No problem found in {groups.clear.length} {groups.clear.length === 1 ? 'reference' : 'references'}
                </summary>
                <ul className="mt-3 space-y-1.5 text-xs text-muted-foreground">
                  {groups.clear.map((reference, index) => (
                    <li key={`${reference.key}-${index}`}>
                      {reference.title ?? reference.doi}{wasFullyChecked(reference) ? '' : ' (checked in one registry only)'}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-5">
              Checked against Crossref, including Retraction Watch, and OpenAlex{checkedOn ? ` on ${formatDate(checkedOn)}` : ''}. Finding nothing does not
              prove a paper is sound: recent notices can be missing, and notices for preprints are rarely recorded. This check does not read the papers.
            </p>
          </div>
        )}
      </div>
    </>
  );
}
