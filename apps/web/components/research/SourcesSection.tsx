import React from 'react';
import { Database } from 'lucide-react';
import { Source } from '@archyve/shared';
import { BrandExternalArrow } from '@/components/ui/BrandExternalArrow';

interface SourcesSectionProps {
  sources: Source[];
}

export function SourcesSection({ sources }: SourcesSectionProps) {
  if (!sources || sources.length === 0) return null;

  return (
    <section className="border-t border-border pt-8 mt-10 mb-16">
      <h2 className="text-xs font-mono uppercase tracking-wider text-brand-primary mb-4 flex items-center gap-1.5 font-semibold">
        <Database className="w-3.5 h-3.5" />
        <span>Sources</span>
      </h2>
      <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs">
        {sources.map((source) => {
          const typeLabel = source.id === 'ai_analysis' ? 'AI' : source.type;
          const targetUrl = source.id === 'ai_analysis' ? 'https://github.com/hebuildapps/archyve' : source.url;

          return (
            <div key={source.id} className="flex items-center gap-1.5 font-mono text-muted-foreground group">
              <span className="text-muted-foreground/70">
                [
                <span className={source.id === 'ai_analysis' ? undefined : 'capitalize'}>
                  {typeLabel}
                </span>
                ]
              </span>
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground hover:text-brand-primary underline decoration-border hover:decoration-brand-primary underline-offset-4 flex items-center gap-1.5 transition-colors"
              >
                <span>{source.name}</span>
                <BrandExternalArrow className="h-3 w-3" />
              </a>
            </div>
          );
        })}
      </div>
    </section>
  );
}
