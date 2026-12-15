/**
 * Finds each listed site's favicon while the directory builds, shrinks it to
 * a small PNG, and serves it from this site (see src/pages/icons/[file].ts).
 * Visitors' browsers never contact the listed sites or a favicon service.
 *
 * Fetching an icon never fails the build: a site whose icon can't be found
 * shows its initial instead, and the build log says which site and why (as
 * a warning on the run's page, on GitHub). A site's `icon` field in
 * sites.yaml replaces the search: an https:// image, a file in public/, or
 * "none".
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/** A favicon, ready to serve. */
export interface Icon {
  /** The file name under /icons/, e.g. "3fa94c0b12de.png". */
  file: string;
  /** Where the page links to it, e.g. "/icons/3fa94c0b12de.png". */
  path: string;
  type: string;
  body: Uint8Array<ArrayBuffer>;
}

/** What iconFor needs from a sites.yaml entry. */
export interface IconSource {
  name: string;
  url: string;
  icon?: string;
}

/** Output size in pixels. Cards show icons at 24 CSS pixels. */
const SIZE = 64;
const TIMEOUT_MS = 8_000;
const MAX_PAGE_BYTES = 3_000_000;
const MAX_ICON_BYTES = 1_000_000;
/** How many of a page's declared icons to try before giving up. */
const MAX_TRIES = 5;
const USER_AGENT =
  "Mozilla/5.0 (compatible; first-australia-sites; +favicon fetcher)";

const cache = new Map<string, Promise<Icon | undefined>>();

/**
 * The icon for each site, by URL. Each site is fetched once per build, however
 * many times this is called.
 */
export async function iconsFor(
  sites: IconSource[],
): Promise<Map<string, Icon | undefined>> {
  const icons = await Promise.all(sites.map((site) => iconFor(site)));
  return new Map(sites.map((site, i) => [site.url, icons[i]]));
}

function iconFor(site: IconSource): Promise<Icon | undefined> {
  const key = `${site.icon ?? ""} ${site.url}`;
  let icon = cache.get(key);
  if (!icon) {
    icon = resolve(site);
    cache.set(key, icon);
  }
  return icon;
}

async function resolve(site: IconSource): Promise<Icon | undefined> {
  if (site.icon === "none") return undefined;

  if (site.icon?.startsWith("/")) {
    // A file in public/. Unlike a fetch, a wrong path is a mistake in
    // sites.yaml, so it stops the build.
    const where = `Site "${site.name}", icon ${site.icon}`;
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(process.cwd(), "public", site.icon));
    } catch {
      throw new Error(`${where}: there's no such file in public/`);
    }
    try {
      return await toIcon(bytes);
    } catch (error) {
      throw new Error(`${where}: isn't an image (${message(error)})`);
    }
  }

  try {
    if (site.icon) return await toIcon(await download(site.icon));
    return await discover(site.url);
  } catch (error) {
    warn(
      `No icon for "${site.name}" (${message(error)}). Showing its initial.`,
    );
    return undefined;
  }
}

interface Candidate {
  href: string;
  score: number;
}

/**
 * Looks for the icons a page declares, then falls back to /favicon.ico. A
 * link to a document rather than a page (such as a PDF that redirects to a
 * file host) gets the icon of the site it's listed under.
 */
async function discover(pageUrl: string, isHome = false): Promise<Icon> {
  const candidates: Candidate[] = [];
  let base = pageUrl;
  let pageProblem = "";

  try {
    const page = await get(pageUrl);
    base = page.url || pageUrl;
    if (page.headers.get("content-type")?.includes("html")) {
      const html = new TextDecoder().decode(await read(page, MAX_PAGE_BYTES));
      candidates.push(...iconLinks(html, base));
    } else if (!isHome) {
      return await discover(new URL("/", pageUrl).href, true);
    }
  } catch (error) {
    // Some sites turn the page request away but still serve /favicon.ico.
    pageProblem = `the page: ${message(error)}`;
  }

  candidates.sort((a, b) => b.score - a.score);
  candidates.push({ href: new URL("/favicon.ico", base).href, score: 0 });
  // If the page redirected to another site, the listed site's own icon.
  candidates.push({ href: new URL("/favicon.ico", pageUrl).href, score: 0 });

  const tried = new Set<string>();
  const problems: string[] = [];
  for (const { href } of candidates) {
    if (tried.has(href)) continue;
    if (tried.size === MAX_TRIES) break;
    tried.add(href);
    try {
      return await toIcon(await download(href));
    } catch (error) {
      problems.push(`${shorten(href)}: ${message(error)}`);
    }
  }
  throw new Error([pageProblem, ...problems].filter(Boolean).join("; "));
}

const LINK_TAG = /<link\b[^>]*>/gi;
const ATTRIBUTE =
  /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const BASE_TAG = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/** The icons a page's <link> tags declare, best first. */
