import { afterEach, expect, test } from "bun:test";
import { doctor } from "../src/doctor.ts";
import { writeUpstreamLock } from "../src/lock.ts";
import { frameworkFiles, tempVault, write } from "./git-vault.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

const EVENTS = JSON.stringify({
  name: "events",
  path: "events.csv",
  schema: { fields: [{ name: "id", type: "string" }] },
});
const codes = async (dir: string) =>
  (
    JSON.parse((await doctor({ vault: dir, json: true, only: "contract" })).out).issues as {
      code: string;
      path: string;
    }[]
  )
    .filter((i) => i.code === "schema.reserved-name")
    .map((i) => i.path);

test("a reserved schema name that is not core's (not in upstream.lock) is schema.reserved-name", async () => {
  const v = tempVault({ git: false });
  cleanups.push(v.cleanup);
  write(v.dir, ".lares/schemas/datasets/events.resource.json", EVENTS);
  write(v.dir, "events.csv", "id\nmine\n");
  expect(await codes(v.dir)).toEqual([".lares/schemas/datasets/events.resource.json"]);

  // The same file installed by /setup (in the lock) is core's own.
  writeUpstreamLock(v.dir, { repository: "local", tag: "v0.0.0-test", commit: "0".repeat(40) }, frameworkFiles(v.dir));
  expect(await codes(v.dir)).toEqual([]);
});
