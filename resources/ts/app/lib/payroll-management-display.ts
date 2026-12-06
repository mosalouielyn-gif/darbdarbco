import type { PayrollProductionAvailabilitySlip } from "./api";
import { getPayrollWorkflowStatusDisplay } from "./payroll-personnel-status-display.ts";

export interface PayrollManagementSlipDisplay {
  label: string;
  tone: "draft" | "finance" | "manager" | "approved" | "returned" | "rejected" | "unknown";
  action: "edit" | "view";
  actionLabel: string;
}

export function getPayrollManagementSlipDisplay(slip: PayrollProductionAvailabilitySlip): PayrollManagementSlipDisplay {
  const workflowDisplay = getPayrollWorkflowStatusDisplay(slip.validation_status, slip.approval_status);
  const label = workflowDisplay.tone === "rejected"
    ? workflowDisplay.label
    : slip.approval_status === "Approved"
      ? "Approved"
      : slip.validation_status === "Draft"
        ? "Draft"
        : slip.validation_status === "Submitted for Validation"
          ? "For Validation"
          : slip.validation_status === "Returned for Correction"
            ? "Returned"
            : slip.validation_status === "Validated"
              ? "Validated"
              : workflowDisplay.label;
  const canContinueDraft = slip.validation_status === "Draft" && slip.approval_status !== "Approved";
  const canContinueCorrection = slip.validation_status === "Returned for Correction" && slip.approval_status !== "Approved";

  return {
    label,
    tone: workflowDisplay.tone,
    action: canContinueDraft || canContinueCorrection ? "edit" : "view",
    actionLabel: canContinueDraft ? "Continue Draft" : canContinueCorrection ? "Continue Correction" : "View Payroll",
  };
}
