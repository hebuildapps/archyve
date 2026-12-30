import { z } from 'zod';

export const PaperRequestSchema = z.object({
  url: z.string().url(),
  source: z.enum(['ieee', 'springer', 'elsevier', 'jstor', 'arxiv', 'pubmed', 'unknown']),
  // Analytics label taken from the page URL. An unknown value must never block a lookup.
  trigger: z
    .enum(['icon', 'context_menu', 'shortcut', 'url_prepend', 'search_bar', 'extension'])
    .catch('url_prepend'),
  timestamp: z.string().datetime(),
});

export type PaperRequest = z.infer<typeof PaperRequestSchema>;
