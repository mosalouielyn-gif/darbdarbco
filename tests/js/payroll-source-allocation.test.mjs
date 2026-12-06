import assert from "node:assert/strict";
import test from "node:test";
import { isPayrollSourceAvailableForSlip } from "../../resources/ts/app/lib/payroll-source-allocation.ts";

test("new payrolls can select only unallocated production sources", () => {
  const source = { sourceTable: "production_box_records", id: 15 };
  const payrollSlips = [{ id: 1, productionSources: [source] }];

  assert.equal(isPayrollSourceAvailableForSlip(source, payrollSlips), false);
  assert.equal(isPayrollSourceAvailableForSlip({ ...source, id: 16 }, payrollSlips), true);
});

test("editing retains only the current slip's sources and rejects cross-slip duplicates", () => {
  const source = { sourceTable: "production_box_records", id: 15 };
  const payrollSlips = [
    { id: 1, productionSources: [source] },
    { id: 2, productionSources: [{ sourceTable: "production_box_records", id: 16 }] },
  ];

  assert.equal(isPayrollSourceAvailableForSlip(source, payrollSlips, 1), true);
  assert.equal(isPayrollSourceAvailableForSlip({ ...source, id: 16 }, payrollSlips, 1), false);
});

test("numeric source IDs remain distinct across source tables", () => {
  const legacySource = { sourceTable: "production_records", id: 15 };
  const currentSource = { sourceTable: "production_box_records", id: 15 };
  const payrollSlips = [{ id: 1, productionSources: [legacySource] }];

  assert.equal(isPayrollSourceAvailableForSlip(currentSource, payrollSlips), true);
  assert.equal(isPayrollSourceAvailableForSlip(legacySource, payrollSlips), false);
});
