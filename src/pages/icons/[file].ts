/**
 * Writes each site's favicon to /icons/<hash>.png when the directory builds.
 * Sites that share an icon share the file.
 */
import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from "astro";
import { iconsFor, report, type Icon } from "../../lib/icons";
import { loadSections } from "../../lib/sites";

export const getStaticPaths = (async () => {
  const sites = loadSections().flatMap((section) => section.sites);
  const icons = await iconsFor(sites);

  const files = new Map<string, Icon>();
  for (const icon of icons.values()) if (icon) files.set(icon.file, icon);

  const found = [...icons.values()].filter(Boolean).length;
  report(
    `${found} of ${sites.length} sites have an icon` +
      (found < sites.length ? "; the rest show their initial." : "."),
  );

  return [...files.values()].map((icon) => ({
    params: { file: icon.file },
    props: { icon },
  }));
}) satisfies GetStaticPaths;

type Props = InferGetStaticPropsType<typeof getStaticPaths>;

export const GET: APIRoute<Props> = ({ props }) =>
  new Response(props.icon.body, {
    headers: { "content-type": props.icon.type },
  });
