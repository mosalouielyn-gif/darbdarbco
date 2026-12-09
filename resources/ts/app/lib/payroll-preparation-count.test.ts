import assert from "node:assert/strict";
import test from "node:test";
import type { PayrollProductionAvailabilityRow } from "./api";
import { getAwaitingPreparationBeneficiaryCount } from "./payroll-preparation-count.ts";

function availabilityRow(
  beneficiaryId: number,
  availableRecordCount: number,
  overrides: Partial<PayrollProductionAvailabilityRow> = {},
): PayrollProductionAvailabilityRow {
  return {
    beneficiary_id: beneficiaryId,
    beneficiary_name: `Beneficiary ${beneficiaryId}`,
    beneficiary_code: `BEN-${beneficiaryId}`,
    available_record_count: availableRecordCount,
    latest_production_date: "2026-12-02",
    requires_review: false,
    existing_slips: [],
    ...overrides,
  };
}

test("counts eligible beneficiaries once regardless of their production record count", () => {
  const rows = [
    availabilityRow(1, 2),
    availabilityRow(2, 3),
    availabilityRow(2, 3),
  ];

  assert.equal(getAwaitingPreparationBeneficiaryCount(rows, "ready"), 2);
});

test("matches preparation eligibility and includes approved beneficiaries with new sources", () => {
  const rows = [
    availabilityRow(1, 2),
    availabilityRow(2, 1, {
      existing_slips: [{ id: 12, slip_no: "BP-DRAFT", validation_status: "Draft", approval_status: "Pending Approval" }],
    }),
    availabilityRow(3, 3, {
      existing_slips: [{ id: 13, slip_no: "BP-SUBMITTED", validation_status: "Submitted for Validation", approval_status: "Pending Approval" }],
    }),
    availabilityRow(4, 1, {
      existing_slips: [{ id: 14, slip_no: "BP-VALIDATED", validation_status: "Validated", approval_status: "Pending Manager Approval" }],
    }),
    availabilityRow(5, 1, {
      existing_slips: [{ id: 15, slip_no: "BP-APPROVED", validation_status: "Validated", approval_status: "Approved" }],
    }),
    availabilityRow(6, 1, { requires_review: true }),
    availabilityRow(7, 0),
  ];

  assert.equal(getAwaitingPreparationBeneficiaryCount(rows, "ready"), 4);
});

test("keeps selected-period count unavailable while data loads or fails", () => {
  const rows = [availabilityRow(1, 2)];

  assert.equal(getAwaitingPreparationBeneficiaryCount(rows, "loading"), null);
  assert.equal(getAwaitingPreparationBeneficiaryCount(rows, "error"), null);
  assert.equal(getAwaitingPreparationBeneficiaryCount(null, "ready"), null);
  assert.equal(getAwaitingPreparationBeneficiaryCount([], "ready"), 0);
});

test("updates the count from each selected-period availability response", () => {
  const firstPeriodRows = [availabilityRow(1, 2)];
  const nextPeriodRows = [availabilityRow(1, 3), availabilityRow(2, 1)];

  assert.equal(getAwaitingPreparationBeneficiaryCount(firstPeriodRows, "ready"), 1);
  assert.equal(getAwaitingPreparationBeneficiaryCount(nextPeriodRows, "ready"), 2);
});
