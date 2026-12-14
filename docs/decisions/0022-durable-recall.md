# 0022. Durable recall and audience boundaries

Accepted for the next release. Extends ADRs 0005, 0008 and 0020.

## Context

A person may start a fresh session with a different agent for each subject. Project summaries, evidence and unresolved commitments need to survive the loss of a chat. The owner may also want to reason about sensitive intentions without putting those intentions on a common screen or in a reply.

## Decision

- Use vault files for durable state. Keep dated evidence, distinguish a current conclusion from superseded decisions and record uncertainties. On authorized changes, reconcile related commitments. A read-only question never grants permission to modify a vault.
- Use deterministic, local, disposable retrieval shared by the dashboard and CLI. Results point to evidence. Review the current record before acting. A match does not establish that the text is true or current.
- Keep the dashboard read-only. Daily separates review dates from obligations. Completing work may yield a decision, a handoff or another question. Offer a conversation about the outcome as well as a status-only prompt.
- Reserve root `private/` for owner-only prose. Deny dashboard file, listing and diff access even with an explicit allow-list prefix. Omit this directory from ordinary snapshot reads and search. Use neutral file names and commit messages. No typed data, action lists or dashboard links belong there.
- Separate permission to process information from permission to disclose it. For external drafts use the minimum approved facts for the intended audience. An agent operating as the owner still has local file access. Keep material that cannot be sent to a model outside its reach.

## Consequences

The application provides no background reminder delivery or model calls. Agent behavior depends on the active tool and instructions. Review and test it separately from deterministic validation. Git history, backups, user-supplied commit messages, and copies elsewhere may retain sensitive information. A hidden screen is a convenience, never authentication.
