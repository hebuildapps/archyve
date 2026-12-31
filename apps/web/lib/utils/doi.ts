/** Lower-cased DOI without a resolver prefix, or null when the value is not a DOI. */
export function bareDoi(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const doi = value.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : null;
}

/** The arXiv ID inside an arXiv DOI (10.48550/arXiv.1810.04805), or null for any other DOI. */
export function arxivIdFromDoi(value: unknown): string | null {
  return bareDoi(value)?.match(/^10\.48550\/arxiv\.(.+)$/)?.[1] ?? null;
}
