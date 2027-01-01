import type { Metadata } from 'next';
import Link from 'next/link';
import { ClaimChecker } from '@/components/ClaimChecker';
import { ThemeToggle } from '@/components/ThemeToggle';

export const metadata: Metadata = {
  title: 'Compare a claim with its source | Archyve',
  description: 'See the passage in a cited paper that supports or contradicts what you wrote.',
};

export default function ClaimsPage() {
  return (
    <main className="min-h-screen bg-background text-foreground px-4 py-12">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-10">
          <Link href="/" className="hover:opacity-85 transition-opacity inline-flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- small static SVG, as on the other pages */}
            <img src="/archyve-logo.svg" alt="" className="w-6 h-6 object-contain" />
            <span className="font-serif font-semibold text-base tracking-tight">archyve</span>
          </Link>
          <ThemeToggle />
        </div>
        <h1 className="text-3xl sm:text-4xl font-serif font-medium tracking-tight leading-[1.2]">Does the paper say that?</h1>
        <p className="text-sm text-muted-foreground leading-relaxed mt-3 mb-8 max-w-xl">
          Compare your sentences with the paper they cite, and read the passage that decides it. Works with arXiv and open access papers.
        </p>
        <ClaimChecker />
      </div>
    </main>
  );
}
