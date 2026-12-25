import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const source = readFileSync(join(process.cwd(), "../../scripts/sheet/Code.gs"), "utf8");

// The parts of Google's Sheet that Code.gs uses. Row 1 is the header.
class FakeSheet {
  rows: { cells: string[]; note: string }[] = [{ cells: ["Date applied"], note: "" }];
  getLastRow() {
    return this.rows.length;
  }
  insertRowBefore(row: number) {
    this.rows.splice(row - 1, 0, { cells: [], note: "" });
  }
  getRange(row: number, _column: number, count = 1, columns = 1) {
    const rows = this.rows.slice(row - 1, row - 1 + count);
    const range = {
      getValues: () => rows.map((r) => Array.from({ length: columns }, (_, i) => r.cells[i] ?? "")),
      getNotes: () => rows.map((r) => [r.note]),
      setNumberFormat: () => range,
      setValues: (values: string[][]) => values.forEach((cells, i) => (rows[i]!.cells = cells)),
      setNote: (note: string) => (rows[0]!.note = note),
    };
    return range;
  }
}

describe("Apps Script for the sheet", () => {
  let sheet: FakeSheet;
  beforeEach(() => {
    sheet = new FakeSheet();
  });

  function post(...applications: [id: string, company: string, role: string][]): { added: string[]; skipped: string[] } {
    const rows = applications.map(([id, company, role]) => ({ id, cells: ["2026-12-24", company, role, "Job", "Applied", "2026-12-24", "", ""] }));
    return runInNewContext(`${source}\nJSON.parse(doPost(event))`, {
      event: { postData: { contents: JSON.stringify({ rows }) } },
      LockService: { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
      SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }) },
      ContentService: { MimeType: {}, createTextOutput: (text: string) => ({ setMimeType: () => text }) },
    }) as { added: string[]; skipped: string[] };
  }

  it("adds roles that differ only in other scripts, accents or symbols", () => {
    const roles = ["エンジニア", "デザイナー", "Инженер", "C++ Developer", "C# Developer", "C Developer", "हिंदी", "हिंदि"];
    const ids = roles.map((_, i) => `${i}`);
    expect(post(...roles.map((role, i): [string, string, string] => [`${i}`, "Google", role]))).toEqual({ added: ids, skipped: [] });
  });

  it("adds applications whose company or role is unknown", () => {
    expect(post(["1", "Acme", ""], ["2", "Acme", ""], ["3", "", "Engineer"], ["4", "", "Engineer"]).added).toEqual(["1", "2", "3", "4"]);
  });

  it("still skips the same id, and the same company and role written differently", () => {
    post(["1", "Acme, Inc.", "Software Engineer"]);
    expect(post(["1", "Acme", "Other"], ["2", "ACME Inc", "Software-Engineer"])).toEqual({ added: [], skipped: ["1", "2"] });
  });
});
