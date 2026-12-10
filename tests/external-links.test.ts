/** The shared external-link cases (fixtures/conformance/external-links.json), TS side. Rust runs the same file. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { externalLink, isAllowedExternalUrl } from "../template/.lares/app/core/src/index.ts";
import { REPO } from "./helpers.ts";

interface Case {
  readonly name: string;
  readonly url: string;
  readonly repeat?: number;
  readonly ok: boolean;
  readonly service?: string;
  readonly label?: string;
}

const suite = JSON.parse(readFileSync(join(REPO, "fixtures/conformance/external-links.json"), "utf8")) as {
  cases: Case[];
};

test("the suite covers allowed and refused links", () => {
  expect(suite.cases.filter((c) => c.ok).length).toBeGreaterThan(15);
  expect(suite.cases.filter((c) => !c.ok).length).toBeGreaterThan(20);
});

for (const c of suite.cases) {
  test(c.name, () => {
    const url = c.repeat === undefined ? c.url : c.url.replace("LONG", "a".repeat(c.repeat));
    expect(isAllowedExternalUrl(url)).toBe(c.ok);
    const chip = externalLink(url);
    if (!c.ok) expect(chip).toBeNull();
    else expect(chip).toEqual({ url, service: c.service as never, label: c.label as string });
  });
}
