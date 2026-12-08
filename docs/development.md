# Development Environment

How an agent (or a person) sets up and verifies this repository from scratch on macOS. The rules that limit what you may touch are in [`AGENTS.md`](AGENTS.md) ("Agent safety rules"); read them first. Linux works the same way except where noted. Windows is not verified yet (LARES-080).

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
bun run selftest:desktop   # the app's --self-test on a throwaway Git copy of the demo vault
bun run selftest:web       # lares serve on the same kind of copy, in the app's no-IPC browser window
```

Both print one line per check and exit 0 only when all pass; both use a temporary HOME and delete their temporary vault. Build the UI before `cargo build`: the bundle in `ui/dist` is compiled into the binary. To look at the dashboard yourself: `"$LARES_DASHBOARD_BIN" --vault demo-vault --allow .` (the demo vault has no Git history of its own, so Changes is empty there).

## 7. End-to-end setup and backup test

```sh
LARES_E2E_RESTIC="$LARES_DEV_DIR/restic/restic" bun run e2e:setup
```

It clones the repository into a temporary folder, tags the clone locally (test tags only ever in such throwaway clones), runs `/setup` with a temporary HOME, and runs a full backup and restore against a throwaway Restic repository. Network: `bun install --frozen-lockfile` only. It never touches the real home, keychain, scheduler or any real repository.

## 8. After a session

Check that nothing was left behind: `ls "$TMPDIR" | grep -i lares` should print nothing. Report anything left outside `$LARES_DEV_DIR` to the maintainer; don't delete it.
