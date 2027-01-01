import type { Metadata } from 'next';
import Link from 'next/link';
import { ReferenceChecker } from '@/components/ReferenceChecker';
import { ThemeToggle } from '@/components/ThemeToggle';

export const metadata: Metadata = {
  title: 'Check a reference list | Archyve',
  description: 'Find retracted, corrected and mismatched references before you submit.',
};

export default function ReferencesPage() {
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
        <h1 className="text-3xl sm:text-4xl font-serif font-medium tracking-tight leading-[1.2]">Check a reference list</h1>
        <p className="text-sm text-muted-foreground leading-relaxed mt-3 mb-8 max-w-xl">
          Finds retracted and corrected papers, DOIs that lead to a different paper, and preprints that have since been published.
        </p>
        <ReferenceChecker />
      </div>
    </main>
  );
}
