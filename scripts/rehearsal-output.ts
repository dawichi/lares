import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatCsvRecord } from "../template/.lares/app/core/src/csv.ts";

const DEMO = fileURLToPath(new URL("../demo-vault/", import.meta.url));
type Cell = string | number;

export const csv = (rows: readonly (readonly Cell[])[]) =>
  `${rows.map((row) => formatCsvRecord(row.map(String))).join("\n")}\n`;

export class RehearsalOutput {
  readonly files = new Map<string, string>();

  put(path: string, text: string) {
    if (this.files.has(path)) throw new Error(`Duplicate output: ${path}`);
    this.files.set(path, text);
  }

  dataset(area: string, slug: string, columns: readonly (readonly [string, string])[], rows: readonly Cell[][]) {
    const name = `${area}-${slug}`;
    const path = `areas/${area}/data/${slug}.csv`;
    const fields = columns.map(([field, type]) => ({ name: field, type, constraints: { required: true } }));
    this.put(path, csv([columns.map(([field]) => field), ...rows]));
    this.put(
      `.lares/schemas/datasets/${name}.resource.json`,
      `${JSON.stringify({ name, path, schema: { fields, primaryKey: "id" } }, null, 2)}\n`,
    );
  }

  status(area: string, updated: string, summary: string, text: string, tabs?: readonly string[]) {
    this.put(
      `areas/${area}/status.md`,
      `---\ntype: status\narea: ${area}\nupdated: ${updated}\nsummary: ${summary}\n${tabs === undefined ? "" : `tabs: [${tabs.join(", ")}]\n`}---\n\n${text}`,
    );
  }

  registry(name: string, header: readonly string[], rows: readonly string[][]) {
    this.put(
      `${name}.md`,
      `---\ntype: registry\nschema: ${name}\n---\n\n# ${title(name)}\n\n` +
        [header, header.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |\n`).join(""),
    );
  }

  async flush(check: boolean) {
    const drift: string[] = [];
    for (const [path, content] of this.files) {
      const file = Bun.file(join(DEMO, path));
      if (check) {
        if (!(await file.exists()) || (await file.text()) !== content) drift.push(path);
      } else {
        mkdirSync(dirname(join(DEMO, path)), { recursive: true });
        await Bun.write(file, content);
      }
    }
    if (drift.length) throw new Error(`Demo rehearsal out of sync:\n${drift.join("\n")}`);
    console.log(`Demo rehearsal ${check ? "matches" : "generated"} (${this.files.size} files).`);
  }
}

export const title = (slug: string) => slug.slice(0, 1).toUpperCase() + slug.slice(1).replaceAll("-", " ");

/** One-page synthetic document using the standard PDF Helvetica font and ASCII text. */
export function placeholderPdf(heading: string, lines: string[]): string {
  const text = (value: string) => {
    if (!/^[\x20-\x7e]*$/.test(value)) throw new Error("PDF fixture text must be printable ASCII");
    return `(${value.replace(/[\\()]/g, "\\$&")}) Tj`;
  };
  const page = [
    "BT /F1 19 Tf 30 180 Td",
    text(heading),
    "/F1 10 Tf 0 -29 Td",
    text("LARES REHEARSAL / FICTIONAL DOCUMENT"),
    ...lines.flatMap((line) => ["0 -22 Td", text(line)]),
    "ET\n",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 218] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${page.length} >>\nstream\n${page}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset.toString().padStart(10, "0");
  });
  const start = pdf.length;
  return (
    pdf +
    `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  );
}
