import React from 'react';
import { findPassage } from '@/lib/ai/grounding';

interface ResearchContextSectionProps {
  abstract?: string | null;
  keyContributions: string[];
  evidence?: string[];
  researchContext: string;
  relatedConcepts: string[];
}

export function ResearchContextSection({
  abstract,
  keyContributions,
  evidence,
  researchContext,
  relatedConcepts,
}: ResearchContextSectionProps) {
  return (
    <section className="mb-10 space-y-8">
      {/* Key Technical Points Identified */}
      <div>
        <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary mb-3 font-semibold">
          Key Technical Points Identified
        </h2>
        <ul className="space-y-3">
          {keyContributions.map((contribution, index) => {
            // Dossiers saved before quotes were recorded fall back to matching by wording.
            const passage = evidence ? evidence[index] : findPassage(contribution, abstract);
            return (
              <li key={index} className="flex items-start gap-3 text-foreground/90 text-sm leading-relaxed">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-brand-primary shrink-0" />
                <div>
                  <span>{contribution}</span>
                  {passage ? (
                    <blockquote className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                      From the abstract: “{passage}”
                    </blockquote>
                  ) : (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      No supporting sentence found in the abstract. Check this against the paper.
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Domain Context */}
      {researchContext && (
      <div>
        <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary mb-3 font-semibold">
          Research Context
        </h2>
        <p className="text-foreground/90 text-sm leading-relaxed bg-card p-4 rounded-xl border border-border/70 font-sans">
          {researchContext}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Written by AI and not checked against a source. Confirm it before you rely on it.
        </p>
      </div>
      )}

      {/* Related Concepts */}
      {relatedConcepts.length > 0 && (
        <div>
          <h2 className="text-xs font-mono uppercase tracking-wider text-muted-foreground mb-2.5 font-medium">
            Related Academic Concepts
          </h2>
          <div className="flex flex-wrap gap-2">
            {relatedConcepts.map((concept, index) => (
              <span
                key={index}
                className="px-2.5 py-1 rounded-lg text-xs font-mono bg-card-muted/60 border border-border text-muted-foreground hover:text-foreground transition-colors"
              >
                {concept}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
