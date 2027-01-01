'use client';
export const dynamic = 'force-dynamic';

import Link from 'next/link';
import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseClient } from '@/lib/db/supabaseClient';
import { readPaperLink } from '@/lib/utils/paperLink';
import {
  Search,
  BookOpen,
  ShieldCheck,
  Cpu,
  History,
  ArrowRight,
  User,
  LogOut
} from 'lucide-react';

import { ThemeToggle } from '@/components/ThemeToggle';
import { DitherShaderCardReveal } from '@/components/dither-shader-card-reveal';
import { ArchyveScrambleBlock } from '@/components/ArchyveScrambleBlock';
import { HistoryReportCard, HistoryPaper } from '@/components/HistoryReportCard';
import { WorkspaceHistoryModal } from '@/components/WorkspaceHistoryModal';
import { SupportedAdaptersSearchBar } from '@/components/SupportedAdaptersSearchBar';
import { getAdapterForUrl } from '@/lib/adapters';

export default function Home() {
  const router = useRouter();

  // Input fields
  const [urlInput, setUrlInput] = useState('');
  const [error, setError] = useState('');

  // Auth state
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);

  // Recent papers
  const [recentPapers, setRecentPapers] = useState<HistoryPaper[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  // Modal states
  const [isSunsetModalOpen, setIsSunsetModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);

  // Supabase repeats auth events (initial session, tab refocus, token refresh) for the same
  // user, so load history once per signed-in user instead of once per event.
  const historyUserRef = useRef<string | null>(null);

  useEffect(() => {
    const loadHistoryOnce = (userId: string) => {
      if (historyUserRef.current === userId) return;
      historyUserRef.current = userId;
      fetchRecentHistory();
    };

    // Check Auth status
    async function checkAuth() {
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session) {
          setIsAuthenticated(true);
          setUserEmail(session.user?.email || null);
          loadHistoryOnce(session.user?.id);
        } else {
          setIsAuthenticated(false);
          setUserEmail(null);
        }
      } catch (err) {
        console.error('Auth verification error:', err);
      } finally {
        setLoadingSession(false);
      }
    }

    checkAuth();

    // Listen to changes
    const { data: { subscription } } = supabaseClient.auth.onAuthStateChange((_event: any, session: any) => {
      if (session) {
        setIsAuthenticated(true);
        setUserEmail(session.user?.email || null);
        loadHistoryOnce(session.user?.id);
      } else {
        setIsAuthenticated(false);
        setUserEmail(null);
        setRecentPapers([]);
        historyUserRef.current = null;
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Fetch recent papers from public corpus
  const fetchRecentHistory = async () => {
    setLoadingRecent(true);
    try {
      // 1. Fetch from server API route (bypasses browser RLS issues securely)
      const res = await fetch('/api/research/recent');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.papers)) {
          setRecentPapers(json.papers);
          return;
        }
      }

      // 2. Fallback to client-side Supabase query
      const { data, error } = await supabaseClient
        .from('papers')
        .select('id, title, publisher, publication_year, url, updated_at, abstract, authors, doi, venue, confidence_score, publisher_id')
        .order('updated_at', { ascending: false })
        .limit(10);

      if (error) throw error;
      setRecentPapers(data || []);
    } catch (err) {
      console.warn('Recent papers query error:', err);
    } finally {
      setLoadingRecent(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmed = readPaperLink(urlInput);
    if (!trimmed) {
      setError('Please paste a link or a DOI.');
      return;
    }

    try {
      new URL(trimmed);
      const adapter = getAdapterForUrl(trimmed);
      if (!adapter) {
        setError('We could not find a paper in this link. Paste its DOI, or a link to the paper on arXiv, PubMed or the publisher’s site.');
        return;
      }
      const pathUrl = encodeURIComponent(trimmed);
      router.push(`/${pathUrl}?trigger=search_bar`);
    } catch {
      setError('Please paste a link or a DOI.');
    }
  };

  const handleLogout = async () => {
    await supabaseClient.auth.signOut();
  };

  return (
    <div className="flex-1 bg-background flex flex-col justify-between py-10 px-4 sm:px-6 font-sans">

      {/* Top Header menu */}
      <header className="max-w-3xl mx-auto w-full flex items-center justify-between gap-4 mb-8">
        <div className="flex items-center gap-1.5">
          <img
            src="/archyve-logo.svg"
            alt="Archyve Logo"
            className="w-7 h-7 object-contain"
          />
          <span className="font-serif font-semibold text-lg text-foreground tracking-tight">archyve</span>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          {!loadingSession && (
            <>
              {isAuthenticated ? (
                <div className="flex items-center gap-2 bg-card border border-border px-3 py-1.5 rounded-full shadow-xs">
                  <span className="hidden sm:inline font-mono text-[11px] text-muted-foreground">{userEmail}</span>
                  <button
                    onClick={handleLogout}
                    className="flex items-center gap-1 font-semibold text-rose-600 hover:text-rose-700 ml-1 transition-colors"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Log Out</span>
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => router.push('/login')}
                  className="btn-ghost"
                >
                  Sign In
                </button>
              )}
            </>
          )}
          <ThemeToggle />
          <button
            onClick={() => router.push('/settings')}
            className="p-2 rounded-xl border border-border bg-card text-muted-foreground hover:text-foreground hover:border-muted-foreground/40 transition-colors shadow-xs group"
            aria-label="Settings"
          >
            <svg width="16" height="16" viewBox="0 0 256 256" className="group-hover:rotate-45 transition-transform duration-200">
              <rect width="256" height="256" fill="none" />
              <path d="M230.1,108.76,198.25,90.62c-.64-1.16-1.31-2.29-2-3.41l-.12-36A104.61,104.61,0,0,0,162,32L130,49.89c-1.34,0-2.69,0-4,0L94,32A104.58,104.58,0,0,0,59.89,51.25l-.16,36c-.7,1.12-1.37,2.26-2,3.41l-31.84,18.1a99.15,99.15,0,0,0,0,38.46l31.85,18.14c.64,1.16,1.31,2.29,2,3.41l.12,36A104.61,104.61,0,0,0,94,224l32-17.87c1.34,0,2.69,0,4,0L162,224a104.58,104.58,0,0,0,34.08-19.25l.16-36c.7-1.12,1.37-2.26,2-3.41l31.84-18.1A99.15,99.15,0,0,0,230.1,108.76ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z" opacity="0.2" fill="currentColor" />
              <circle cx="128" cy="128" r="40" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="16" />
              <path d="M130.05,206.11c-1.34,0-2.69,0-4,0L94,224a104.61,104.61,0,0,1-34.11-19.2l-.12-36c-.71-1.12-1.38-2.25-2-3.41L25.9,147.24a99.15,99.15,0,0,1,0-38.46l31.84-18.1c.65-1.15,1.32-2.29,2-3.41l.16-36A104.58,104.58,0,0,1,94,32l32,17.89c1.34,0,2.69,0,4,0L162,32a104.61,104.61,0,0,1,34.11,19.2l.12,36c.71,1.12,1.38,2.25,2,3.41l31.85,18.14a99.15,99.15,0,0,1,0,38.46l-31.84,18.1c-.65,1.15-1.32,2.29-2,3.41l-.16,36A104.58,104.58,0,0,1,162,224Z" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="16" />
            </svg>
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto w-full space-y-10 my-auto">

        {/* Branding header */}
        <div className="text-center space-y-3">
          <div>
            <ArchyveScrambleBlock
              text="Archyve Intelligence"
              onClick={() => setIsSunsetModalOpen(true)}
            />
          </div>
          <h1 className="text-4xl sm:text-5xl font-serif font-medium tracking-tight sm:tracking-[-0.035em] text-foreground leading-[1.12]">
            Research intelligence layer.
          </h1>
          <p className="text-sm font-sans text-muted-foreground max-w-md mx-auto leading-relaxed">
            Analyze publisher pages instantly. Existing corpus is free to read anonymously. New generations require account login .
          </p>
        </div>

        {/* Search Input Form & Supported Adapters Strip */}
        <SupportedAdaptersSearchBar
          urlInput={urlInput}
          setUrlInput={setUrlInput}
          onSubmit={handleSubmit}
          error={error}
        />

        <p className="text-center text-xs text-muted-foreground -mt-4">
          Writing a paper?{' '}
          <Link href="/references" className="text-brand-primary underline underline-offset-2">Check your reference list</Link>
        </p>

        {/* Fastest way to research strip */}
        <div className="flex items-center justify-center -mt-4">
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl border border-border/80 bg-card-muted/60 dark:bg-card-muted/40 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06),0_1px_2px_0_rgba(0,0,0,0.06)] text-xs text-muted-foreground font-mono">
            <span className="tracking-tight font-serif font-medium text-foreground/85">Research faster, now with browser extensions</span>
            <div className="flex items-center gap-1.5 pl-2 border-l border-border">
              <a
                href="https://ggl.link/archyve"
                target="_blank"
                rel="noopener noreferrer"
                className="p-1 rounded-md hover:bg-card hover:scale-105 transition-all flex items-center justify-center"
                aria-label="Chromium Extension on Chrome Web Store"
              >
                <img src="/chrome.svg" alt="Chrome" className="w-3.5 h-3.5 object-contain" />
              </a>
              <a
                href="https://dub.sh/archyve"
                target="_blank"
                rel="noopener noreferrer"
                className="p-1 rounded-md hover:bg-card hover:scale-105 transition-all flex items-center justify-center"
                aria-label="Microsoft Edge Add-on"
              >
                <img src="/edge-logo.svg" alt="Edge" className="w-3.5 h-3.5 object-contain" />
              </a>
            </div>
          </div>
        </div>

        {/* Authenticated Workspace History */}
        {isAuthenticated && (
          <div className="space-y-4 pt-6 border-t border-border w-full">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-brand-primary">
                <History className="w-4 h-4 text-brand-primary" />
                <h2 className="text-xs font-mono uppercase tracking-wider font-semibold">
                  Your Workspace Recent History
                </h2>
              </div>
            </div>

            {loadingRecent ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[1, 2].map((n) => (
                  <div key={n} className="h-[230px] rounded-2xl border border-border bg-card animate-pulse p-4 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="w-24 h-4 bg-border/60 rounded" />
                      <div className="w-3/4 h-5 bg-border/60 rounded" />
                      <div className="w-1/2 h-3 bg-border/40 rounded" />
                    </div>
                    <div className="w-full h-8 bg-border/30 rounded" />
                  </div>
                ))}
              </div>
            ) : recentPapers.length > 0 ? (
              <div className="space-y-3">
                {/* Max 2 Cards on Homepage */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {recentPapers.slice(0, 2).map((paper) => (
                    <HistoryReportCard key={paper.id} paper={paper} />
                  ))}
                </div>

                {/* Left-Aligned Ghost View More Button */}
                {recentPapers.length > 2 && (
                  <div className="flex justify-start pt-1">
                    <button
                      onClick={() => setIsHistoryModalOpen(true)}
                      className="inline-flex items-center text-xs font-mono font-semibold uppercase tracking-wider text-brand-primary hover:text-brand-primary/80 dark:text-lime-400 dark:hover:text-lime-300 transition-colors cursor-pointer p-0 bg-transparent border-none"
                    >
                      <span>VIEW MORE</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground font-mono leading-relaxed">
                No recent searches. Paste a URL to start generating your research corpus.
              </p>
            )}
          </div>
        )}

      </main>

      {/* Feature proposition grid (unauthenticated only) */}
      {!isAuthenticated && (
        <div className="max-w-3xl mx-auto w-full grid grid-cols-1 sm:grid-cols-3 gap-4 pt-8 mt-8 border-t border-border">
          <div className="p-4 rounded-2xl border border-border bg-card shadow-xs space-y-1.5">
            <div className="flex items-center gap-1.5 text-brand-primary">
              <BookOpen className="w-3.5 h-3.5" />
              <h3 className="text-xs font-mono uppercase tracking-wider font-semibold">
                Adapter Scrape
              </h3>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Detects and parses specific identifiers from IEEE Xplore, ScienceDirect, Springer, JSTOR, and arXiv URLs.
            </p>
          </div>

          <div className="p-4 rounded-2xl border border-border bg-card shadow-xs space-y-1.5">
            <div className="flex items-center gap-1.5 text-brand-primary">
              <ShieldCheck className="w-3.5 h-3.5" />
              <h3 className="text-xs font-mono uppercase tracking-wider font-semibold">
                Source Validation
              </h3>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Queries Crossref & OpenAlex API, validates details, and locates legal Open Access PDFs.
            </p>
          </div>

          <div className="p-4 rounded-2xl border border-border bg-card shadow-xs space-y-1.5">
            <div className="flex items-center gap-1.5 text-brand-primary">
              <Cpu className="w-3.5 h-3.5" />
              <h3 className="text-xs font-mono uppercase tracking-wider font-semibold">
                AI Synthesis
              </h3>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Generates a structured, schema-validated JSON dossier with summaries and reading assessments.
            </p>
          </div>
        </div>
      )}

      {/* Global Minimal Editorial Footer */}
      <footer className="max-w-3xl mx-auto w-full pt-8 mt-6 border-t border-border/70 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs font-mono text-muted-foreground">
        <div className="flex items-center gap-2">
          <img src="/archyve-logo.svg" alt="Archyve" className="w-3.5 h-3.5 object-contain" />
          <span className="font-serif font-medium text-foreground">archyve</span>
          <span>&middot;</span>
          <span>Research Intelligence</span>
        </div>

        <div className="flex items-center gap-4">
          <Link href="/references" className="hover:text-foreground transition-colors">References</Link>
          <button
            onClick={() => router.push('/blog')}
            className="hover:text-foreground cursor-pointer transition-colors"
          >
            Blog
          </button>
          <button
            onClick={() => router.push('/privacy')}
            className="hover:text-foreground cursor-pointer transition-colors"
          >
            Privacy
          </button>
          <button
            onClick={() => router.push('/settings')}
            className="hover:text-foreground cursor-pointer transition-colors"
          >
            Settings
          </button>
          <a
            href="https://github.com/hebuildapps/archyve"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground cursor-pointer transition-colors"
          >
            GitHub
          </a>
        </div>
      </footer>

      {/* Sunset & Migration Dithered Shader Card Reveal Modal */}
      <DitherShaderCardReveal
        isOpen={isSunsetModalOpen}
        onClose={() => setIsSunsetModalOpen(false)}
      />

      {/* Full Workspace History Modal with Search & Filters */}
      <WorkspaceHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        papers={recentPapers}
      />

    </div>
  );
}
