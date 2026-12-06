export type PayrollWorkflowStatusTone = "draft" | "finance" | "manager" | "approved" | "returned" | "rejected" | "unknown";

export interface PayrollWorkflowStatusDisplay {
  label: string;
  tone: PayrollWorkflowStatusTone;
}

const KNOWN_PAYROLL_WORKFLOW_STATUSES: Record<string, PayrollWorkflowStatusDisplay> = {
  "Draft|Pending Approval": { label: "Draft", tone: "draft" },
  "Submitted for Validation|Pending Approval": { label: "For Finance Validation", tone: "finance" },
  "Validated|Pending Manager Approval": { label: "For Manager Approval", tone: "manager" },
  "Validated|Approved": { label: "Approved", tone: "approved" },
  "Returned for Correction|Pending Approval": { label: "Returned for Correction", tone: "returned" },
};

export function getPayrollWorkflowStatusDisplay(
  validationStatus: string,
  approvalStatus: string,
): PayrollWorkflowStatusDisplay {
  if (approvalStatus === "Rejected") {
    return { label: "Rejected", tone: "rejected" };
  }

  const knownStatus = KNOWN_PAYROLL_WORKFLOW_STATUSES[`${validationStatus}|${approvalStatus}`];
  if (knownStatus) {
    return knownStatus;
  }

  const validationLabel = validationStatus.trim() || "Unknown validation status";
  const approvalLabel = approvalStatus.trim() || "Unknown approval status";

  return { label: `${validationLabel} · ${approvalLabel}`, tone: "unknown" };
}

export function getPayrollPersonnelSubmittedStatusDisplay(
  validationStatus: string,
  approvalStatus: string,
  returnCategory = "",
): PayrollWorkflowStatusDisplay {
  if (validationStatus === "Submitted for Validation" && returnCategory.trim().toLowerCase() === "manager review") {
    return { label: "Returned for Finance Review", tone: "returned" };
  }

  if (validationStatus === "Submitted for Validation") {
    return { label: "For Validation", tone: "finance" };
  }

  if (validationStatus === "Validated" && approvalStatus === "Pending Manager Approval") {
    return { label: "For Approval", tone: "manager" };
  }

  return getPayrollWorkflowStatusDisplay(validationStatus, approvalStatus);
}
