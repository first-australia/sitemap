// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  // The deploy workflow sets SITE_URL and BASE_PATH from the repository's
  // GitHub Pages settings. With a custom domain the site is at its root; without
  // one it's at https://<owner>.github.io/<repository>/. The fallbacks are for
  // building on your own computer.
  site: process.env.SITE_URL || 'https://sites.firstaustralia.org',
  base: process.env.BASE_PATH || '/',
});
