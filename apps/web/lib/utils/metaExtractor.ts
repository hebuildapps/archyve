export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—');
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

export function extractAcademicMetaTags(html: string): ExtractedMeta {
  // A quote inside a value only terminates it when it matches the opening quote.
  const values = new Map<string, string[]>();
  for (const tag of html.matchAll(/<meta\s+(?:"[^"]*"|'[^']*'|[^'"><])*>/gi)) {
    const attrs = new Map<string, string>();
    for (const match of tag[0].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4]);
    }
    const key = (attrs.get('name') || attrs.get('property'))?.toLowerCase();
    const content = attrs.get('content')?.trim();
    if (!key || !content) continue;
    const list = values.get(key) ?? [];
    const value = decodeHtmlEntities(content);
    if (!list.includes(value)) list.push(value);
    values.set(key, list);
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
  const abstract = getMetaContent('citation_abstract') || getMetaContent('description') || getMetaContent('og:description');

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
