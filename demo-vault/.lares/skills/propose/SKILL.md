---
name: propose
description: Prepare a reviewed local patch and issue draft for a structural contribution.
---

Ask what structural change the user wants to contribute. Select only the specific schemas, views, skills, supported module files or app source needed to explain it. Run `lares propose plan --path <path>` with one `--path` per file.

If the scan stops, rewrite examples with the user in conversation. Save sanitized replacements under a named directory such as `.lares/state/proposal-draft/`, mirroring their vault-relative paths. Optionally add an `issue.md` with the description and verification steps. Repeat the plan with `--draft .lares/state/proposal-draft`. Keep the original vault files as they are.

Show the user the complete reviewed patch and issue text. After they confirm, run `lares propose write --path <path> --approve <digest>` with the same paths and draft options to save the pair locally. Stop after the local export. Any submission requires separate explicit approval.
