import assert from "node:assert/strict";
import test from "node:test";
import { getPayrollPersonnelSubmittedStatusDisplay, getPayrollWorkflowStatusDisplay } from "./payroll-personnel-status-display.ts";

test("maps saved payroll status combinations to one accurate workflow label", () => {
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Draft", "Pending Approval"), {
    label: "Draft",
    tone: "draft",
  });
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Submitted for Validation", "Pending Approval"), {
    label: "For Finance Validation",
    tone: "finance",
  });
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Validated", "Pending Manager Approval"), {
    label: "For Manager Approval",
    tone: "manager",
  });
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Validated", "Approved"), {
    label: "Approved",
    tone: "approved",
  });
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Returned for Correction", "Pending Approval"), {
    label: "Returned for Correction",
    tone: "returned",
  });
});

test("preserves the existing explicit rejected status", () => {
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Returned for Correction", "Rejected"), {
    label: "Rejected",
    tone: "rejected",
  });
});

test("shows both saved values for unknown or inconsistent status combinations", () => {
  assert.deepEqual(getPayrollWorkflowStatusDisplay("Draft", "Pending Manager Approval"), {
    label: "Draft · Pending Manager Approval",
    tone: "unknown",
  });
  assert.deepEqual(getPayrollWorkflowStatusDisplay("", "Unrecognized Approval State"), {
    label: "Unknown validation status · Unrecognized Approval State",
    tone: "unknown",
  });
});

test("uses concise status labels for the Submitted Payrolls tab", () => {
  assert.deepEqual(getPayrollPersonnelSubmittedStatusDisplay("Submitted for Validation", "Pending Approval"), {
    label: "For Validation",
    tone: "finance",
  });
  assert.deepEqual(getPayrollPersonnelSubmittedStatusDisplay("Validated", "Pending Manager Approval"), {
    label: "For Approval",
    tone: "manager",
  });
  assert.deepEqual(getPayrollPersonnelSubmittedStatusDisplay("Submitted for Validation", "Pending Approval", "Manager Review"), {
    label: "Returned for Finance Review",
    tone: "returned",
  });
});