function iconLinks(html: string, pageUrl: string): Candidate[] {
  const end = html.search(/<\/head>/i);
  const head = end === -1 ? html : html.slice(0, end);
  let base = pageUrl;
  const baseTag = BASE_TAG.exec(head);
  if (baseTag) {
    const href = baseTag[1] ?? baseTag[2] ?? baseTag[3] ?? "";
    base = absolute(decodeEntities(href), pageUrl) ?? pageUrl;
  }

  const found: Candidate[] = [];
  for (const [tag] of head.matchAll(LINK_TAG)) {
    const attributes = new Map<string, string>();
    for (const [, name = "", ...values] of tag.matchAll(ATTRIBUTE)) {
      const value = values.find((v) => v !== undefined) ?? "";
      attributes.set(name.toLowerCase(), decodeEntities(value));
    }

    const rel = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
    const touch = rel.some((r) => r.startsWith("apple-touch-icon"));
    if (!rel.includes("icon") && !touch) continue;

    const href = absolute(attributes.get("href") ?? "", base);
    if (!href) continue;
    found.push({
      href,
      score: score(
        href,
        attributes.get("type") ?? "",
        attributes.get("sizes") ?? "",
        touch,
      ),
    });
  }
  return found;
}

/**
 * Prefers SVG (sharp at any size), then the smallest PNG at least SIZE wide,
 * then the largest smaller one.
 */
function score(href: string, type: string, sizes: string, touch: boolean) {
  const svg =
    type.includes("svg") ||
    /\.svgz?([?#]|$)/i.test(href) ||
    href.startsWith("data:image/svg");
  if (svg) return 10_000;

  const declared =
    sizes.trim().toLowerCase() === "any"
      ? 512
      : Math.max(0, ...sizes.split(/\s+/).map((s) => parseInt(s, 10) || 0));
  const size = declared || (touch ? 180 : 32);
  return size >= SIZE ? 5_000 - Math.min(size, 4_000) : size;
}

/** Turns any image into a SIZE×SIZE PNG (an .ico of bitmaps is kept as is). */
async function toIcon(bytes: Uint8Array): Promise<Icon> {
  let source = bytes;
  if (isIco(bytes)) {
    const png = largestPngInIco(bytes);
    // Browsers show .ico files fine; sharp can only read the PNG kind.
    if (!png) return save(bytes, "ico", "image/x-icon");
    source = png;
  }

  const png = await sharp(source, { density: 300 })
    // Small icons are scaled up too, so every icon fills its tile the same.
    .resize(SIZE, SIZE, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toBuffer();
  return save(png, "png", "image/png");
}

function save(body: Uint8Array, extension: string, type: string): Icon {
  const copy = new Uint8Array(body);
  const hash = createHash("sha256").update(copy).digest("hex").slice(0, 12);
  const file = `${hash}.${extension}`;
  return { file, path: `/icons/${file}`, type, body: copy };
}

function isIco(bytes: Uint8Array): boolean {
  return (
    bytes.length > 22 &&
    bytes[0] === 0 &&
    bytes[1] === 0 &&
    bytes[2] === 1 &&
    bytes[3] === 0
  );
}

/** Modern .ico files hold their larger sizes as embedded PNGs. */
function largestPngInIco(bytes: Uint8Array): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  let best: { size: number; data: Uint8Array } | undefined;
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    if (entry + 16 > bytes.length) break;
    const size = bytes[entry] || 256; // 0 means 256
    const length = view.getUint32(entry + 8, true);
    const offset = view.getUint32(entry + 12, true);
    if (offset + length > bytes.length) continue;
    const data = bytes.subarray(offset, offset + length);
    const png =
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47;
    if (png && (!best || size > best.size)) best = { size, data };
  }
  return best?.data;
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": USER_AGENT },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function download(url: string): Promise<Uint8Array> {
  const response = await get(url);
  if (response.headers.get("content-type")?.includes("html")) {
    throw new Error("got a web page, not an image");
  }
  return read(response, MAX_ICON_BYTES);
}

async function read(response: Response, limit: number): Promise<Uint8Array> {
  const length = Number(response.headers.get("content-length"));
  if (length > limit) throw new Error(`too big (${length} bytes)`);
  const body = new Uint8Array(await response.arrayBuffer());
  if (body.length > limit) throw new Error(`too big (${body.length} bytes)`);
  return body;
}

function absolute(href: string, base: string): string | undefined {
  try {
    const url = new URL(href.trim(), base);
    return ["https:", "http:", "data:"].includes(url.protocol)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function shorten(href: string): string {
  return href.startsWith("data:") ? "an inline image" : href;
}

function message(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return "timed out";
    const cause =
      error.cause instanceof Error ? `: ${error.cause.message}` : "";
    return error.message + cause;
  }
  return String(error);
}

/** On GitHub, also shows the warning on the workflow run's page. */
export function warn(text: string): void {
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::warning title=Site icons::${escapeCommand(text)}`);
  } else {
    console.warn(`[icons] ${text}`);
  }
}

/** A one-line summary for the build log (and the run's page, on GitHub). */
export function report(text: string): void {
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::notice title=Site icons::${escapeCommand(text)}`);
  } else {
    console.log(`[icons] ${text}`);
  }
}

function escapeCommand(text: string): string {
  return text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
