import { expect, test } from "bun:test";

// Isolate the frozen page realm from the test runner. The worker normally compiles in a separate realm.
test("hardened Vega renders grouped marks without making Array.prototype writable", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `
    import { compile } from "vega-lite";
    import { parse, View } from "vega";
    import { expressionInterpreter } from "vega-interpreter";
    import { DATA_NAME, vegaWithRows } from "./src/vega-spec.ts";
    const color = {field:"team",type:"nominal"};
    const x = {field:"day",type:"temporal"};
    const y = {field:"n",type:"quantitative",aggregate:"sum"};
    const rows = ["a","b"].flatMap(team => [1,2].map(n => ({team,n,day:"2026-0"+n+"-01"})));
    const specs = [
      {mark:"bar",encoding:{x,y}},
      {mark:{type:"line",point:true,interpolate:"step-after"},encoding:{x,y,color}},
      {mark:"line",encoding:{x,y,detail:color}},
      {mark:"bar",encoding:{x:{...x,timeUnit:"yearmonth"},y:{...y,stack:"zero"},color}},
      {mark:"bar",encoding:{x,y,color}},
      {mark:"area",encoding:{x,y,color}},
      {facet:color,spec:{mark:"bar",encoding:{x,y}}},
      {encoding:{x,y,color},layer:[{mark:"line"},{mark:"point"}]},
    ].map(s => compile({...s,data:{name:DATA_NAME}}).spec);
    await import("./public/harden.js");
    let blocked = false;
    try { Array.prototype.values = null; throw Error("writable values"); } catch (e) { if (!(e instanceof TypeError)) throw e; }
    try { Array.prototype.forEach = null; } catch (e) { blocked = e instanceof TypeError; }
    if (!Object.isFrozen(Array.prototype) || !blocked)
      throw Error("prototype writable");
    for (const spec of specs) {
      const runtime = parse(vegaWithRows(JSON.parse(JSON.stringify(spec)), rows),undefined,{ast:true});
      const view = new View(runtime,{expr:expressionInterpreter,renderer:"none"});
      try {
        await view.runAsync();
        if (!(await view.toSVG()).includes("role-mark")) throw Error("no marks");
      } finally { view.finalize(); }
    }
  `,
    ],
    { cwd: `${import.meta.dir}/..` },
  );
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});
