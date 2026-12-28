# Vault, Contract and Modules

**Status:** Proposed design. Decided items cite their ADR. Module packaging is decided ([0015](../decisions/0015-module-package-format.md)).

## Vault location and layout

- **Location:** a non-hidden folder in the user's home directory. `/setup` offers `~/brain`, `~/vault` or `~/<name>`, or a custom name. The framework folder inside it is always `.lares/` (Decided).
- **Constraints checked by `lares doctor`** ([0004](../decisions/0004-data-never-leaves-unencrypted.md)): Git repository with **no remote**, not inside a cloud-synced folder, OS full-disk encryption enabled (warn if it can't be confirmed).

```
~/<vault>/
├── AGENTS.md            root router (≤ ~100 lines); CLAUDE.md links to it
├── .lares/              framework copy (see below)
├── about/               stable profile: the person, people, preferences, how to work with them
├── loops.md             registry: open things (status, review date)
├── reminders.md         registry: dated items
├── decisions.md         registry: life decisions with date and source
├── areas/<module>/      AGENTS.md, status.md (current state), optional history.md (dated past), module content (data/*.csv, logs, notes)
├── knowledge/           synthesized knowledge
├── sources/<area>/      immutable raw material; sources/_drop/ is the inbox
└── derived/             git-ignored output of `lares build`
```

- The **session start** loads only the root `AGENTS.md`. Each area's `AGENTS.md` is read when a task touches that area. A first-response check (a visible marker the root router asks the agent to emit) confirms the router was loaded.
- **Sources are immutable:** a file under `sources/` (except `_drop/`) MUST NOT be modified, deleted, renamed or replaced once committed. `lares doctor` flags changes by comparing against Git history (`safety.source-modified`, [platform checks](../security/platform-checks.md)). A **new** file is not a change: an agent files a document waiting in `_drop/` with `lares file <from> <to>`, to a path that doesn't exist yet ([design](core-cli-hooks.md#filing-a-document-into-sources-v061), v0.6.1).
- **Provenance (Decided):** every distilled fact carries an absolute date and a source. In registries and datasets that means columns (`date`, `source`). In prose, the convention is `(YYYY-MM-DD, <source>)`.

## `.lares/` (framework copy)

```
.lares/
├── manifest.yaml        lares version, bun version, installed modules, vault settings
├── upstream.lock        upstream tag + commit + sha256 per framework file (written by /setup, /upgrade, /reset-app only)
├── CHANGES.md           local structural changes and why (agent-maintained)
├── schemas/
│   ├── types/<type>.schema.json         typed notes
│   ├── registries/<name>.schema.json    registry row schemas
│   └── datasets/<name>.resource.json    Frictionless Tabular Data Resources (name, path, schema)
├── skills/<skill>/SKILL.md               core skills: setup, ingest, review, doctor, handoff, upgrade, reset-app, propose
├── views/<view>.view.yaml                declarative dashboard views
├── hooks/                                Git hook scripts (thin: call `lares hook …`)
├── adapters/claude-code/, adapters/codex/  agent hook config templates
└── app/                                  LICENSE, CUSTOM.md, core/, cli/, ui/, desktop/
```

An area's `status.md` may list its dashboard tabs in its frontmatter (`tabs: [Overview, Costs, Table]`, LARES-064, [ADR 0019](../decisions/0019-declarative-view-kinds-and-area-tabs.md)); views join a tab with `placement: { area, tab }` ([`spec/views.md`](../../spec/views.md)).

`manifest.yaml` is validated by `lares doctor` against `.lares/schemas/framework/manifest.schema.json` (implemented in M1 for `lares`, `bun`, `vault`, `modules`; `dashboard` and `backup` are accepted as objects until their milestones define them). A missing manifest is a warning; an invalid one is an error. `dashboard.preferences` (LARES-062) accepts only the keys and values of [`spec/ui.md`](../../spec/ui.md) "Settings": `theme`, `density`, `date_format`, `week_start`, `agenda_view`, `agenda_range` and `source_references`; anything else is a `framework.manifest-invalid` error. The dashboard reads it and never writes it: a user's agent sets it from a Settings prompt. Full sketch:

```yaml
lares: 0.1.0            # upstream release installed
bun: 1.x.y              # exact pinned version
vault:
  name: brain
  timezone: Europe/Madrid   # used by `today`; dates themselves are absolute
modules:
  - name: media-log
    version: 0.1.0
    source: upstream     # or: local
dashboard:
  allow: [about, areas, knowledge, derived, loops.md, reminders.md, decisions.md, .lares/views, .lares/schemas]
  preferences:             # optional UI defaults, versioned with the vault (LARES-062); the dashboard only reads them
    theme: dark            # system | light | dark
    date_format: day-month # iso | day-month | month-day
    agenda_view: calendar  # list | board | calendar
    agenda_range: 30       # 7 | 30 | 90
backup:
  targets: [local-disk, cloud-a]   # names only; secrets are never in the manifest
```

## Contract shapes ([0008](../decisions/0008-vault-contract-shapes.md))

| Shape | Use | Declared as | Validation |
|---|---|---|---|
| **Typed note** | `status.md`, a trip, a meeting | YAML frontmatter with `type: <name>` | JSON Schema `.lares/schemas/types/<name>.schema.json` (plus module schemas) |
| **Registry** | Human-readable lists: loops, reminders, decisions | Markdown file with frontmatter `type: registry`, `schema: <name>` and one GFM table | Columns are matched **by header name**. Required columns must exist, users may add extra columns, and each row is validated as an object against the registry schema |
| **Dataset** | Ledgers: transactions, accounts, games | CSV (RFC 4180, UTF-8, LF, header row). Declared by a Tabular Data Resource in `.lares/schemas/datasets/<module>.<name>.resource.json` with `name`, vault-relative `path` and a Table Schema under `schema` | Frictionless Table Schema subset: field types, `constraints` (required, enum, pattern, min/max), `primaryKey`, `foreignKeys` across datasets |

**Supported Table Schema subset:** specified in [`spec/contract.md`](../../spec/contract.md) (implemented and approved, Q-004).

**Conventions fixed in LARES-002:**

- A Markdown file is a typed note only when its frontmatter has `type:`. Files without it are prose and are not validated.
- A registry's frontmatter is `type: registry` plus `schema: <name>`, which resolves to `.lares/schemas/registries/<name>.schema.json`. The registry is the first GFM table in the file.
- Empty registry cells and empty CSV fields mean "absent", not an empty string.
- Dataset names are namespaced `<module>.<name>`. Foreign keys reference the target by that name.
- Issue codes live in core ([`issues.ts`](../../template/.lares/app/core/src/issues.ts)); the fixture format is in [`fixtures/README.md`](../../fixtures/README.md).
- CSV is strict RFC 4180. Blank lines are not records, and a quote inside an unquoted field is malformed. Frontmatter is YAML 1.2 (core schema) with unique keys.

**Data issues:** validation never throws away data. The core returns a snapshot plus a list of `DataIssue { severity, code, file, location (line/row/column), message, rule }`. `lares doctor` exits non-zero on `error` severity. The dashboard lists all issues.

**One bad file never hides the vault (implemented, 0.6.0).** Every reader reports a problem on the file that has it and keeps going:

- **Reading** (`core/src/vault-reader.ts`): `readVaultFiles` reads each file on its own. A file the reader can't return (not UTF-8, over the 20 MB limit of the dashboard readers, deleted between the listing and the read, a permission error) is skipped and becomes a `file.unreadable` error that names it, with a short reason and never its content. Text with a NUL character (UTF-16 without a byte-order mark) is not UTF-8 either. Only a failure to list the vault fails the read. The CLI reader (`cli/src/fs-reader.ts`) now decodes strictly and applies the same 20 MB limit as `desktop/vault-access` and `lares serve`, so `doctor` reports what the dashboard can't read instead of decoding it lossily. An unreadable dataset CSV or manifest is not also reported as missing. `doctor --staged` (the Git index reader) is unchanged.
- **YAML** (`frontmatter.ts`, `yaml-file.ts`): valid syntax that can't be converted, such as an alias to no anchor (`tags: *important*`) or too many aliases, is `frontmatter.invalid-yaml` (or the framework file's own invalid code), never an exception.
- **Frontmatter edges fail closed.** Frontmatter may hold the privacy keys (`private`, `audience`, `processing`), so only an exact `---` on line 1 opens it and an exact `---` or `...` closes it. A `---` with spaces, tabs or invisible characters around it, or an opening one after blank lines, is `frontmatter.invalid-yaml`, never a file without frontmatter. Every reader that leaves out files with frontmatter issues (context search, the dashboard's search and Knowledge, export, area pages) leaves these out too, and the dashboard's note page and its Back label show nothing of such a note, not even its heading.
- **Areas:** every `areas/<name>/status.md` is an area. When it is not a status note the dashboard can read (invalid YAML, an unknown type, no type, no frontmatter, an unreadable file), the area is still listed by its folder name, with nothing of the file shown, and its page says the status can't be read. A status note with no frontmatter or no `type:` is a `status.untyped` warning.
- **Agenda:** only errors remove a record from the agenda. A warning, such as an unknown area icon or color, leaves its milestone in place.

## Snapshot

**Implemented (M1).** The core turns a set of files (path → text) into an immutable `VaultSnapshot`: notes by type, registries (rows), datasets (typed rows with resolved foreign keys), issues and an index by area. CLI commands, hooks and the dashboard all use the same snapshot, so a file that is valid for one is valid for all (Decided, [0008](../decisions/0008-vault-contract-shapes.md)).

## Modules ([0013](../decisions/0013-modules-first-class-and-v1-catalog.md), format decided in [0015](../decisions/0015-module-package-format.md))

A module is a domain package. **Implemented (LARES-030):** the package layout, `module.yaml`, the install planner and the `doctor` checks are specified in [`spec/modules.md`](../../spec/modules.md). The first package is [`modules/media-log/`](../../modules/media-log/), and the demo vault has it installed: `scripts/sync-demo-vault.ts` installs it with the same planner, and `bun run check` fails on drift. Skills, views, UI components and importers in modules come with later milestones.

### v1 catalog (Decided order: media-log, then finance-ledger)

- **media-log:** games and books datasets, a log typed note, simple views. Its purpose is to prove the module format with minimal logic.
- **finance-ledger** (specified in [`spec/finance-ledger.md`](../../spec/finance-ledger.md), which supersedes the outline below where they differ): proves the hard parts:
  - datasets: `accounts` (with holders as data), `people`, `transactions`, `categories`, `balances` (statement checkpoints), `shared_balance` (derived);
  - **declarative CSV import mappings** (`*.mapping.yaml`): column mapping, date format, decimal and thousands separators, sign convention (single amount column vs debit/credit), encoding, header offset, the dedupe key, and the target account. Upstream ships the generic mapping engine plus **one example mapping for an invented demo bank**. Real bank mappings are written by each user's agent inside their vault and never upstream;
  - multiple accounts and multiple holders. Ownership is data (`account_holders` with shares), not configuration;
  - **reconciliation:** running balance per account checked against statement checkpoints, and a **running balance between people** (shared expenses: who paid, how the split goes, settlements) as a first-class dataset;
  - foreign keys from transactions to other modules' records (e.g. a transaction → a `media-log` game), demonstrating cross-dataset foreign keys;
  - a module view (budget page) that can't be expressed declaratively.

`career` and `home` follow in v1.x.

## Registries shipped by the template (columns decided with the provenance rule)

| Registry | Required columns |
|---|---|
| `loops.md` | `id`, `title`, `status` (`open`/`waiting`/`done`/`dropped`), `opened`, `review`, `area`, `source` |
| `reminders.md` | `id`, `date`, `title`, `status`, `area`, `source` |
| `decisions.md` | `id`, `date`, `decision`, `why`, `area`, `source` |

## v0.3.0 folder boundaries

A vault may be an entry point for independent tools. [Workspaces](../operations/workspaces.md) are excluded trees or existing external folders. Replaceable references in `mirrors/` are versioned but omitted from discovery. Original evidence remains under `sources/`. A scoped writing language can be recorded in an area's AGENTS.md. See the [adoption guide](../../template/.lares/skills/adopt/SKILL.md) before importing.
