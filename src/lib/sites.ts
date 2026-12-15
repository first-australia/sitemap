/**
 * Reads src/data/sites.yaml, checks every entry, and returns the sections the
 * page shows. Any problem stops the build with a message naming the entry, so
 * a typo can never reach the live site.
 */
import { z } from "astro/zod";
import { parse } from "yaml";
import raw from "../data/sites.yaml?raw";

const DATA_FILE = "src/data/sites.yaml";

/** A required line of text, with messages an editor can act on. */
const text = () =>
  z
    .string({
      error: (issue) =>
        issue.input === undefined ? "is missing" : "should be text",
    })
    .trim()
    .min(1, "is empty");

const Group = z.strictObject({
  id: text().regex(
    /^[a-z0-9-]+$/,
    "should be lowercase letters, digits and dashes",
  ),
  title: text(),
  description: text().optional(),
});

const Site = z.strictObject({
  name: text(),
  url: z.url({
    protocol: /^https$/,
    error: (issue) =>
      issue.input === undefined
        ? "is missing"
        : "should be the full address, starting with https://",
  }),
  description: text(),
  group: text(),
  tags: z
    .array(text(), "should be a list, like [Teams, Volunteers]")
    .default([]),
  host: text().optional(),
  owner: text().optional(),
  public: z.boolean("should be true or false").default(true),
  icon: text()
    .regex(
      /^(none|\/\S+|https:\/\/\S+)$/,
      'should be an https:// address, a file in public/ (like /custom-icons/name.png), or "none"',
    )
    .optional(),
});

const Directory = z
  .strictObject({
    groups: z.array(Group).min(1),
    sites: z.array(Site),
  })
  .superRefine(({ groups, sites }, ctx) => {
    const ids = new Set<string>();
    groups.forEach((group, i) => {
      if (ids.has(group.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["groups", i, "id"],
          message: `"${group.id}" is used by another group too`,
        });
      }
      ids.add(group.id);
    });

    const urls = new Map<string, string>();
    sites.forEach((site, i) => {
      if (!ids.has(site.group)) {
        ctx.addIssue({
          code: "custom",
          path: ["sites", i, "group"],
          message: `"${site.group}" isn't in the groups list. Use one of: ${[...ids].join(", ")}`,
        });
      }
      const key = normaliseUrl(site.url);
      const other = urls.get(key);
      if (other) {
        ctx.addIssue({
          code: "custom",
          path: ["sites", i, "url"],
          message: `is the same address as "${other}"`,
        });
      }
      urls.set(key, site.name);
    });
  });

export type Site = z.infer<typeof Site> & {
  domain: string;
  searchText: string;
};
export type Section = z.infer<typeof Group> & { sites: Site[] };

/** The public sites, grouped into sections in the order of the groups list. */
export function loadSections(): Section[] {
  let data: unknown;
  try {
    data = parse(raw);
  } catch (error) {
    throw new Error(`${DATA_FILE} isn't valid YAML:\n${String(error)}`, {
      cause: error,
    });
  }

  const result = Directory.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => describe(issue, data));
    throw new Error(
      `${DATA_FILE} needs fixing before the site can build:\n${problems.join("\n")}`,
    );
  }

  return result.data.groups
    .map((group) => ({
      ...group,
      sites: result.data.sites
        .filter((site) => site.public && site.group === group.id)
        .map((site) => ({
          ...site,
          domain: displayDomain(site.url),
          searchText: [
            site.name,
            site.description,
            displayDomain(site.url),
            ...site.tags,
          ]
            .join(" ")
            .toLowerCase(),
        })),
    }))
    .filter((section) => section.sites.length > 0);
}

/**
 * One problem, located the way an editor would find it, e.g.
 * `- Site 2 ("Event dashboard"), url: should be the full address, ...`
 */
function describe(issue: z.core.$ZodIssue, data: unknown): string {
  const [list, index, ...field] = issue.path;
  let where = issue.path.length ? issue.path.join(".") : "The file";

  if ((list === "sites" || list === "groups") && typeof index === "number") {
    const entry = entryAt(data, list, index);
    const label = list === "sites" ? entry?.name : entry?.id;
    where = `${list === "sites" ? "Site" : "Group"} ${index + 1}`;
    if (typeof label === "string") where += ` ("${label}")`;
  }
  if (field.length) where += `, ${field.join(".")}`;

  const message =
    issue.code === "unrecognized_keys"
      ? `has a field this file doesn't use: ${issue.keys.join(", ")}. Check the spelling.`
      : issue.message;
  return `  - ${where}: ${message}`;
}

function entryAt(
  data: unknown,
  list: string,
  index: number,
): Record<string, unknown> | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const entries: unknown = (data as Record<string, unknown>)[list];
  if (!Array.isArray(entries)) return undefined;
  const entry: unknown = entries[index];
  return typeof entry === "object" && entry !== null
    ? (entry as Record<string, unknown>)
    : undefined;
}

/** "https://www.example.org/path/" → "example.org/path" */
function displayDomain(url: string): string {
  const { hostname, pathname } = new URL(url);
  const path = pathname.replace(/\/+$/, "");
  return hostname.replace(/^www\./, "") + path;
}

/** Treats https://www.x.org/ and https://x.org as the same site. */
function normaliseUrl(url: string): string {
  return displayDomain(url).toLowerCase();
}
