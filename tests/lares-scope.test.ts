import { expect, test } from "bun:test";
import {
  bunfigProblems,
  checkRepository,
  installCommandProblems,
  lockProblems,
  manifestProblems,
} from "../scripts/check-lares-scope.ts";

/** The dependency-confusion guard (scripts/check-lares-scope.ts): it passes on this repository and fails closed. */
test("the repository passes the guard", () => {
  expect(checkRepository()).toEqual([]);
});

test("a bunfig without the closed scope or with auto-install fails", () => {
  const good = '[install]\nauto = "disable"\n[install.scopes]\n"@lares" = "http://127.0.0.1:1/"\n';
  expect(bunfigProblems("b", good)).toEqual([]);
  expect(
    bunfigProblems("b", '[install]\nauto = "disable"\n[install.scopes]\n"@lares" = { url = "http://127.0.0.1:1/" }\n'),
  ).toEqual([]);
  expect(bunfigProblems("b", "[install]\nexact = true\n")).toHaveLength(2);
  expect(bunfigProblems("b", good.replace("http://127.0.0.1:1/", "https://registry.npmjs.org/"))).toHaveLength(1);
  expect(bunfigProblems("b", good.replace('"disable"', '"fallback"'))).toEqual(['b: [install] auto must be "disable"']);
});

test("an @lares dependency from a registry fails", () => {
  expect(manifestProblems("p", { dependencies: { "@lares/core": "workspace:*", react: "19.3.1" } })).toEqual([]);
  expect(manifestProblems("p", { devDependencies: { "@lares/core": "1.0.0" } })).toEqual([
    'p: devDependencies.@lares/core is "1.0.0", must be "workspace:*"',
  ]);
});

test("a non-workspace @lares entry in bun.lock fails", () => {
  const ok = '"@lares/core": "workspace:*",\n    "@lares/core": ["@lares/core@workspace:template/.lares/app/core"],';
  expect(lockProblems("l", ok)).toEqual([]);
  expect(lockProblems("l", '    "@lares/core": ["@lares/core@1.0.0", "", {}, "sha512-x"],')).toHaveLength(1);
  expect(lockProblems("l", '        "@lares/core": "^1.0.0",')).toHaveLength(1);
});

test("an unfrozen bun install fails", () => {
  expect(installCommandProblems("f", "        run: bun install --frozen-lockfile")).toEqual([]);
  expect(installCommandProblems("f", "        run: bun install")).toHaveLength(1);
  expect(installCommandProblems("f", '  await run(["bun", "install"], {})')).toHaveLength(1);
});
