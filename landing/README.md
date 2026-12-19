# Lares landing page

This is an isolated Astro project. Only `landing/` is needed for the build. It uses no scripts, fonts or assets from other origins.

- The Agenda, Daily and Budget PNGs are copies of the real, fictional demo screenshots in [docs/images](../docs/images/). Keep the copies identical when refreshing them.
- The gallery shows real 1280×820 screenshots of three customized Lares web dashboards. Each used a fresh test vault with a custom home screen reading fictional Markdown notes through the dashboard snapshot. Casa has household plans and collections, Studio groups client projects and sums invoice amounts, and Workbench brings together tickets, follow-ups and decisions. Keep these separate from the stock screenshots. The customizations are examples and are not installed during setup.
- The page describes the current setup (defaults, optional personalization) and must match [setup/SETUP.md](../setup/SETUP.md) and the root README. The landscape is an inline SVG.

Run from this directory with Bun 1.4.4.

```sh
bun install --frozen-lockfile
bun audit --audit-level=high
bun run build
cmp public/agenda.png ../docs/images/agenda.png
cmp public/budget.png ../docs/images/budget.png
cmp public/daily.png ../docs/images/daily.png
```

The root suite covers the repository. Run these additional checks separately because this site's lockfile is independent. Keep the 14-day release minimum in `bunfig.toml` when resolving updates. Inspect the complete `bun audit` report as well.

## Deployment checklist

1. Import the GitHub repository into Vercel. Select `main` for production, the Astro preset and `landing` as Root Directory. Disable inclusion of files outside that directory. Leave analytics, speed insights and the production toolbar off.
2. Use `bun install --frozen-lockfile` as Install Command, `bun run build` as Build Command and `dist` as Output Directory. No environment secrets or adapter are needed.
3. Deploy and check the generated URL. Verify the setup prompt, all three images and the absence of third-party requests or cookies.
4. Add `lares.dawichi.dev` under project Settings → Domains for production. At the existing DNS provider, set the CNAME host `lares` to the exact target displayed by Vercel. Complete TXT verification only if requested. Leave the apex and nameservers unchanged.
5. Wait for domain verification and TLS, then repeat the checks over HTTPS on the subdomain.

[Build settings](https://vercel.com/docs/builds/configure-a-build) · [Custom domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain)
