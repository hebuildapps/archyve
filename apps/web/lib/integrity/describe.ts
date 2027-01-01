import type { Notice, PaperStatus } from './status';

export const NOTICE_LABEL: Record<Notice['kind'], string> = {
  retraction: 'Retracted', withdrawal: 'Withdrawn', concern: 'Expression of concern', correction: 'Corrected',
};

const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** "2014-07-02" as "2 July 2014". Registries sometimes give only a year or a month. */
export function formatDate(date: string | null): string | null {
  if (!date) return null;
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  if (!month) return String(year);
  return new Date(Date.UTC(year, month - 1, day || 1)).toLocaleDateString('en-GB', {
    timeZone: 'UTC', year: 'numeric', month: 'long', ...(day ? { day: 'numeric' } : {}),
  });
}

export function describeNotice(notice: Notice): string {
  const date = formatDate(notice.date);
  return `${NOTICE_LABEL[notice.kind]}${date ? `, ${date}` : ''}. Reported by ${list(notice.sources)}.`;
}

/**
 * What the absence of notices means. A registry that did not answer is never described as a clean result.
 */
export function describeNoNotices(status: PaperStatus): string {
  const checked = [status.crossref === 'checked' && 'Crossref', status.openalex === 'checked' && 'OpenAlex'].filter(Boolean) as string[];
  if (checked.length === 0) {
    return status.crossref === 'not_listed' && status.openalex === 'not_listed'
      ? 'Crossref and OpenAlex do not list this paper, so retractions could not be checked.'
      : 'Retractions could not be checked right now.';
  }
  const date = formatDate(status.checkedAt);
  const failed = [status.crossref === 'unavailable' && 'Crossref', status.openalex === 'unavailable' && 'OpenAlex'].filter(Boolean) as string[];
  // OpenAlex records retractions only.
  const looked = status.crossref === 'checked' ? 'retraction or correction notice' : 'retraction';
  return `No ${looked} found in ${list(checked)}${date ? ` on ${date}` : ''}.` +
    (failed.length ? ` ${list(failed)} did not respond.` : '') +
    (status.isPreprint ? ' Notices for preprints are rarely recorded, so this is a weak check.' : '');
}
