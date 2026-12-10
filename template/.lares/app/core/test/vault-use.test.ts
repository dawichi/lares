import { describe, expect, test } from "bun:test";
import { fillTemplate } from "../src/module-install.ts";
import { isVaultUse, LANGUAGE_TAG, languageName, useProfile, useTemplateVars, VAULT_USES } from "../src/vault-use.ts";

describe("vault uses", () => {
  test("every use has a purpose, suggested areas and an example", () => {
    for (const use of VAULT_USES) {
      const profile = useProfile(use);
      expect(profile.use).toBe(use);
      expect(profile.purpose).toMatch(/^one person's /);
      expect(profile.suggestedAreas.length).toBeGreaterThanOrEqual(3);
      for (const area of profile.suggestedAreas) expect(area.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(profile.exampleFact).toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  test("the suggestions follow the use", () => {
    const names = (use: (typeof VAULT_USES)[number]) => useProfile(use).suggestedAreas.map((a) => a.name);
    expect(names("personal")).toContain("health");
    expect(names("personal")).not.toContain("tickets");
    expect(names("work")).toContain("tickets");
    expect(names("work")).not.toContain("health");
    expect(names("freelance")).toContain("clients");
    expect(names("mix")).toEqual(expect.arrayContaining(["finances", "projects"]));
    expect(useProfile("work").suggestedModules).toEqual([]);
  });

  test("isVaultUse", () => {
    expect(isVaultUse("work")).toBe(true);
    expect(isVaultUse("team")).toBe(false);
    expect(isVaultUse(undefined)).toBe(false);
  });

  test("languages", () => {
    for (const tag of ["en", "es", "pt-BR", "zh-Hant"]) expect(LANGUAGE_TAG.test(tag)).toBe(true);
    for (const tag of ["", "EN", "english", "e", "es_ES"]) expect(LANGUAGE_TAG.test(tag)).toBe(false);
    expect(languageName("es")).toBe("Spanish (es)");
    expect(languageName("qq")).toContain("qq");
  });

  test("the vault template is filled for the use", () => {
    const text = fillTemplate(
      "This is a Lares vault: {{vault-purpose}}. Write in {{language}}.\n{{suggested-areas}}\n{{example-fact}}",
      useTemplateVars("work", "en"),
    );
    expect(text).toContain("one person's work notes");
    expect(text).toContain("English (en)");
    expect(text).toContain("- `areas/tickets/`:");
    expect(text).not.toContain("{{");
  });
});
