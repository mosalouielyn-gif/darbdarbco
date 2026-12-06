import assert from "node:assert/strict";
import test from "node:test";
import { sortPayrollRows, type PayrollSortKey, type PayrollSortableRow } from "./payroll-sorting.ts";

interface TestPayrollRow extends PayrollSortableRow {
  id: string;
}

const row = (id: string, values: Partial<PayrollSortableRow> = {}): TestPayrollRow => ({
  id,
  name: values.name ?? id,
  sortDateValue: values.sortDateValue ?? null,
  period: values.period ?? "",
  net: values.net ?? 0,
});

function orderedIds(rows: TestPayrollRow[], sortBy: PayrollSortKey): string[] {
  return sortPayrollRows(rows, sortBy).map((payroll) => payroll.id);
}

test("sorts saved payroll dates newest and oldest first, with missing dates last", () => {
  const rows = [
    row("old", { sortDateValue: "2026-01-02 09:00:00" }),
    row("missing"),
    row("new", { sortDateValue: "2026-11-28 16:30:00" }),
    row("middle", { sortDateValue: "2026-06-15 12:00:00" }),
  ];

  assert.deepEqual(orderedIds(rows, "date-desc"), ["new", "middle", "old", "missing"]);
  assert.deepEqual(orderedIds(rows, "date-asc"), ["old", "middle", "new", "missing"]);
});

test("sorts beneficiary names alphabetically without reordering equal names", () => {
  const rows = [row("first-Mosa", { name: "Mosa, Louie" }), row("Zulu", { name: "Zulu" }), row("second-Mosa", { name: "Mosa, Louie" })];

  assert.deepEqual(orderedIds(rows, "name"), ["first-Mosa", "second-Mosa", "Zulu"]);
});

test("sorts positive and negative net pay numerically in both directions", () => {
  const rows = [row("negative", { net: -125 }), row("positive", { net: 25 }), row("zero", { net: 0 }), row("more-negative", { net: -400 })];

  assert.deepEqual(orderedIds(rows, "net-desc"), ["positive", "zero", "negative", "more-negative"]);
  assert.deepEqual(orderedIds(rows, "net-asc"), ["more-negative", "negative", "zero", "positive"]);
});

test("sorts actual payroll period ranges chronologically and keeps missing periods last", () => {
  const rows = [
    row("nov-first-half", { period: "November 1-15, 2026" }),
    row("invalid", { period: "Legacy period" }),
    row("december", { period: "December 1-15, 2026" }),
    row("nov-second-half", { period: "November 16-30, 2026" }),
    row("prior-year", { period: "December 16-31, 2025" }),
  ];

  assert.deepEqual(orderedIds(rows, "period-desc"), ["december", "nov-second-half", "nov-first-half", "prior-year", "invalid"]);
});

test("keeps equal date, period, and net values in their original order", () => {
  const rows = [
    row("first", { sortDateValue: "2026-11-28", period: "November 16-30, 2026", net: -10 }),
    row("second", { sortDateValue: "2026-11-28", period: "November 16-30, 2026", net: -10 }),
  ];

  assert.deepEqual(orderedIds(rows, "date-desc"), ["first", "second"]);
  assert.deepEqual(orderedIds(rows, "period-desc"), ["first", "second"]);
  assert.deepEqual(orderedIds(rows, "net-desc"), ["first", "second"]);
});
