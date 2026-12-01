import { dayDiff, isValidIsoDate } from "../src/dates";
import { parseMoneyToCents } from "../src/money";

describe("parseMoneyToCents", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.50", 1250],
    ["$1,234.56", 123_456],
    ["0.07", 7],
    ["19.99", 1999], // would be 1998.9999... with float maths
    ["  5.00 ", 500]
  ])("%s -> %d", (input, cents) => expect(parseMoneyToCents(input)).toBe(cents));

  it.each(["", "abc", "-5", "1.234", "1.2.3", "12,3456,.5", "1,23", "1,2345.00", ",100", "1e3"])("rejects %j", (input) =>
    expect(parseMoneyToCents(input)).toBeNull()
  );
});

describe("dates", () => {
  it("validates real calendar dates only", () => {
    expect(isValidIsoDate("2026-02-28")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-1-1")).toBe(false);
    expect(isValidIsoDate("not a date")).toBe(false);
  });

  it("computes whole-day differences across month ends", () => {
    expect(dayDiff("2026-01-31", "2026-02-02")).toBe(2);
    expect(dayDiff("2026-02-02", "2026-01-31")).toBe(2);
    expect(dayDiff("2026-03-01", "2026-03-01")).toBe(0);
  });
});
