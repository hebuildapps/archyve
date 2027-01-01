import React from 'react';

interface SummarySectionProps {
  summary: string;
  hasAbstract: boolean;
}

export function SummarySection({ summary, hasAbstract }: SummarySectionProps) {
  return (
    <section className="mb-10">
      <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary font-semibold mb-1.5">
        Summary
      </h2>
      <p className="text-xs text-muted-foreground mb-3">
        {hasAbstract ? 'Written by AI from the abstract. The full paper was not read.' : 'Written by AI from the title and record only.'}
      </p>
      <div className="text-foreground/90 font-serif leading-relaxed text-lg">
        {summary}
      </div>
    </section>
  );
}
