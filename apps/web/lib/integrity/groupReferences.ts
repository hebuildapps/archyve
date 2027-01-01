import type { CheckedReference } from './checkReferences';

const has = (reference: CheckedReference, ...kinds: string[]) => reference.findings.some(({ kind }) => kinds.includes(kind));

/** Both registries answered. arXiv papers are only ever in OpenAlex, so that one is enough for them. */
export const wasFullyChecked = ({ status }: CheckedReference) =>
  Boolean(status) && status!.openalex === 'checked' && (status!.crossref === 'checked' || status!.doi.startsWith('10.48550/'));

/** Puts each reference in the one group that matters most, so nothing is listed twice. */
export function groupReferences(references: CheckedReference[]) {
  const groups = {
    attention: [] as CheckedReference[], corrected: [] as CheckedReference[], update: [] as CheckedReference[],
    unchecked: [] as CheckedReference[], clear: [] as CheckedReference[],
  };
  for (const reference of references) {
    const notices = reference.status?.notices ?? [];
    const retractedLater = reference.findings.some((finding) => finding.kind === 'published' && finding.retracted);
    if (notices.some(({ kind }) => kind !== 'correction') || retractedLater || has(reference, 'other_paper', 'unknown_doi')) groups.attention.push(reference);
    else if (notices.length > 0) groups.corrected.push(reference);
    else if (has(reference, 'not_checked', 'no_record', 'ambiguous')) groups.unchecked.push(reference);
    else if (has(reference, 'published', 'found_doi')) groups.update.push(reference);
    else groups.clear.push(reference);
  }
  // A paper that should have a record and has none may not exist, so it is not left at the end of the group.
  const missing = (reference: CheckedReference) => Number(reference.findings.some((finding) => finding.kind === 'no_record' && finding.expected));
  groups.unchecked.sort((a, b) => missing(b) - missing(a));
  return groups;
}
