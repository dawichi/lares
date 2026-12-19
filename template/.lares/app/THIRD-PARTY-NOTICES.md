# Third-Party Notices

Lares is MIT-licensed ([LICENSE](LICENSE)). This file lists third-party code that is **copied or adapted into Lares' own source files**. Installed packages (`bun.lock`, `desktop/Cargo.lock`) keep their own license files. In the Lares repository, `docs/architecture/dependencies.md` ("Licenses") lists the licenses they use, and `scripts/check-licenses.ts` checks every one of them against an MIT-compatible list.

## SES (Endo)

- **Used in:** `desktop/ui/public/harden.js` (the enablement list and the override-taming technique).
- **Source:** SES 2.3.0, `src/enablements.js` and `src/enable-property-overrides.js`, <https://github.com/endojs/endo/tree/master/packages/ses>.
- **Copyright:** Copyright 2018 Endo Contributors. `src/enable-property-overrides.js` is itself adapted from SES/Caja, Copyright (C) 2011 Google Inc.
- **License:** Apache License 2.0, full text in [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).
- **Changes:** rewritten as one standalone classic script by The Lares Authors; the "severe" list is extended with Array.prototype.forEach and values for Vega Facet and Impute.
- **NOTICE:** neither the SES package nor the Endo repository has a NOTICE file, so there is no NOTICE text to carry over (Apache-2.0 section 4(d)).

## shadcn/ui

- **Used in:** `desktop/ui/src/components/ui/` (the component files, each marked "shadcn/ui" in its header comment).
- **Source:** shadcn/ui, <https://github.com/shadcn-ui/ui> (components copied into the project as its documentation intends).
- **Copyright:** Copyright (c) 2023 shadcn.
- **License:** MIT License, full text in [`licenses/MIT-shadcn-ui.txt`](licenses/MIT-shadcn-ui.txt).
- **Changes:** adapted by The Lares Authors to the Lares design tokens, trimmed (the sidebar keeps only what the dashboard uses; its state is a setting, not a cookie), and made to work under the dashboard's strict CSP (no injected styles).

## IBM Plex Sans and IBM Plex Mono (fonts)

- **Used in:** `desktop/ui/src/fonts.css`, which bundles the latin and latin-ext `woff2` files of IBM Plex Sans (300, 400, 500, 600) and IBM Plex Mono (400, 500) from the `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` 5.3.0 packages into the dashboard's build.
- **Source:** IBM Plex, <https://github.com/IBM/plex>, packaged by Fontsource, <https://fontsource.org>.
- **Copyright:** Copyright 2017, 2019 IBM Corp. All rights reserved.
- **License:** SIL Open Font License 1.1, full text in [`licenses/OFL-1.1-IBM-Plex.txt`](licenses/OFL-1.1-IBM-Plex.txt). The fonts are used unmodified and are not sold by themselves.
