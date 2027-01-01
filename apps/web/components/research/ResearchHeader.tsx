'use client';

import React, { useState } from 'react';
import { BrandExternalArrow } from '@/components/ui/BrandExternalArrow';

/** Author names shown before the rest are folded away. Some papers have more than a hundred. */
const SHOWN_AUTHORS = 12;

interface ResearchHeaderProps {
  title: string;
  authors: string[];
  publisher: string;
  publicationYear?: number | null;
  venue?: string | null;
  doi?: string | null;
  url: string;
}

export function ResearchHeader({
  title,
  authors,
  publisher,
  publicationYear,
  venue,
  doi,
  url,
}: ResearchHeaderProps) {
  const [allAuthors, setAllAuthors] = useState(false);
  const shown = allAuthors || authors.length <= SHOWN_AUTHORS + 3 ? authors : authors.slice(0, SHOWN_AUTHORS);
  return (
    <header className="border-b border-border/80 pb-8 mb-8">
      <div className="flex flex-col-reverse items-start gap-3 sm:flex-row sm:justify-between sm:gap-4 mb-4">
        <h1 className="min-w-0 break-words text-2xl sm:text-4xl font-serif font-medium tracking-tight text-foreground leading-[1.2]">
          {title}
        </h1>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="flex-shrink-0 flex items-center gap-2 px-3 py-1 rounded-lg border border-border bg-card/60 hover:bg-card text-xs font-mono text-muted-foreground hover:text-foreground transition-colors shadow-xs group"
        >
          <span>Publisher Source</span>
          <BrandExternalArrow className="h-3 w-3" />
        </a>
      </div>

      <div className="flex flex-wrap gap-x-2 gap-y-1 text-sm font-sans font-normal text-muted-foreground mb-4">
        {shown.map((author, index) => (
          <span key={index}>
            {author}
            {index < shown.length - 1 ? ' ·' : ''}
          </span>
        ))}
        {shown.length < authors.length && (
          <button type="button" onClick={() => setAllAuthors(true)} className="text-brand-primary underline underline-offset-2 cursor-pointer">
            and {authors.length - shown.length} more
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground font-mono">
        {venue && <span className="bg-card-muted/80 px-2 py-0.5 rounded-md border border-border/50">{venue}</span>}
        {publisher && <span className="text-foreground/80 font-medium">{publisher}</span>}
        {publicationYear && <span>({publicationYear})</span>}
        {doi && (
          <a
            href={`https://doi.org/${doi}`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline flex items-center gap-1.5 text-brand-primary font-medium group"
          >
            <span>DOI: {doi}</span>
            <BrandExternalArrow className="h-2.5 w-2.5" />
          </a>
        )}
      </div>
    </header>
  );
}
