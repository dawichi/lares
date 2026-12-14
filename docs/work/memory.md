# Durable memory delivery plan

Target v0.2.0-beta. The product test is whether a different agent can pick up a topic from files alone, identify the latest agreement and its source, and explain what remains open without exposing private reasoning. See [ADR 0022](../decisions/0022-durable-recall.md).

## Integration gates

| Work | Acceptance check |
|---|---|
| Registry integrity | Removing metadata, detaching rows and duplicating an ID must fail validation. A valid blank registry must pass. |
| Passive daily overview | Show timed appointments, due commitments, follow-ups, the next week and quick references. Refresh a visible screen and recover from failed reads without losing the previous snapshot. |
| Retrieval | Search by topic and record ID from the CLI and dashboard. Confirm a fresh session can cite the original record. Test both a populated and an empty vault. |
| Agent guidance | Capture a fragment, reconcile a later correction, prepare and debrief a meeting, distinguish a handoff from completion and draft an audience-appropriate reply. |
| Discretion | Deny root private notes in both readers and their history APIs. Check symlinks, neutral commit subjects, search and screen hiding. |
| Distribution | Keep user-owned router edits during upgrades. Document stricter validation and new reserved paths. Distinguish the tagged beta from upcoming functionality. |

## Local verification

The development build passed the Bun suite, Rust vault access tests, macOS desktop and web interaction checks, and the isolated setup, backup, restore and upgrade rehearsal. The landing build uses the same Daily image as the repository. These checks cover app behavior. The [agent scenarios](../quality/memory-evaluations.md) still need live runs in both directions.

## Field tests before wider adoption

1. Rehearse on fictional data with two different agents. Record missed facts, duplicate records, false closures and incorrect disclosures. A private disclosure or a silent loss blocks rollout.
2. Run an opt-in trial alongside an existing system after verifying restore. Measure successful next-day retrieval and how often a question about an outcome provides useful context. Keep pilot content out of the upstream repository.
3. Exercise independent work on separate topics that share a registry. Verify both updates survive and neither commit captures unrelated edits. A file-based handoff alone cannot enforce concurrency.
4. Verify launcher, hook, CRLF, backup and desktop behavior on Windows before routine use there. See LARES-081.

## Follow-ups

- Add per-occurrence completion and exceptions after defining how to preserve history and migrate existing recurring events. Keep unresolved reviews visible.
- Evaluate a metadata-only raw inbox count separately from access to raw contents. Evaluate saved views, simple status shortcuts and optional notifications with users before changing the read-only boundary.
- Test the cost of periodic refresh at design scale. Profile full reads before introducing cache invalidation or a persistent index.
- Specify intentional removal across working files, version history, backups and exports. Never imply that moving or archiving a note erases earlier copies.
