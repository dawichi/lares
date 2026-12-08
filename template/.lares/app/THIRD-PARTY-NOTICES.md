# Third-Party Notices

Lares is MIT-licensed ([LICENSE](LICENSE)). This file lists third-party code that is **copied or adapted into Lares' own source files**. Installed packages (`bun.lock`, `desktop/Cargo.lock`) keep their own license files and are listed in `docs/architecture/dependencies.md` in the Lares repository.

## SES (Endo)

- **Used in:** `desktop/ui/public/harden.js` (the enablement list and the override-taming technique).
- **Source:** SES 2.3.0, `src/enablements.js` and `src/enable-property-overrides.js`, <https://github.com/endojs/endo/tree/master/packages/ses>.
- **Copyright:** Copyright 2018 Endo Contributors. `src/enable-property-overrides.js` is itself adapted from SES/Caja, Copyright (C) 2011 Google Inc.
- **License:** Apache License 2.0, full text in [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).
- **Changes:** rewritten as one standalone classic script by The Lares Authors; only the "severe" list is kept.
- **NOTICE:** neither the SES package nor the Endo repository has a NOTICE file, so there is no NOTICE text to carry over (Apache-2.0 section 4(d)).
