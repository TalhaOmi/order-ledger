import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBankCsv, parseCsv } from "../src/csv";
import { ValidationError } from "../src/errors";
import { SEED_BANK } from "../src/seed";

describe("parseCsv", () => {
  it("handles quotes, embedded commas, escaped quotes, CRLF and BOM", () => {
    const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n');
    expect(rows).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
  });

  it("skips blank lines and rejects an unterminated quote", () => {
    expect(parseCsv("a\n\n\nb\n")).toEqual([["a"], ["b"]]);
    expect(() => parseCsv('a,"oops')).toThrow(ValidationError);
  });
});

describe("parseBankCsv", () => {
  it("reads columns by flexible header names", () => {
    const lines = parseBankCsv("Posted,Transaction ID,Credit\n2026-03-01,T1,\"1,200.50\"\n2026-03-02,,3");
    expect(lines).toEqual([
      { amountCents: 120_050, date: "2026-03-01", ref: "T1" },
      { amountCents: 300, date: "2026-03-02" }
    ]);
  });

  it("requires amount and date columns", () => {
    expect(() => parseBankCsv("ref,order\nA,B")).toThrow(/missing required column\(s\): amount, date/);
    expect(() => parseBankCsv("")).toThrow(/empty/);
  });

  it("reports every bad row with its row number", () => {
    try {
      parseBankCsv("date,amount\n2026-01-01,10\n2026-02-30,5\n2026-01-03,-4\n2026-01-04,1.234");
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      const d = (e as ValidationError).details;
      expect(d).toHaveLength(3);
      expect(d[0]).toMatch(/^Row 3: date/);
      expect(d[1]).toMatch(/^Row 4: amount/);
      expect(d[2]).toMatch(/^Row 5: amount/);
    }
  });

  it("the shipped sample file parses to exactly the demo bank data", () => {
    const text = readFileSync(join(__dirname, "..", "samples", "bank-statement.csv"), "utf8");
    expect(parseBankCsv(text)).toEqual(SEED_BANK);
  });
});
