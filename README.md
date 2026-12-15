# FIRST Australia website directory

One page that lists every FIRST Australia website, built from a single list:
[`src/data/sites.yaml`](src/data/sites.yaml).

It's a static site built with [Astro](https://astro.build). It's hosted on
DigitalOcean App Platform, which rebuilds it on every push to `main`. Visitors
get plain HTML: the only JavaScript is the search box.

## Adding or changing a site

You don't need to install anything. On GitHub:

1. Open `src/data/sites.yaml` and click the pencil icon.
2. Copy an existing entry and change it. The fields are explained at the top
   of the `sites:` list.
3. Click **Commit changes**. Either commit to `main`, which goes live in a few
   minutes, or open a pull request for someone to review first.

To take a site off the page without losing its details, add `public: false`.
The `host` and `owner` fields aren't shown on the page. They're there so the
file doubles as a record of what we run, where it runs, and who looks after
it.

If an entry has a mistake (a missing field, a misspelt field name, an address
without `https://`, a group that doesn't exist), the build fails and the log
names the entry:

```
src/data/sites.yaml needs fixing before the site can build:
  - Site 2 ("Event dashboard"), url: should be the full address, starting with https://
```

A failed build deploys nothing, so the live site stays as it was. The **Build**
check on GitHub shows the same message.

## Site icons

Each card shows the site's own icon. The build fetches it from the icons the
site declares, or its `/favicon.ico`, shrinks it to a small PNG and serves it
from this site. Visitors' browsers never contact the listed sites or a favicon
service. Icons are fetched afresh on every build, so a site's new icon appears
at the next deploy.

If a site's icon can't be fetched, its card shows the site's initial and the
build log says why. The build still succeeds. On GitHub, the reasons appear as
warnings on the **Build** run's page.

To choose a site's icon yourself, set `icon` on its entry in `sites.yaml`: an
`https://` image address, a file you've added under `public/` (for example
`/custom-icons/soundboard.png`), or `none` for just the initial.

## Changing the sections

The `groups:` list at the top of `sites.yaml` sets the page's sections and
their order. A section with no public sites is left off the page.

## Running it on your computer

You need Node.js 26 and pnpm 12.4.2, the version pinned in `package.json`.
Corepack, which comes with Node.js 26, fetches the right pnpm for you. Turn it
on once:

```bash
corepack enable pnpm
```

Then:

```bash
pnpm install
```

```bash
pnpm run dev
```

Then open http://localhost:4321. The page reloads as you edit `sites.yaml`.
`pnpm run build` produces the finished site in `dist/`.

## Deploying

The App Platform settings are in [`.do/app.yaml`](.do/app.yaml). The first
time:

1. In `.do/app.yaml`, set `github.repo` to this repository and `domain` to the
   address you want.
2. Give DigitalOcean's GitHub app access to this repository, then create the
   app:

   ```bash
   doctl apps create --spec .do/app.yaml
   ```

3. Where that domain's DNS is hosted, add a `CNAME` record from the chosen
   name (e.g. `sites`) to the app's default address
   (`something.ondigitalocean.app`, under the app's **Settings > Domains**).
   App Platform then issues the HTTPS certificate itself.
4. In [`astro.config.mjs`](astro.config.mjs), set `site` to the same address.

After that, pushing to `main` deploys.

## Broken link checks

[`.github/workflows/check-links.yaml`](.github/workflows/check-links.yaml)
visits every address in `sites.yaml` each Monday morning, including the ones
with `public: false`. If any fail, it opens an issue labelled `broken-links`
listing them, or updates the one already open. You can also run it from the
**Actions** tab.

Some sites turn away automated checkers even though they work in a browser.
To skip one, add its address to a `.lycheeignore` file in the repo root.

In a public repository, GitHub turns scheduled workflows off after 60 days
without any commits. If the Monday check stops running, re-enable it in the
**Actions** tab.

## Files

| Path                        | What it is                                 |
| --------------------------- | ------------------------------------------ |
| `src/data/sites.yaml`       | The list. Most changes happen here.        |
| `src/lib/sites.ts`          | Reads and checks the list.                 |
| `src/lib/icons.ts`          | Finds and shrinks each site's icon.        |
| `src/pages/icons/[file].ts` | Writes the icons into the built site.      |
| `src/pages/index.astro`     | The page, its styles and the search box.   |
| `src/layouts/Layout.astro`  | Shared page head, colours and dark mode.   |
| `src/pages/404.astro`       | The "page not found" page.                 |
| `.do/app.yaml`              | DigitalOcean App Platform settings.        |
| `.github/workflows/`        | The build check and the weekly link check. |
