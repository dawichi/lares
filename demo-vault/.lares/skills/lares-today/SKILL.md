---
name: lares-today
description: Show what needs attention today in this Lares vault (overdue and upcoming loops and reminders, recent changes). Use when the user asks what is due, what is pending, or for a daily overview.
---

# What needs attention today

1. Run `.lares/bin/lares today` from the vault root (`--json` for machine-readable output; `--days n` for a longer horizon).
2. Summarize for the user: overdue items first (how late, which area), then today, then the coming days.
3. For each overdue loop, offer the next step: do it, move its `review` date (with a reason in the row's `source`), or close it (`done` or `dropped`).
4. Never change a registry row without the user's answer.
