/** Rebuild the fictional rehearsal content. Framework files are managed by sync:demo. */
import { writeLedger } from "./rehearsal-ledger.ts";
import { writeLife } from "./rehearsal-life.ts";
import { RehearsalOutput } from "./rehearsal-output.ts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
  throw new Error("Usage: bun run generate:demo [--check]");
}

const output = new RehearsalOutput();
await writeLife(output);
await writeLedger(output);
await output.flush(args[0] === "--check");
