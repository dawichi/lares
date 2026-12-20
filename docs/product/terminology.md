# Terminology

**Status:** Official English terms for everything an owner reads: the README, the landing page, the setup guide, the dashboard and the agent instructions. Technical identifiers do not change (see the end).

## Terms

| Term | Meaning |
|---|---|
| **Lares** | The product: the framework, the commands and the default dashboard that you install. |
| **Brain** | The owner's information system: one folder of plain files (Markdown, CSV and YAML) with its Git history, which the owner reads and the agent keeps current. Default location `~/brain`. |
| **Dashboard** | The visual interface to a brain. It shows what the files contain. As shipped it is read-only. |
| **Area** | A topic of a brain, such as finances, home or projects. It has its own folder, status and instructions. |
| **Tab** | A page within an area. |
| **View** | A visualization of data: a chart, a table, a stat or a board. Views are defined in files and drawn by the dashboard. |
| **Module** | An extension for a domain, such as a finance ledger or a media log. It adds record types, importers and views, and is installed only on request. |
| **Agent** | The AI assistant (Claude Code or Codex) that maintains and evolves the brain. It writes facts and keeps them valid. |

## Usage

- Write **brain** in prose addressed to an owner: "your brain", "set up a brain", "the demo brain". Do not alternate with "vault" in the same text.
- A brain belongs to one owner. "Lares" names the product, not the owner's data: say "your brain", not "your Lares".
- Use **area**, **tab**, **view**, **module** and **agent** only in these senses. A table, a stat or a board is a kind of view, not a separate term.
- Capitalize a term only at the start of a sentence, in a heading or when it names a labelled part of the interface, as in "Daily" or "Agenda".

## What stays unchanged

These are identifiers, not prose, so they keep their current spelling:

- the `--vault` flag and every other command-line flag, option and environment variable;
- paths and file names such as `demo-vault/`, `template/vault/`, `vault.yaml`-style keys and the `.lares/` folder;
- the `lares` command, the repository name and every link target;
- schema, manifest and contract field names, and the literal text that tools match, such as the session marker `✅ vault router loaded`;
- accepted ADRs, migration guides for earlier releases and other history, which describe the product as it was named then.

A technical document that must name one of these identifiers writes it in code formatting and may use "vault" there. Owner-facing text says "brain".
