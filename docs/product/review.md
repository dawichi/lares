# Lares naming, positioning and launch review

**13 December 2026 · Reviewed proposal · README and local landing page approved with adjustments**

Keep **Lares** for this small, open-source project. Pair the name with a precise description and share the full URL. Lead with one ordinary request, the file it changes and the result on the dashboard. The four screenshots already show enough of the interface. The missing piece is seeing the agent do the filing.

The goal is for someone receiving a link to understand the project, decide whether it suits them and try it without a walkthrough. Assume zero incremental spend, a small audience reached mostly by direct links and no requirement to grow. The proposed address is `lares.dawichi.dev`. This document describes a possible page, not a live deployment.

## 1. Name and likelihood of confusion

The original assessment underestimated two exact name matches. Both are active in adjacent areas. A distinctive name would have a real advantage if people needed to find this project from memory.

| Project | What the first-party material shows | Where confusion is likely |
| --- | --- | --- |
| [Heiberg Industries Lares](https://lares.is/) · [source](https://github.com/Heiberg-Industries/lares) | An open-source platform for running agents for a business. Its memory includes Markdown in Git. Agents handle inboxes, calendars and follow-ups. | The closest match. Even “open-source Lares GitHub Markdown agents” could describe either repository. |
| [Olares Lares](https://www.olares.com/blog/meet-lares-olares-native-agent/) | An agent on an Olares device that can organize files, inspect the system and use connected models and tools. | “Lares local AI assistant” could easily mean this product. |
| [This repository](https://github.com/dawichi/lares) | A single-owner vault with conventions, validation, agent instructions and a read-only dashboard. Claude Code or Codex maintains the records. | A reader may assume Lares supplies a new assistant or hosts models. Name the existing agent in the first few lines. |

**Why keep it?** The name is short, easy to type and works in commands such as `lares today` and `lares doctor`. The [Roman household guardians](https://research.ncl.ac.uk/expandedinteriors/projectinformation/romanobjects/) give it a fitting association with everyday care. The name still works if supported agents change. Its main weaknesses are searchability and the lack of an obvious category when heard aloud.

For a link shared directly, the domain, repository owner and one sentence can resolve most of the ambiguity. A dedicated domain adds little here. The subdomain helps identify the project once someone has the link. It does nothing for someone told only to “look up Lares.” An agent choosing the wrong installation source is the most consequential failure to prevent.

| Choice | Judgment |
| --- | --- |
| Lares alone on every surface | Too ambiguous for search, link previews and setup instructions. |
| Lares with a consistent description and explicit source | Recommended. Preserves the name and CLI while making direct sharing practical. |
| A new, more distinctive name | Prefer this if discovery by name becomes important, users repeatedly land on another project, or a real command or distribution conflict emerges. If broad distribution is already planned, revisit before investing in a logo. |

Use **Lares** in the wordmark, the repository link in technical references and the full repository URL in every installation prompt. Give the page title and social preview a descriptive phrase. Avoid “Lares AI,” “the Lares agent” and “install Lares” without a source. Keep third-party comparisons in this review unless actual confusion warrants a short public clarification.

This is a positioning assessment. It establishes neither trademark availability nor exclusive rights. The audience size and subdomain are factors in discoverability, not legal clearance.

## 2. Audience and positioning

Start with people who already use Claude Code or Codex and are comfortable letting an agent work in a local folder. The strongest fit is someone who likes plain files and has tried keeping a second brain but tires of filing every update. Personal administration, freelance records and individual work notes are examples of the same need. Each vault has one owner.

The [product vision](vision.md) contains the clearest explanation of the division of labor.

> Writing is the agent's job, reading is the person's.

Turn that principle into three promises a visitor can verify.

1. **Your agent does the filing.** Give it a fact or a document. Show where the information ends up and how to find it later.
2. **You keep the records.** Open a real Markdown file, CSV row or local Git diff. The files remain readable if you stop using Lares.
3. **The system can change with you.** Ask for a different view of existing data. Explain when the agent needs new data or code to fulfill a request.

The dashboard is a way to read the records. The agent is an existing tool the user brings. Lares provides the structure that connects them. This distinction also answers the strongest objection from a developer who already keeps a folder of Markdown files. Lares adds shared conventions for agents, checks on changes, reviewable history and views over the same records.

### Suggested copy

**Primary descriptor and page title**

> Lares — A second brain maintained by your AI agent.

**GitHub About**

> An open-source, local-first second brain maintained by Claude Code or Codex. Plain files, local Git history and a read-only dashboard.

**Suggested share text**

> Already use Claude Code or Codex? Lares lets the same agent organize your personal records in plain files. See an example at lares.dawichi.dev.

Use the repository URL until the page is live. A share preview should include the wordmark, descriptor and one legible example. Suggested GitHub topics include `second-brain`, `personal-knowledge-management`, `local-first`, `markdown`, `claude-code` and `codex`. Repository metadata changes require separate approval.

| Alternate line | Where it works |
| --- | --- |
| Your life, in plain text. | Short editorial headline. Follow immediately with the agent explanation. |
| Your second brain, in your home directory. | Strong developer-oriented variant. |
| Your agent writes. You stay in control. | Ownership section with a real diff. |
| A home for everything worth remembering. | Warm closing line, weaker at explaining the product. |
| Tell your agent. Keep your records. | Short caption for a demonstration. |
| A second brain you don't have to maintain. | Compelling but overstates automation. Users still guide the agent, review changes and choose backups. Prefer “A second brain your agent helps maintain” if the stronger claim creates false expectations. |

Avoid “a second brain for AI agents.” It suggests a memory service for the agent and increases the overlap with the other projects.

## 3. One demonstration for both surfaces

Use the [fictional demo vault](../../demo-vault/) exclusively. Pick one request that is easy to understand without financial data or a long explanation. Show the same words and date in three places.

**Request**

> Add “Check if the winter wipers streak” to my car tasks, due December 17, 2026.

**Record** — The existing [loops registry](../../demo-vault/loops.md) contains L-014, an open car task due on 2026-12-17. Show a readable excerpt with the task, area, status and due date. A visitor should be able to open the source file directly.

**Result** — The [Agenda screenshot](../images/agenda.png) shows that task under Later on December 10, 2026. Crop around the card and keep the heading visible. Explain that this is a dated example. The column changes with the current date.

**Follow-up**

> What do I need to do for the car this month?

This is proposed copy based on an existing record. The screenshot proves the result exists, not how it was created. For a real recording, reproduce the change in an isolated demo copy starting without that row. Verify the diff, the dashboard and any answer before presenting them as observed. Do not duplicate the task in the committed demo vault. Keep an illustrative exchange clearly labeled if no recording is made.

A text prompt, a real file excerpt and one crop are enough for the first version. Optional later examples include an imported bank export and Budget, an interview update and the Career board, or a request for a monthly car-cost chart. Verify each independently. A multi-step car insurance example involving an expense and renewal reminder is useful only after checking the actual behavior.

## 4. README proposal

The [current README](../../README.md) is strong technical documentation. Keep the platform limitations, backup choices, agent-provider disclosure and developer instructions. The opening asks readers to absorb file formats, release mechanics and backup tooling before they see a reason to install. Move the first useful interaction earlier.

### Draft opening

> # Lares
>
> **A second brain maintained by your AI agent.**
>
> Tell Claude Code or Codex what you want to remember. Your agent organizes your notes, tasks and records in plain files on your computer. Ask about them later or open a local, read-only dashboard.
>
> You can inspect every change in Git and keep the files even if you stop using Lares.
>
> Open source · MIT · macOS · Beta

Add links to Getting started, the demo vault and documentation. Add the website only when available. Put the example prompt immediately above the Agenda image and the source excerpt beneath it. Keep the provider disclosure visible before any setup prompt.

### Proposed reading order

1. **Overview** with the short description, useful links and beta status.
2. **How it works** with the request, record and result above.
3. **What you can track** with a few examples across personal, freelance and individual work use. Explain that the ledger is optional.
4. **A look inside** with a small file tree, a full-width Budget example and links to secondary views.
5. **Getting started** with prerequisites before commands, a copyable prompt, the interview, terminal confirmation, backup choice and dashboard options. Keep the browser option visible for people without Rust.
6. **Privacy and ownership** with local storage, provider access, encrypted backups and the limits of each claim.
7. **Under the hood** with validation, schemas, Git hooks, modules, upgrades and the CLI. Keep the detailed developer guide linked.
8. **Contributing, security and license** with the existing contribution policy intact.

### Screenshot decisions

| Existing asset | Decision |
| --- | --- |
| [Agenda](../images/agenda.png) | Keep first. Pair with the request so it reads as the result of an agent interaction. On mobile, give the relevant card its own readable crop. |
| [Budget](../images/budget.png) | Give it more width. The category limits and comparisons explain why structured records are useful. Label the optional ledger. |
| [Views](../images/views.png) | Use as evidence of customization. Show a relevant chart at readable size or link the full image. The current half-width thumbnail loses detail. |
| [Career](../images/area-board-dark.png) | Keep as a secondary example of work use and dark mode. It can sit behind a link or expandable section. |

Additional visuals in priority order are the demonstrated agent change, a small source excerpt, a verified custom view and optionally a Git diff or Changes view. Skip a larger dashboard gallery. Use descriptive alt text and avoid screenshots of text when selectable text will do.

## 5. Landing page proposal

The site should answer “What is this?”, “Would I use it?”, “Where does my information go?” and “How do I try it?” The README remains the installation reference. Follow [ADR 0014](../decisions/0014-landing-static-on-vercel.md) for a static Astro page under `landing/`, with local assets, no tracking, cookies, external fonts or CDNs. Keep the proposed subdomain. Hosting configuration and publication are separate decisions. The README can stand alone if deployment is deferred.

### First version

**Header** — Lares, How it works, Docs, GitHub. Keep navigation small.

**Hero**

> # Your life, in plain text.
>
> Lares is a second brain maintained by Claude Code or Codex. Tell your agent what to remember, then find it in your files or on a local dashboard.
>
> See how it works · Get started on GitHub
>
> MIT licensed · macOS · Beta · Installed from source

Use the descriptive page title even with the shorter headline. Put the opening request and its result within the first scroll. If readers miss what the product does, promote the primary descriptor to the headline.

**Just tell your agent** — Show the wipers example with the matching card and file excerpt. Start with a static example. If more examples earn their space, offer Everyday life, Finances and Work as keyboard-accessible choices. Swap locally stored content only. Label the examples and avoid a simulated live input.

**What you can track** — Use short, concrete examples such as a renewal, a household budget, a project follow-up, an interview, a journal entry or a games collection. Show one optional Budget screenshot. Describe the ability to add other areas through the agent.

**It's a folder** — Put a real excerpt beside this abbreviated tree, using an example vault root.

```text
~/brain/
├── about/
├── areas/
│   ├── car/
│   ├── career/
│   ├── home/
│   └── journal/
├── sources/
├── events.csv
├── loops.md
└── .lares/
```

> Open your records in any editor. Inspect changes with Git. If you stop using Lares, your files are still yours.

**Make it yours** — Pair “Show my car costs by month” with a verified chart from the [car dataset](../../demo-vault/areas/car/data/costs.csv). Explain that the dashboard can prepare a prompt for the agent, which writes the view. Fold this into the example section if the page feels long.

**Know where your data goes** — State the boundaries plainly and repeat the provider caveat beside setup.

- The vault is a local Git repository with no remote. A hook blocks pushes.
- The desktop dashboard is read-only and has no network access. The optional browser mode uses loopback.
- Optional Restic backups are encrypted before transfer to selected targets.
- Vault content read by Claude Code or Codex goes to the model provider under its terms. Avoid claims of complete privacy, offline inference or zero data transfer.

**Bring your own agent** — Link to the current prerequisites and [guided setup](../../setup/SETUP.md). State that macOS is supported, Linux and Windows are experimental, and users need an existing agent setup. Distinguish the MIT license from any model-provider costs. Use this exact source in the copyable prompt.

```text
Set up Lares from https://github.com/dawichi/lares.
Read setup/SETUP.md and run /setup with me.
```

**Footer** — GitHub, documentation, license and optionally a short explanation of the name.

> In ancient Rome, the Lares were guardians of the household. This one lives in your home directory.

### Visual direction

Extend the dashboard's warm off-white, muted blue and charcoal palette. Use a readable sans-serif for body copy, optionally a locally available editorial serif for headings and monospace for file excerpts. Start with a wordmark or a simple house or hearth symbol that remains legible at favicon size. Check for resemblance to the other projects before finalizing a mark.

Favor large, legible product details and restrained borders. Avoid decorative AI imagery and motion that competes with the example. Check narrow screens, contrast, keyboard use, reduced motion and a useful no-JavaScript reading order. A dark theme is optional. No new dependency is needed to evaluate this direction.

## 6. Effort, distribution and review

**Recommended sequence after review**

1. Agree on the name, descriptor, canonical URL and accurate claims.
2. Verify one example with fictional data. Reuse it across the README, page and share preview.
3. Rewrite the README opening and reorder the existing material. Check comprehension before adding more visuals.
4. Build the short static page if desired. Prioritize the example, ownership, privacy and setup. Add extra examples only if they answer questions readers still have.
5. Prepare a social preview and suggested repository metadata. Share a direct link when ready. An optional technical write-up could explain how a coding agent maintains structured personal records with Markdown, CSV and Git.

Skip paid promotion, a separate domain purchase, a launch campaign, newsletters, dedicated social accounts, community infrastructure, SEO publishing and analytics. No ongoing content calendar is necessary.

**Low-effort validation** — Give someone the link without a walkthrough. After a short look, ask what Lares does, which tool writes the files, where the information goes and how they would start. Watch whether they select the right repository. Later, ask what they kept tracking and where they needed help. A useful outcome is a reader who can explain the workflow and decide whether it fits. Star counts are incidental.

### Brief for the next reviewing agent

Review this proposal independently before implementation. Return a verdict on each major recommendation, with objections, suggested edits and evidence. Keep the review separate from implementation.

- Reassess the exact-name collisions against direct-link distribution. Identify any concrete confusion that the descriptor and explicit source fail to resolve.
- Check whether a new visitor can distinguish the framework from an AI assistant, hosted service, collaborative workspace or editable task app.
- Compare proposed copy with the [vision](vision.md), [setup guide](../../setup/SETUP.md), [dashboard architecture](../architecture/dashboard.md), [threat model](../security/threat-model.md) and current implementation. Flag any unsupported or overstated claim.
- Inspect the demo evidence. Verify dates, task type, source path, optional modules and the distinction between an illustrative prompt and an observed interaction.
- Challenge the headline choice, screenshot order, mobile readability and size of the first page. Identify what can be removed without losing comprehension.
- Check the zero-spend constraint, [repository rules](../AGENTS.md) and [work queue](../work/TODO.md). Flag any required approvals separately. This proposal authorizes no README edits, new dependencies, logo work, deployment, repository settings changes or publication.
