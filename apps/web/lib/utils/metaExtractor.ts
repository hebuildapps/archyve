const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
};

/** Turns named and numbered HTML codes into the characters they stand for. */
export function decodeHtmlEntities(str: string): string {
  return str.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (code, decimal, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? code;
    const point = decimal ? Number(decimal) : parseInt(hex, 16);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point).replace('\u00a0', ' ') : code;
  });
}

export interface ExtractedMeta {
  title: string | null;
  authors: string[];
  doi: string | null;
  publisher: string | null;
  publicationYear: number | null;
  venue: string | null;
  abstract: string | null;
}

// Matches well-formed tags only, so one with a stray quote is skipped instead of swallowing the tags after it.
const META_TAG = /<meta(?:\s+[^\s"'<>=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*\s*\/?>/gi;

export function extractAcademicMetaTags(html: string): ExtractedMeta {
  // A quote inside a value only terminates it when it matches the opening quote.
  const values = new Map<string, string[]>();
  for (const tag of html.matchAll(META_TAG)) {
    const attrs = new Map<string, string>();
    for (const match of tag[0].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4]);
    }
    const content = attrs.get('content')?.trim();
    if (!content) continue;
    const value = decodeHtmlEntities(content);
    // One tag can carry both, such as name="title" property="og:title".
    for (const key of new Set([attrs.get('name'), attrs.get('property')])) {
      if (!key) continue;
      const list = values.get(key.toLowerCase()) ?? [];
      if (!list.includes(value)) list.push(value);
      values.set(key.toLowerCase(), list);
    }
  }
  const getMultipleMetaContents = (name: string) => values.get(name.toLowerCase()) ?? [];
  const getMetaContent = (name: string) => getMultipleMetaContents(name)[0] ?? null;

  // 1. Title
  const title = getMetaContent('citation_title') || getMetaContent('og:title') || getMetaContent('dc.title');

  // 2. Authors
  let authors = getMultipleMetaContents('citation_author');
  if (authors.length === 0) {
    const dcAuthors = getMultipleMetaContents('dc.creator');
    if (dcAuthors.length > 0) {
      authors = dcAuthors;
    }
  }

  // 3. DOI
  const doi = getMetaContent('citation_doi') || getMetaContent('dc.identifier') || getMetaContent('citation_arxiv_id');

  // 4. Publisher
  const publisher = getMetaContent('citation_publisher') || getMetaContent('dc.publisher');

  // 5. Publication Year
  let publicationYear: number | null = null;
  const rawDate = getMetaContent('citation_publication_date') || getMetaContent('citation_date') || getMetaContent('dc.date');
  if (rawDate) {
    const yearMatch = rawDate.match(/\b(19|20)\d{2}\b/);
    if (yearMatch) {
      publicationYear = parseInt(yearMatch[0], 10);
    }
  }

  // 6. Venue
  const venue = getMetaContent('citation_journal_title') || getMetaContent('citation_conference_title') || getMetaContent('citation_technical_report_institution');

  // 7. Abstract
  // Bot checks and error pages also carry descriptions ("Checking your browser…"), so a general
  // description only counts on a page that identifies itself as a paper.
  const isPaperPage = Boolean(getMetaContent('citation_title') || getMetaContent('dc.title'));
  const abstract = getMetaContent('citation_abstract') ||
    (isPaperPage ? getMetaContent('description') || getMetaContent('og:description') : null);

  return {
    title,
    authors,
    doi,
    publisher,
    publicationYear,
    venue,
    abstract,
  };
}
