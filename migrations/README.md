# Release migration guides

The maintainer includes a Markdown guide named `vX.Y.Z.md` before signing each release. Keep earlier guides so vaults can upgrade across multiple releases. Even a release without manual steps needs a guide.

Each guide describes the changes, affected paths, toolchain requirements, manual steps and verification. Record each new reserved core schema name as a breaking change and name its kind.

When a new core name collides with a vault-owned dataset, choose a free unprefixed name. Rename the descriptor and change its `name`. Update foreign keys, link values, views, import mappings and instructions that name the dataset. Keep the CSV at its existing path unless a separate migration requires moving it. Run `lares doctor --only contract` and commit the manual changes through the normal hooks before replanning. For registries and typed notes, also update the schema or type references in frontmatter.

Lares displays the guides from the verified release as text. Use the normal agent and Git hooks for any manual edits.
