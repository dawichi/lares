# Development Environment

How an agent (or a person) sets up and verifies this repository from scratch on macOS. The rules that limit what you may touch are in [`AGENTS.md`](AGENTS.md) ("Agent safety rules"); read them first. Linux works the same way except where noted. macOS is the supported platform; Linux and Windows are experimental (Windows: LARES-081, and a non-required CI job).

## 1. Your scratch folder: `LARES_DEV_DIR`

Pick one folder that belongs to your session (for example your agent's scratch or temp folder), outside the repository and outside your home's tool folders. Everything downloaded or built for development lives there:

| Path | What |
|---|---|
| `$LARES_DEV_DIR/cargo-home` | `CARGO_HOME`: crate downloads and the RustSec advisory database. **Never `~/.cargo`** |
| `$LARES_DEV_DIR/cargo-target` | `CARGO_TARGET_DIR`: Rust build output, including the built `lares-dashboard` |
| `$LARES_DEV_DIR/cargo-audit/` | the pinned `cargo-audit` release binary |
| `$LARES_DEV_DIR/restic/` | the pinned Restic binary for the end-to-end test |

```sh
export LARES_DEV_DIR=/path/to/your/scratch     # once per shell
```

Only delete things inside this folder. Anything left elsewhere is reported to the maintainer, not deleted ([`AGENTS.md`](AGENTS.md)).

## 2. Toolchains

- **Bun 1.4.4**, the version in `package.json` (`packageManager`) and the demo manifest. Always Bun: never npm, npx or yarn.
- **Rust 1.99.1**, pinned in `template/.lares/app/desktop/rust-toolchain.toml` (for rustup and CI) and as `rust-version` in `Cargo.toml` (a floor for toolchains that ignore that file). On the maintainer's Mac it is Homebrew's `rust` 1.99.1 (`/opt/homebrew/bin/cargo`), with no rustup, so nothing is installed under `~/.cargo` or `~/.rustup`. **Installing or upgrading a Rust toolchain, or any system package, needs the maintainer's approval first.** Check what is there:

  ```sh
  rustc --version   # rustc 1.99.1
  cargo --version   # cargo 1.99.1
  ```

- **Every Cargo command runs with the scratch folders**, so downloads and builds never land in `~/.cargo` or the repository:

  ```sh
  export CARGO_HOME="$LARES_DEV_DIR/cargo-home" CARGO_TARGET_DIR="$LARES_DEV_DIR/cargo-target"
  ```

- **Pinned binaries** (download them into `$LARES_DEV_DIR` and verify the SHA-256 before use; the versions are pinned in `.github/workflows/ci.yml`):
  - `cargo-audit` 0.23.0 from the official RustSec release (`cargo-audit-<platform>-v0.23.0.tgz`), unpacked into `$LARES_DEV_DIR/cargo-audit/`. RustSec publishes no checksum file; CI pins the Linux binary's SHA-256.
  - Restic 0.20.0 from the official release, checked against the release's `SHA256SUMS`, unpacked to `$LARES_DEV_DIR/restic/restic`. Never point it at an existing repository or password.

## 3. Install

```sh
bun install --frozen-lockfile                                   # repository workspace
(cd template/.lares/app && bun install --frozen-lockfile)      # the vault app, as /setup installs it
```

Both lockfiles are committed. `@lares/*` resolves only to the workspace, and Bun never installs at run time (`bunfig.toml`, [`architecture/dependencies.md`](architecture/dependencies.md), "Dependency confusion"). Don't run Bun scripts from folders outside the workspace.

## 4. The full local suite: `.git/full-suite.sh`

Every commit needs the full suite to pass ([`AGENTS.md`](AGENTS.md), rule 3). The script lives in `.git/` (never tracked). If it is missing, recreate it with exactly this content and `chmod +x .git/full-suite.sh`:

```sh
#!/bin/sh
# The full local suite (docs/development.md). Local only: .git/ is never tracked.
# LARES_DEV_DIR: your own scratch folder for Cargo downloads and build output, cargo-audit and Restic.
# Never ~/.cargo, never the repository.
set -eo pipefail
: "${LARES_DEV_DIR:?set LARES_DEV_DIR to your scratch folder (docs/development.md)}"
cd "$(git rev-parse --show-toplevel)"
bun install --frozen-lockfile >/dev/null
bun run check
bun run typecheck >/dev/null && echo "typecheck ok"
bun run test 2>&1 | tail -4
bun audit --audit-level=high | tail -1
.git/privacy-scan.sh
# Rust (desktop): the same checks as CI's desktop-rules job.
export CARGO_HOME="$LARES_DEV_DIR/cargo-home" CARGO_TARGET_DIR="$LARES_DEV_DIR/cargo-target"
(cd template/.lares/app/desktop && cargo fmt --all --check && cargo clippy --locked -q -p lares-vault-access --all-targets -- -D warnings && cargo test --locked -q -p lares-vault-access 2>&1 | grep "test result" | tail -2)
# Crate advisories, as in CI (the pinned cargo-audit binary; the advisory database lives in CARGO_HOME).
audit=$(ls "$LARES_DEV_DIR"/cargo-audit/cargo-audit-*-v0.23.0/cargo-audit | head -1)
(cd template/.lares/app/desktop && ignores=$(bun ../../../../scripts/audit-ignores.ts) && "$audit" audit -q --file Cargo.lock --deny warnings $ignores)
echo "rust ok"
```

Run it with `set -o pipefail` in your own shell too, so a failure isn't hidden by a pipe:

```sh
set -o pipefail && LARES_DEV_DIR=… bash .git/full-suite.sh
```

What it covers: the frozen install; `bun run check` (Biome with `--error-on-warnings`, Markdown links, demo-vault sync, the crate release-age rule, the audit-ignore review dates, the `@lares` scope guard); `bun run typecheck`; `bun run test` (never a bare `bun test`: it skips `.lares/`); `bun audit`; the privacy scan; `cargo fmt`, `clippy -D warnings` and `cargo test` for the dashboard's path and Git rules; and `cargo audit`, the same as CI.

**Before pushing**, check that `main` is green: `gh run list --branch main --limit 1`. If it is red, your next push is the fix ([`AGENTS.md`](AGENTS.md)).

## 5. The privacy scan: `.git/privacy-scan.sh`

A local-only script that searches every tracked and untracked-but-not-ignored file for a list of personal terms and fails on any hit. The list itself is private: **it never goes into the repository, a commit message, a document or an issue.** If the script is missing, stop and ask the maintainer for it; don't write your own list. Its shape:

```sh
#!/bin/sh
# Scans tracked + untracked-not-ignored files for personal terms. Local only.
cd "$(git rev-parse --show-toplevel)" || exit 1
hits=$(git ls-files -co --exclude-standard -z | xargs -0 grep -nIiE '<the maintainer'"'"'s term list>' 2>/dev/null)
if [ -n "$hits" ]; then echo "PRIVACY SCAN FAILED:"; echo "$hits"; exit 1; fi
echo "privacy scan clean"
```

Because the private, untracked design file is excluded through `.git/info/exclude`, the scan doesn't see it; everything else must pass.

## 6. Dashboard builds and self-tests

```sh
export CARGO_HOME="$LARES_DEV_DIR/cargo-home" CARGO_TARGET_DIR="$LARES_DEV_DIR/cargo-target"
(cd template/.lares/app/desktop/ui && bunx vite build)                # the UI bundle, embedded at compile time
(cd template/.lares/app/desktop && cargo build --release --locked)    # → $CARGO_TARGET_DIR/release/lares-dashboard
export LARES_DASHBOARD_BIN="$CARGO_TARGET_DIR/release/lares-dashboard"
bun run selftest:desktop   # the app's --self-test on a throwaway Git copy of the demo vault, then on a fresh vault
bun run selftest:web       # lares serve on the same kind of copy, in the app's no-IPC browser window
```

Both print one line per check and exit 0 only when all pass; both use a temporary HOME (the dashboard's settings file goes there) and delete their temporary vault.

Screenshots of every page in light and dark mode, for a design review (a headless Chrome or Chromium you already have; nothing is installed):

```sh
LARES_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  bun scripts/dashboard-screenshots.ts "$LARES_DEV_DIR/screenshots"
``` Build the UI before `cargo build`: the bundle in `ui/dist` is compiled into the binary. To look at the dashboard yourself: `"$LARES_DASHBOARD_BIN" --vault demo-vault --allow .` (the demo vault has no Git history of its own, so Changes is empty there).

## 7. End-to-end setup and backup test

```sh
LARES_E2E_RESTIC="$LARES_DEV_DIR/restic/restic" bun run e2e:setup
bun run e2e:upgrade          # from the latest release tag to the working tree; needs the tags (git fetch --tags)
```

It clones the repository into a temporary folder, tags the clone locally with annotated tags (test tags only ever in such throwaway clones), runs `/setup` with a temporary HOME and the clone's commit as the reviewed `--commit`, and runs a full backup and restore against a throwaway Restic repository. Network: `bun install --frozen-lockfile` only. It never touches the real home, keychain, scheduler or any real repository. `e2e:setup` prints each command's duration as it finishes, and the slowest ones at the end, also when it fails.

## 8. After a session

Check that nothing was left behind: `ls "$TMPDIR" | grep -i lares` should print nothing. Report anything left outside `$LARES_DEV_DIR` to the maintainer; don't delete it.

## 9. Rehearse the demo and setup

Run these commands from the Lares checkout with Bash or Zsh. Use a fresh scratch directory for each run. The two exercises are independent.

### Desktop dashboard on a Git copy

Build the app as in [section 6](#6-dashboard-builds-and-self-tests). Then run:

```sh
export LARES_DEV_DIR=/tmp/codex-lares-dev
mkdir -p "$LARES_DEV_DIR"
demo_run=$(mktemp -d "$LARES_DEV_DIR/demo-review.XXXXXX")
mkdir -p "$demo_run/home"
git archive HEAD demo-vault | tar -xf - -C "$demo_run"
export LARES_DASHBOARD_BIN="$LARES_DEV_DIR/cargo-target/release/lares-dashboard"
(
  set -e
  export HOME="$demo_run/home" CFFIXED_USER_HOME="$demo_run/home"
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  git -C "$demo_run/demo-vault" init -q -b main
  git -C "$demo_run/demo-vault" add -A
  git -C "$demo_run/demo-vault" -c user.name="Robin Vale" \
    -c user.email=robin@example.invalid commit -qm "Set up the fictional rehearsal vault"
  "$LARES_DASHBOARD_BIN" --vault "$demo_run/demo-vault" --allow .
)
```

The copy has its own Changes history. The data is anchored to 2026-12-08, so the agenda's overdue and upcoming sections change with the current date. Select November 2026 in Budget when comparing the last full sample month.

### Run the setup interview with a fresh agent home

This prepares a local rehearsal release (an annotated tag, like a real one; releases are unsigned, ADR 0021) and a fresh home for Codex. The tag belongs to this scratch clone. Start in the repository root:

```sh
export LARES_DEV_DIR=/tmp/codex-lares-dev
mkdir -p "$LARES_DEV_DIR"
setup_repo=$(pwd -P)
setup_run=$(mktemp -d "$LARES_DEV_DIR/setup-review.XXXXXX")
(
  set -e
  export HOME="$setup_run/home" CFFIXED_USER_HOME="$setup_run/home" USERPROFILE="$setup_run/home"
  export CODEX_HOME="$HOME/.codex" CLAUDE_CONFIG_DIR="$HOME/.claude"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache" XDG_DATA_HOME="$HOME/.local/share"
  export TMPDIR="$setup_run/tmp" BUN_INSTALL_CACHE_DIR="$HOME/.bun/install/cache"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$HOME/.gitconfig"
  export PATH="$HOME/.local/bin:$PATH"
  unset SSH_AUTH_SOCK
  mkdir -p "$HOME/.local/bin" "$TMPDIR" "$CODEX_HOME" "$CLAUDE_CONFIG_DIR"
  printf '%s\n' 'cli_auth_credentials_store = "file"' > "$CODEX_HOME/config.toml"
  git config --global user.name "Robin Vale"
  git config --global user.email robin@example.invalid
  git clone -q --no-hardlinks --no-tags "$setup_repo" "$setup_run/release"
  git -C "$setup_run/release" remote remove origin
  printf '%s\n' '# Fictional rehearsal release' 'Verify the new vault with lares doctor.' \
    > "$setup_run/release/migrations/v0.0.1.md"
  git -C "$setup_run/release" add migrations/v0.0.1.md
  git -C "$setup_run/release" commit -qm "Describe the local rehearsal release"
  git -C "$setup_run/release" tag -a -m "Fictional setup rehearsal" v0.0.1
  git -C "$setup_run/release" rev-parse v0.0.1^{commit} > "$setup_run/release-commit"
  (cd "$setup_run/release/template/.lares/app" && bun install --frozen-lockfile) || exit 1
  cd "$setup_run" || exit 1
  codex "Read $setup_run/release/setup/SETUP.md and run the /setup interview with me for a fictional rehearsal. Use the local tag v0.0.1 in $setup_run/release as the release checkout (a local rehearsal: no HTTPS upstream). Do the pre-install review of step 4 and tell me what you found. Use only a new vault under $HOME. Stop before any live backup or scheduler setup. Give me the exact setup command to run for the terminal confirmation."
)
```

Use a fresh sign-in if Codex prompts. Answer the interview with **personal**, **brain**, **en**, **Europe/Lisbon**, **Codex**, **defer the backup choice for this disposable exercise**, and, when the agent offers modules, **media-log and finance-ledger**. Run the command the agent gives you in a terminal with the isolated environment. The exact equivalent after those choices is:

```sh
(
  set -e
  export HOME="$setup_run/home" CFFIXED_USER_HOME="$setup_run/home" USERPROFILE="$setup_run/home"
  export CODEX_HOME="$HOME/.codex" CLAUDE_CONFIG_DIR="$HOME/.claude"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache" XDG_DATA_HOME="$HOME/.local/share"
  export TMPDIR="$setup_run/tmp" BUN_INSTALL_CACHE_DIR="$HOME/.bun/install/cache"
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$HOME/.gitconfig"
  export PATH="$HOME/.local/bin:$PATH"
  unset SSH_AUTH_SOCK
  cd "$setup_run/release" || exit 1
  bun template/.lares/app/cli/src/main.ts setup \
    --source "$setup_run/release" --tag v0.0.1 --commit "$(cat "$setup_run/release-commit")" \
    --vault "$HOME/brain" --name brain --use personal --language en --timezone Europe/Lisbon --agents codex --modules media-log,finance-ledger
  "$HOME/brain/.lares/bin/lares" doctor --only contract
)
```

The scripted `LARES_E2E_RESTIC="$LARES_DEV_DIR/restic/restic" bun run e2e:setup` exercises backup and restore with an isolated fake credential store and a throwaway Restic repository. The agent exercise stops at setup.
