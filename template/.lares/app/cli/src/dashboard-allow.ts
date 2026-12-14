/** Bundled into Lares.app. The only input is the manifest path supplied by the native process. */
import { readFileSync } from "node:fs";
import { parseDashboardConfig, parseYamlMapping } from "@lares/core";

const file = Bun.argv[2];
if (!file) process.exit(2);
const manifest = parseYamlMapping(readFileSync(file, "utf8"));
if (!manifest.ok) process.exit(2);
const config = parseDashboardConfig(manifest.value);
if (!config.ok) process.exit(2);
process.stdout.write(JSON.stringify(config.allow));
