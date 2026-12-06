# ADR 0014: Landing page: static Astro on Vercel, no tracking

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** None
- **Superseded by:** None

## Context
The project needs a public landing page that reflects its privacy stance.

## Decision
`landing/` is an Astro site with static output, deployed on Vercel with the root directory set to `landing/`, so nothing else in the repository is part of the deploy. It may deploy while the repository is private. No third-party tracking, cookies, external fonts or CDNs. If metrics are ever needed, only cookieless aggregate analytics, disclosed in the footer. Screenshots and examples come exclusively from the demo vault.

## Consequences
The astro-website profile applies to `landing/`.

## Alternatives considered
GitHub Pages (requires a public repository), Cloudflare Pages (no advantage given existing usage).
