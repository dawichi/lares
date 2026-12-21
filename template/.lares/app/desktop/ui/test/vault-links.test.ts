import { describe, expect, test } from "bun:test";
import {
  humanize,
  joinVaultPath,
  type LinkTargets,
  leadingTitle,
  resolveLink,
  withoutLeadingTitle,
} from "../src/lib/vault-links.ts";

const targets: LinkTargets = {
  notes: new Set([
    "areas/car/status.md",
    "areas/career/status.md",
    "areas/career/interviews/rook.md",
    "knowledge/career/role-scorecard.md",
  ]),
  tables: new Map([["areas/car/data/costs.csv", { kind: "dataset" as const, name: "car.costs" }]]),
};

describe("links between vault pages", () => {
  test("relative paths resolve inside the vault", () => {
    expect(joinVaultPath("areas/finance-ledger/status.md", "../car/status.md")).toBe("areas/car/status.md");
    expect(joinVaultPath("areas/journal/status.md", "../../knowledge/a.md")).toBe("knowledge/a.md");
    expect(joinVaultPath("areas/a/status.md", "./b.md")).toBe("areas/a/b.md");
    expect(joinVaultPath("a.md", "../../etc/passwd")).toBeNull();
  });

  test("an area's status opens the area; a note opens the note; a table opens Raw data", () => {
    expect(resolveLink("areas/finance-ledger/status.md", "../car/status.md", targets)).toBe("#/areas/car");
    expect(resolveLink("areas/career/status.md", "interviews/rook.md", targets)).toBe(
      "#/notes/areas/career/interviews/rook.md",
    );
    expect(resolveLink("areas/career/status.md", "../../knowledge/career/role-scorecard.md#top", targets)).toBe(
      "#/notes/knowledge/career/role-scorecard.md",
    );
    expect(resolveLink("areas/car/status.md", "data/costs.csv", targets)).toBe("#/data/dataset/car.costs");
  });

  test("anything the dashboard can't show stays plain text", () => {
    expect(resolveLink("areas/documents/status.md", "../../sources/documents/a.pdf", targets)).toBeNull();
    expect(resolveLink("areas/journal/status.md", "entries", targets)).toBeNull();
    expect(resolveLink("areas/car/status.md", "https://example.com/", targets)).toBeNull();
    expect(resolveLink("areas/car/status.md", "missing.md", targets)).toBeNull();
    expect(resolveLink("areas/car/status.md", "%E0%A4%A", targets)).toBeNull();
  });

  test("a composed page resolves its links from the page file, not from status.md", () => {
    const composed: LinkTargets = {
      notes: new Set(["areas/car/status.md", "areas/car/pages/costs.md", "areas/car/pages/detail.md"]),
      tables: new Map([["areas/car/data/costs.csv", { kind: "dataset" as const, name: "car.costs" }]]),
    };
    const page = "areas/car/pages/costs.md";
    expect(resolveLink(page, "detail.md", composed)).toBe("#/notes/areas/car/pages/detail.md");
    expect(resolveLink("areas/car/status.md", "detail.md", composed)).toBeNull();
    expect(resolveLink(page, "../status.md", composed)).toBe("#/areas/car");
    expect(resolveLink(page, "../data/costs.csv", composed)).toBe("#/data/dataset/car.costs");
    expect(resolveLink(page, "data/costs.csv", composed)).toBeNull();
  });

  test("titles", () => {
    expect(humanize("finance-ledger")).toBe("Finance ledger");
    expect(leadingTitle("\n# Car\n\nText")).toBe("Car");
    expect(leadingTitle("Text\n# Car")).toBeNull();
    expect(withoutLeadingTitle("\n# Car\n\nText").trim()).toBe("Text");
  });
});
