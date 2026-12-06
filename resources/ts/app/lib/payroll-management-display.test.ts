import assert from "node:assert/strict";
import test from "node:test";
import { getPayrollManagementSlipDisplay } from "./payroll-management-display.ts";

function slip(validationStatus: string, approvalStatus = "Pending Approval") {
  return {
    id: 1,
    slip_no: "BP-2026-001",
    validation_status: validationStatus,
    approval_status: approvalStatus,
  };
}

test("labels saved payroll statuses and preserves their supported action", () => {
  assert.deepEqual(getPayrollManagementSlipDisplay(slip("Draft")), {
    label: "Draft",
    tone: "draft",
    action: "edit",
    actionLabel: "Continue Draft",
  });
  assert.deepEqual(getPayrollManagementSlipDisplay(slip("Submitted for Validation")), {
    label: "For Validation",
    tone: "finance",
    action: "view",
    actionLabel: "View Payroll",
  });
  assert.deepEqual(getPayrollManagementSlipDisplay(slip("Returned for Correction")), {
    label: "Returned",
    tone: "returned",
    action: "edit",
    actionLabel: "Continue Correction",
  });
  assert.deepEqual(getPayrollManagementSlipDisplay(slip("Validated", "Pending Manager Approval")), {
    label: "Validated",
    tone: "manager",
    action: "view",
    actionLabel: "View Payroll",
  });
  assert.deepEqual(getPayrollManagementSlipDisplay(slip("Validated", "Approved")), {
    label: "Approved",
    tone: "approved",
    action: "view",
    actionLabel: "View Payroll",
  });
});

test("never offers an edit action for an approved Draft slip", () => {
  assert.equal(getPayrollManagementSlipDisplay(slip("Draft", "Approved")).action, "view");
});
