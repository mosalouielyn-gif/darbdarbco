import assert from "node:assert/strict";
import test from "node:test";
import { preservePayrollReadDetails } from "../../resources/ts/app/lib/finance-payroll-read-details.ts";

test("keeps loaded production and credit details when a saved payroll response omits enrichment", () => {
  const current = {
    slipNo: "BP-2026-001",
    status: "Submitted to Finance",
    gross: 38875,
    productionRecordId: "production_box_records #1",
    categoryQuantities: {
      class_a_big_hands: 7,
      class_a_small_hands: 8,
      class_a_cps: 6,
      class_b_big_hands: 8,
      class_b_small_hands: 9,
      class_b_cps: 7,
    },
    materialCredits: [{ id: 1, material: "Agricultural Insecticide", remainingBalance: 550 }],
    productionSource: { classA: 21, classB: 24, special: 25 },
    productionSourceDetails: [{ sourceTable: "production_box_records", id: 1, matched: true }],
    productionReconciliationStatus: "matched",
    productionReconciliationMessage: "Production sources match the payroll beneficiary, period, and quantities.",
    financialReconciliation: { status: "matched", calculatedGrossAmount: 38875 },
  };
  const mutationResponseMapping = {
    ...current,
    status: "Pending Manager Approval",
    productionRecordId: "N/A",
    categoryQuantities: {},
    materialCredits: [],
    productionSource: { classA: 0, classB: 0, special: 0 },
    productionSourceDetails: [],
    productionReconciliationStatus: "mismatch",
    productionReconciliationMessage: "Independent production source details are unavailable.",
    financialReconciliation: { status: "mismatch", calculatedGrossAmount: 0 },
  };

  const updated = preservePayrollReadDetails(mutationResponseMapping, current);

  assert.equal(updated.status, "Pending Manager Approval");
  assert.equal(updated.gross, 38875);
  assert.equal(updated.productionRecordId, "production_box_records #1");
  assert.deepEqual(updated.categoryQuantities, current.categoryQuantities);
  assert.deepEqual(updated.materialCredits, current.materialCredits);
  assert.deepEqual(updated.productionSource, current.productionSource);
  assert.deepEqual(updated.productionSourceDetails, current.productionSourceDetails);
  assert.equal(updated.productionReconciliationStatus, "matched");
  assert.deepEqual(updated.financialReconciliation, current.financialReconciliation);
});
