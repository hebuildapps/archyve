/** Adds the site's free OpenAlex key, which raises the daily allowance tenfold. Works without one. */
export function openAlexUrl(url: string): string {
  const key = process.env.OPENALEX_API_KEY?.trim();
  return key ? `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}` : url;
}
