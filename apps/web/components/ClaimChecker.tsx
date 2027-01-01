'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ClaimResult, Verdict } from '@/lib/integrity/claimPrompt';
import { PaperStatusLine } from '@/components/research/PaperStatusLine';
import { keyStore } from '@/lib/security/AIKeyStore';

type Answer = { paper: { title: string | null; url: string; doi: string | null; read: 'full_text' | 'abstract'; readAll: boolean }; results: ClaimResult[] };

const LINK = 'text-brand-primary underline underline-offset-2';

const verdictText = (verdict: Verdict, read: 'full_text' | 'abstract') => ({
  supported: 'This passage seems to say so',
  partly: 'This passage covers part of it',
  differs: 'This passage may say something different',
  not_found: read === 'abstract' ? 'Not in the abstract' : 'No matching passage found',
  unsure: 'Could not decide',
})[verdict];

function Result({ result, read }: { result: ClaimResult; read: 'full_text' | 'abstract' }) {
  return (
    <li className="py-5 text-sm leading-relaxed">
      <p className="text-foreground">{result.claim}</p>
      <p className={`mt-2 font-semibold ${result.verdict === 'supported' ? 'text-brand-primary' : 'text-foreground'}`}>
        {verdictText(result.verdict, read)}
      </p>
      {result.quote && (
        <figure className="mt-3 border-l-2 border-brand-primary/60 pl-4">
          <blockquote className="text-foreground max-w-[68ch]">“{result.quote}”</blockquote>
          <figcaption className="mt-1 text-xs text-muted-foreground">
            {result.section ? `${result.section}. ` : ''}
            {result.link && <a className={LINK} href={result.link} target="_blank" rel="noopener noreferrer">Read it in the paper</a>}
          </figcaption>
        </figure>
      )}
      {result.explanation && <p className="mt-2 text-muted-foreground max-w-[68ch]">{result.explanation}</p>}
      {result.verdict === 'not_found' && (
        <p className="mt-0.5 text-muted-foreground max-w-[68ch]">
          {read === 'abstract' ? 'The full text could not be read here, so the claim may still be in it.' : 'This can be a wrong citation, or a passage the search missed. Look in the paper before you change it.'}
        </p>
      )}
    </li>
  );
}

export function ClaimChecker() {
  const [paper, setPaper] = useState('');
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [hasKey, setHasKey] = useState(true);
  useEffect(() => { setHasKey(Boolean(keyStore.getApiKey())); }, []);

  const claims = text.split('\n').map((line) => line.trim()).filter(Boolean);

  const check = async (event: React.FormEvent) => {
    event.preventDefault();
    setRunning(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await fetch('/api/claims', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json', 'x-ai-key': keyStore.getApiKey() ?? '',
          'x-ai-provider': keyStore.getProvider(), 'x-ai-model': keyStore.getModel(),
        },
        body: JSON.stringify({ paper, claims }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.results) throw new Error(body?.error ?? 'The check could not be completed. Please try again.');
      setAnswer(body);
    } catch (failure) {
      setError(failure instanceof Error && !(failure instanceof TypeError) ? failure.message : 'The check could not be completed. Please try again.');
    } finally {
      setRunning(false);
    }
  };

  const field = 'w-full rounded-2xl border border-border bg-card px-4 py-3 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary';
  return (
    <>
      <form onSubmit={check}>
        <label htmlFor="paper" className="block text-sm font-semibold mb-2">Cited paper</label>
        <input id="paper" value={paper} onChange={(event) => setPaper(event.target.value)} placeholder="DOI, arXiv link or PubMed Central link" className={field} autoComplete="off" />
        <label htmlFor="claims" className="block text-sm font-semibold mt-6 mb-2">What your manuscript says about it</label>
        <textarea id="claims" value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder="One sentence per line, up to 6" className={`${field} resize-y`} />
        <div className="mt-4">
          <button type="submit" disabled={running || !hasKey || !paper.trim() || claims.length === 0} className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed">
            {running ? 'Reading the paper…' : 'Compare with the paper'}
          </button>
        </div>
      </form>
      <p className="text-xs text-muted-foreground leading-relaxed mt-4">
        {hasKey
          ? 'Your sentences are sent to your AI provider with parts of the paper. Archyve does not store them.'
          : <>This check uses your own AI key. <Link href="/settings?resumeUrl=%2Fclaims" className={LINK}>Add one in Settings</Link>.</>}
      </p>

      <div aria-live="polite" className="mt-10">
        {error && <p role="alert" className="text-sm text-foreground">{error}</p>}
        {answer && (
          <section aria-label="Results">
            <h2 className="text-lg font-serif font-medium leading-snug">
              <a href={answer.paper.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{answer.paper.title ?? 'Cited paper'}</a>
            </h2>
            <p className="text-xs text-muted-foreground mt-1.5">
              {answer.paper.read === 'abstract' ? 'Only the abstract was read. The full text could not be read here.'
                : answer.paper.readAll ? 'The full text was read.' : 'The parts of the full text closest to your sentences were read, not all of it.'}
            </p>
            <div className="mt-3 -mb-4"><PaperStatusLine doi={answer.paper.doi} openedUrl={answer.paper.url} /></div>
            <ul className="divide-y divide-border border-y border-border">
              {answer.results.map((result, index) => <Result key={index} result={result} read={answer.paper.read} />)}
            </ul>
            <p className="text-xs text-muted-foreground leading-relaxed mt-5">
              The quotes are cut from the paper. The comments are written by an AI model and are often wrong. We have not finished
              testing the models offered here. On 120 published citations, a stronger one that is not offered here warned about 6 in 10
              faulty ones and about 1 in 5 fair ones, so expect half of the warnings or more to be wrong. Read the passage and
              decide yourself.
            </p>
          </section>
        )}
      </div>
    </>
  );
}
