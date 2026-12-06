import assert from "node:assert/strict";
import test from "node:test";
import { filterFinancePayrollRecords, getFinancePayrollStatusLabel } from "./finance-payroll-filters.ts";

const records = [
  { slipNo: "BP-2026-001", beneficiaryName: "Maria Teresa Santas", payrollPeriod: "November 16-30, 2026", status: "Submitted to Finance" },
  { slipNo: "BP-2026-002", beneficiaryName: "Roberto Villanueva", payrollPeriod: "November 16-30, 2026", status: "Validated by Finance" },
  { slipNo: "BP-2026-003", beneficiaryName: "Louie Lyn Mosa", payrollPeriod: "November 1-15, 2026", status: "Returned for Correction" },
  { slipNo: "BP-2026-004", beneficiaryName: "Maria Teresa Santas", payrollPeriod: "November 1-15, 2026", status: "Approved" },
];

const allFilters = { search: "", payrollPeriod: "all", status: "all" };

test("search matches beneficiary names and payroll slip numbers case-insensitively", () => {
  assert.deepEqual(
    filterFinancePayrollRecords(records, { ...allFilters, search: "maria teresa" }).map((record) => record.slipNo),
    ["BP-2026-001", "BP-2026-004"],
  );
  assert.deepEqual(
    filterFinancePayrollRecords(records, { ...allFilters, search: "bp-2026-003" }).map((record) => record.slipNo),
    ["BP-2026-003"],
  );
});

test("payroll period and status filters work independently and together", () => {
  assert.deepEqual(
    filterFinancePayrollRecords(records, { ...allFilters, payrollPeriod: "November 16-30, 2026" }).map((record) => record.slipNo),
    ["BP-2026-001", "BP-2026-002"],
  );
  assert.deepEqual(
    filterFinancePayrollRecords(records, { ...allFilters, status: "Returned for Correction" }).map((record) => record.slipNo),
    ["BP-2026-003"],
  );
  assert.deepEqual(
    filterFinancePayrollRecords(records, {
      search: "maria",
      payrollPeriod: "November 1-15, 2026",
      status: "Approved",
    }).map((record) => record.slipNo),
    ["BP-2026-004"],
  );
});

test("combined filters retain distinct pending, validated, returned, and historical statuses", () => {
  for (const record of records) {
    const matchingRecords = filterFinancePayrollRecords(records, {
      search: record.slipNo,
      payrollPeriod: record.payrollPeriod,
      status: record.status,
    });

    assert.deepEqual(matchingRecords, [record]);
  }
});

test("uses Pending as the display label without relabeling other saved statuses", () => {
  assert.equal(getFinancePayrollStatusLabel("Submitted to Finance"), "Pending");
  assert.equal(getFinancePayrollStatusLabel("Validated by Finance"), "Validated by Finance");
  assert.equal(getFinancePayrollStatusLabel("Returned for Correction"), "Returned for Correction");
  assert.equal(getFinancePayrollStatusLabel("Approved"), "Approved");
  assert.equal(getFinancePayrollStatusLabel("Draft"), "Draft");
});
