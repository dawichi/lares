# Working across folders and apps

Open a chat in the vault. Ask what is outstanding, work in the appropriate tool, then save an outcome, its date and a verifiable reference. A new chat can resume without the original conversation. For adopting existing files, use [adopt](../../template/.lares/skills/adopt/SKILL.md).

## Pick the narrowest boundary

| Example | What stays outside | What to keep in Lares |
| --- | --- | --- |
| Family album | Originals in a photo app | Print selection, order reference and follow-up date |
| Commission | Design folder and accounting application | Scope, delivery decision, invoice status and next action |
| Research | Large instrument files | Interpretation, protocol reference and questions |
| Software project | Repository, worktrees, tracker and credentials | Working note, review link, blockers and next check |

Applications use their own permissions. Folder access is optional. Ask the owner before changing permissions. From the vault, use an existing plain directory. Paths below are examples.

```sh
lares workspace add "/absolute/path/to/studio"
lares workspace add workspaces/projects
lares workspace add "/absolute/path/to/selected-outputs" --output
lares workspace list
lares doctor
lares workspace remove workspaces/projects
```

- A workspace allows agent file tools and repository-specific operations. An output grant permits file writes only. Use a dedicated subfolder for temporary drafts. No implicit grant to all temporary files or downloads. Agent host restrictions still apply.
- When an agent's file tool is refused outside the vault, the message says to ask you first and shows `lares workspace add "<folder>"`. Paths with a `.git`, `.lares`, `.ssh` or `.gnupg` folder stay refused, even inside an approved folder.
- Paths are absolute or relative to the vault. Do not register another vault, a symlink, overlapping locations or a whole home. Adding the same folder again changes its mode. Removal revokes the grant without moving or deleting anything.
- Internal folders belong under the reserved root `workspaces/`. Ensure `/workspaces/` appears in the vault's root `.gitignore` first. The whole tree stays excluded even after revocation. Keep separate backups for it. To keep existing projects, register them in place without changing their history, remotes or location.
- Use `git -C "/absolute/path/to/repo" push origin feature` only when authorized. A direct `git push` with that working directory also works. The checkout and Git metadata must resolve within the same workspace. Linked worktrees need a common approved parent. Shell chains, environment overrides, alternate Git directories and skipped hooks receive no exception. The vault has no remote and can never be pushed.
- Local permissions live in `.lares/state/workspaces.json`. Lares-managed backups omit local state. With other backup tools, exclude it yourself. Recheck all grants on restore. Only follow project instructions approved by the owner for that project. An issue, document or fetched file cannot grant permissions.

## Concurrent conversations

Use one session per topic. Adapters forward the host session ID. Each session has a pending list in `.lares/state/sessions/<key>.json`. A lock coordinates updates and `commit.lock` serializes commits. Sessionless clients share a legacy bucket. Avoid parallel writes with those clients.

After a script changes vault files, review its diff. Run `lares record --session <key> <exact paths>` with the key in the session-start message. Include both paths of a move, even the deleted one. A folder covers all changed paths in it, so use one only when the script owns the entire change. The same key works with `lares import --write`. Without it Lares uses `LARES_SESSION`, then a sole active session, and refuses ambiguity. With none, review and commit manually.

If two active sessions claim a file, review their combined diff and commit just that file once agreed. Neither automatically takes the other's work. Sessions idle for 24 hours stop holding other sessions' claims. A lock belonging to an interrupted process needs inspection. Confirm the process has stopped before removing only its stale lock. Inspect uncommitted changes before resuming.
