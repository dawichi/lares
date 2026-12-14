---
name: lares-today
description: Show what needs attention today in this Lares vault (late reminders, loops to review, today's and upcoming items, unfiled captures). Use when the user asks what is due or pending, wants a daily overview, or wants to go through the day.
---

# What needs attention today

1. From the vault root, run `.lares/bin/lares today --json` (`--days n` for a longer horizon).
2. Read each item by its `kind`, because `overdue` mixes two things:
   - `loop`: `date` is when to look again, not a deadline. Say "to review", never "late". `waiting` means it depends on someone or something else.
   - `reminder`: a dated action still pending, late by `-days` days.
   - anything else: check the source file to see what the date means before calling it late.
3. Look in `knowledge/inbox/` for captures still to file.
4. Summarize briefly: late reminders, then today (with times), reviews, coming days. Give IDs, and say if `dataIssues` reports errors.
5. Before asking about an item, check whether its outcome is already recorded (`.lares/bin/lares context "topic or ID"`, and the inbox).
6. For items needing a step, offer it: do it, move the date with a reason, or close it. Change a row only on what the owner has confirmed, then record it with the `lares-memory` skill. On a read-only request, only report.
