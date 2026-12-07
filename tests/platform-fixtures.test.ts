import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  changedSources,
  classifyFde,
  classifySyncedLocation,
  type FdeProbe,
  type SyncProbe,
} from "../template/.lares/app/core/src/index.ts";
import { FIXTURES } from "./helpers.ts";

interface Cases<I, E> {
  description: string;
  cases: { name: string; input: I; expect: E }[];
}

const load = async <I, E>(name: string) => (await Bun.file(join(FIXTURES, "platform", name)).json()) as Cases<I, E>;

describe("fixtures/platform/synced-folders.json", async () => {
  const { cases } = await load<SyncProbe, { code: string; provider: string } | null>("synced-folders.json");
  for (const c of cases) {
    test(c.name, () => {
      const finding = classifySyncedLocation(c.input);
      expect(finding === null ? null : { code: finding.code, provider: finding.provider }).toEqual(c.expect as never);
    });
  }
});

describe("fixtures/platform/fde.json", async () => {
  const { cases } = await load<FdeProbe, string>("fde.json");
  for (const c of cases) test(c.name, () => expect(classifyFde(c.input)).toBe(c.expect as never));
});

describe("fixtures/platform/source-history.json", async () => {
  const { cases } = await load<string, string[]>("source-history.json");
  for (const c of cases) test(c.name, () => expect(changedSources(c.input)).toEqual(c.expect));
});
