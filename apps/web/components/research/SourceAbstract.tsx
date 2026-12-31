import React from 'react';

/** The publisher's own abstract, shown when there is no AI summary to read instead. */
export function SourceAbstract({ abstract }: { abstract?: string | null }) {
  const text = abstract?.replace(/<\/?[a-z][^>]*>/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return (
    <section>
      <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary mb-3 font-semibold">
        Abstract
      </h2>
      <p className="text-foreground/90 text-sm leading-relaxed">{text}</p>
    </section>
  );
}
