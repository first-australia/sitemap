/**
 * Adds the site's base path to a root-relative path. On GitHub Pages without a
 * custom domain, the site lives under /<repository>/, so "/favicon.svg" must
 * become "/<repository>/favicon.svg". With a custom domain the base is "/" and
 * paths are unchanged.
 */
export function withBase(path: string): string {
  return import.meta.env.BASE_URL.replace(/\/$/, "") + path;
}
