/**
 * The page to go to after signing in, or null when `next` is not a page on this site.
 *
 * Browsers read a backslash as a slash and drop tabs and line breaks, so "/\evil.example"
 * leaves the site even though it starts with a single slash. No imports, so
 * scripts/test-security-fixes.mjs can run it.
 */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(next)) return null;
  try {
    const base = "http://site.invalid";
    const url = new URL(next, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** As above, for members: administrator pages have their own sign-in. */
export function safeMemberNextPath(next: string | null | undefined): string | null {
  const path = safeNextPath(next);
  return path && !path.startsWith("/admin") && !path.startsWith("/api/admin") ? path : null;
}
