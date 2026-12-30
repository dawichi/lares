import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DashboardUi } from "@lares/core";
import { appFiles, putImage, readImage } from "./evolution-files.ts";

type Artifact = "web" | "desktop";

function stampPath(artifact: Artifact): string {
  return artifact === "web"
    ? ".lares/app/desktop/ui/dist/.lares-build"
    : ".lares/app/desktop/target/release/.lares-build";
}

function fingerprint(vault: string): string {
  const hash = createHash("sha256");
  for (const path of appFiles(vault).sort()) {
    const image = readImage(vault, path, true);
    if (image === null) throw new Error(`Missing application file: ${path}`);
    hash.update(JSON.stringify([path, image.symlink ?? null, image.executable, image.bytes.toString("base64")]));
  }
  const lock = readImage(vault, ".lares/upstream.lock");
  if (lock !== null) hash.update(lock.bytes);
  return hash.digest("hex");
}

export function markBuild(vault: string, artifact: Artifact, valid: boolean): void {
  putImage(vault, stampPath(artifact), {
    bytes: Buffer.from(valid ? fingerprint(vault) : "incomplete"),
    executable: false,
  });
}

/**
 * Call before rebuilding an output. An explicit mode marks it incomplete until the build succeeds. A legacy vault
 * never gets a stamp, but one left by an earlier explicit mode is removed: it no longer describes the output.
 */
export function startBuild(vault: string, artifact: Artifact, ui: DashboardUi | undefined): void {
  if (ui !== undefined) markBuild(vault, artifact, false);
  else if (existsSync(join(vault, stampPath(artifact)))) putImage(vault, stampPath(artifact), null);
}

export function currentBuild(vault: string, artifact: Artifact): boolean {
  try {
    return readImage(vault, stampPath(artifact))?.bytes.toString("utf8") === fingerprint(vault);
  } catch {
    return false;
  }
}

export const INSTALL_GUIDANCE =
  "If dashboard dependencies are missing after changing dashboard.ui, review the change, then run `bun install --frozen-lockfile` in `.lares/app` and retry with --build.";
