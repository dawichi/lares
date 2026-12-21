import { describe, expect, test } from "bun:test";
import {
  documentFileName,
  isLocalDocumentPath,
  localDocumentKind,
  openLocalDocument,
  resolveLocalDocument,
} from "../src/lib/local-documents.ts";

const documents: ReadonlySet<string> = new Set([
  "areas/car/pages/costs.pdf",
  "areas/car/files/insurance.PDF",
  "areas/car/files/photo.webp",
  "areas/car/files/receipt one.png",
  "areas/car/notes.txt",
  "files/scan.jpeg",
  "files/scan.jpg",
  "files/budget.docx",
  "areas/car/.hidden/secret.pdf",
  "areas/car/private/passport.pdf",
  "areas/car/Restricted/contract.pdf",
  "areas/car/local-only/id.png",
  "derived/report.pdf",
]);

describe("which files are documents", () => {
  test("PDF and PNG, JPG, JPEG and WebP only, in any letter case", () => {
    expect(localDocumentKind("a/b.txt")).toBeNull();
    expect(localDocumentKind("a/b.pdf")).toBe("pdf");
    expect(localDocumentKind("a/B.PDF")).toBe("pdf");
    for (const ext of ["png", "jpg", "jpeg", "webp"]) expect(localDocumentKind(`a/b.${ext}`)).toBe("image");
    for (const other of ["a/b.docx", "a/b.md", "a/b.csv", "a/b.svg", "a/b.html", "a/b", "a/.pdf", "a/b.pdf.exe"])
      expect(localDocumentKind(other)).toBeNull();
  });

  test("hidden, private, restricted, local-only, top-level sources and framework folders are never offered", () => {
    for (const path of [
      "areas/car/.hidden/a.pdf",
      ".lares/a.pdf",
      ".git/a.png",
      "areas/car/private/a.pdf",
      "Private/a.pdf",
      "areas/car/Restricted/a.pdf",
      "areas/car/local-only/a.png",
      "sources/a.pdf",
      "derived/a.pdf",
      "mirrors/a.pdf",
      "workspaces/a.pdf",
      "a/node_modules/b.pdf",
      "a/Viewer.APP/Resources/icon.png",
      "a/b.pkg/info.pdf",
      "a/report:extra.pdf",
      "a/name\u202eexe.pdf",
      "areas/.dotfile.pdf",
      "a//b.pdf",
      "a/../b.pdf",
      "",
      "a\\b.pdf",
    ])
      expect(isLocalDocumentPath(path)).toBe(false);
    expect(isLocalDocumentPath("areas/car/files/a.pdf")).toBe(true);
    expect(isLocalDocumentPath("private-notes/a.pdf")).toBe(true);
  });

  test("the chip shows the file name as it is on disk", () => {
    expect(documentFileName("areas/car/files/insurance.PDF")).toBe("insurance.PDF");
    expect(documentFileName("scan.png")).toBe("scan.png");
  });
});

describe("resolving a link to a document", () => {
  test("relative to the page's own file, not to status.md", () => {
    // A composed page lives in pages/: the same link means a different file from the status note's folder.
    expect(resolveLocalDocument("areas/car/pages/costs.md", "costs.pdf", documents)).toBe("areas/car/pages/costs.pdf");
    expect(resolveLocalDocument("areas/car/status.md", "costs.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/pages/costs.md", "../files/insurance.PDF", documents)).toBe(
      "areas/car/files/insurance.PDF",
    );
    expect(resolveLocalDocument("areas/car/status.md", "files/insurance.PDF", documents)).toBe(
      "areas/car/files/insurance.PDF",
    );
    expect(resolveLocalDocument("areas/car/pages/costs.md", "./../notes.txt", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "../../files/scan.jpg", documents)).toBe("files/scan.jpg");
  });

  test("a fragment or query is dropped and an escape is decoded", () => {
    expect(resolveLocalDocument("areas/car/status.md", "files/insurance.PDF#page=2", documents)).toBe(
      "areas/car/files/insurance.PDF",
    );
    expect(resolveLocalDocument("areas/car/status.md", "files/photo.webp?x=1", documents)).toBe(
      "areas/car/files/photo.webp",
    );
    expect(resolveLocalDocument("areas/car/status.md", "files/receipt%20one.png", documents)).toBe(
      "areas/car/files/receipt one.png",
    );
    expect(resolveLocalDocument("areas/car/status.md", "files/%E0%A4%A.pdf", documents)).toBeNull();
  });

  test("a missing or unsupported file stays plain text", () => {
    expect(resolveLocalDocument("areas/car/status.md", "files/missing.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "../../files/budget.docx", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "files", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "#top", documents)).toBeNull();
  });

  test("sources require a listed, opted-in subfolder", () => {
    const path = "sources/documents/bank.pdf";
    expect(resolveLocalDocument("areas/car/status.md", `../../${path}`, new Set([path]))).toBe(path);
    expect(resolveLocalDocument("areas/car/status.md", `../../${path}`, documents)).toBeNull();
  });

  test("protected files stay plain text even when the listing holds them", () => {
    expect(resolveLocalDocument("areas/car/status.md", ".hidden/secret.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "private/passport.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "Restricted/contract.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "local-only/id.png", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "../../sources/documents/bank.pdf", documents)).toBeNull();
    expect(resolveLocalDocument("areas/car/status.md", "../../derived/report.pdf", documents)).toBeNull();
  });

  test("absolute paths, drive letters, other schemes and escapes stay plain text", () => {
    for (const target of [
      "/files/scan.jpg",
      "/etc/passwd.txt",
      "%2Ffiles%2Fscan.jpg",
      "C:\\Users\\a\\scan.jpg",
      "C:/files/scan.jpg",
      "\\\\server\\share\\scan.jpg",
      "..\\..\\files\\scan.jpg",
      "files\\scan.jpg",
      "file:///files/scan.jpg",
      "https://example.com/scan.jpg",
      "../../../scan.jpg",
      "../../../../etc/hosts.txt",
      "%2E%2E/%2E%2E/%2E%2E/scan.jpg",
      "files/scan.jpg\u0000.png",
    ])
      expect(resolveLocalDocument("areas/car/status.md", target, new Set([...documents, "scan.jpg"]))).toBeNull();
  });

  test("with no listing (web mode) nothing is a document", () => {
    expect(resolveLocalDocument("areas/car/status.md", "files/insurance.PDF", new Set())).toBeNull();
  });
});

describe("opening a document", () => {
  test("true is opened, false is a checked self-test request, a refusal is one generic failure", async () => {
    const calls: unknown[] = [];
    const answer = (value: unknown) => (command: string, args: Record<string, unknown>) => {
      calls.push([command, args]);
      return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
    };
    expect(await openLocalDocument("a/b.pdf", answer(true))).toBe("opened");
    expect(await openLocalDocument("a/b.pdf", answer(false))).toBe("checked");
    expect(await openLocalDocument("a/b.pdf", answer(new Error("/Users/x/a/b.pdf: not allowed")))).toBe("failed");
    expect(await openLocalDocument("a/b.pdf", answer(undefined))).toBe("failed");
    expect(calls[0]).toEqual(["open_local_document", { path: "a/b.pdf" }]);
  });
});
