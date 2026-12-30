/**
 * Bibliographic records change rarely, and one dossier needs the same record several times
 * (lookup, generation, related papers). Let Next.js reuse successful responses for a day.
 */
export const ENRICHMENT_CACHE = { next: { revalidate: 60 * 60 * 24 } };
