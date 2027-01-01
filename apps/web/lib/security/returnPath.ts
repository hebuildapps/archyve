/** A page on this site to go back to, or null. Links to other sites and script links are refused. */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value) return null;
  let path = value;
  try { path = decodeURIComponent(value); } catch { /* A paper link can hold a bare percent sign. */ }
  // Browsers read "//host" and "/\host" as another site, and drop control characters first.
  return /^\/(?![/\\])[^\u0000-\u001f]*$/.test(path) ? path : null;
}
