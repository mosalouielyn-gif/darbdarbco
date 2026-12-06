export const FINANCE_REVIEW_SECTIONS = [
  { id: "beneficiary", label: "Payroll Overview" },
  { id: "production", label: "Production Records" },
  { id: "earnings", label: "Earnings" },
  { id: "credits", label: "Material Credits" },
  { id: "labor", label: "Labor Cost" },
  { id: "other-deductions", label: "Other Deductions" },
  { id: "summary", label: "Payroll Summary" },
] as const;

export type FinanceReviewSectionId = typeof FINANCE_REVIEW_SECTIONS[number]["id"];

export const FINANCE_ASSESSMENT_AREAS = [
  { key: "payroll_information", label: "Payroll Information", sectionId: "beneficiary" },
  { key: "production", label: "Production Record", sectionId: "production" },
  { key: "labor", label: "Labor Cost", sectionId: "labor" },
  { key: "other", label: "Other Deductions", sectionId: "other-deductions" },
] as const;

export type FinanceAssessmentKey = typeof FINANCE_ASSESSMENT_AREAS[number]["key"];
export type FinanceAssessmentDecision = "Matched" | "Not Matched" | "";
export type FinanceProductionSourceTarget = { source_table: "production_records" | "production_box_records"; source_record_id: number };
export type FinanceDiscrepancy = { key: FinanceAssessmentKey; reason: string; source_records?: FinanceProductionSourceTarget[] };
export type FinanceDiscrepancyDraft = { key: FinanceAssessmentKey | ""; reason: string; sourceRecords?: FinanceProductionSourceTarget[] };
export type FinanceAssessmentTransitionState = {
  decision: FinanceAssessmentDecision;
  discrepancies: FinanceDiscrepancyDraft[];
  showErrors: boolean;
};

export type MatchedFinanceAssessmentPayload = {
  overall_result: "Matched";
  remarks?: string;
};

export type ReturnedFinanceAssessmentPayload = {
  overall_result: "Not Matched";
  discrepancies: FinanceDiscrepancy[];
  remarks?: string;
};

export type FinanceAssessmentPayload = MatchedFinanceAssessmentPayload | ReturnedFinanceAssessmentPayload;

export function hasFinanceCorrectionDetails(discrepancies: readonly FinanceDiscrepancyDraft[]): boolean {
  return discrepancies.some((discrepancy) => (
    discrepancy.key !== ""
    || discrepancy.reason.trim() !== ""
    || (discrepancy.sourceRecords?.length ?? 0) > 0
  ));
}

export function requestFinanceAssessmentDecisionChange(
  state: FinanceAssessmentTransitionState,
  nextDecision: FinanceAssessmentDecision,
): { state: FinanceAssessmentTransitionState; requiresConfirmation: boolean } {
  if (nextDecision === "Matched" && hasFinanceCorrectionDetails(state.discrepancies)) {
    return { state, requiresConfirmation: true };
  }

  if (nextDecision === "Matched") {
    return {
      state: { decision: "Matched", discrepancies: [], showErrors: false },
      requiresConfirmation: false,
    };
  }

  return {
    state: {
      decision: nextDecision,
      discrepancies: state.discrepancies.length > 0 ? state.discrepancies : [{ key: "", reason: "" }],
      showErrors: nextDecision === "Not Matched",
    },
    requiresConfirmation: false,
  };
}

export function confirmFinanceMatchedDecisionChange(): FinanceAssessmentTransitionState {
  return { decision: "Matched", discrepancies: [], showErrors: false };
}

export function getFinanceAssessmentIssue(
  decision: FinanceAssessmentDecision,
  discrepancies: readonly FinanceDiscrepancyDraft[],
): string | null {
  if (!decision) {
    return "Select Matched or Not Matched before continuing.";
  }

  if (decision === "Matched") {
    if (discrepancies.length > 0) {
      return "Confirm clearing correction details before validating a matched payroll.";
    }

    return null;
  }

  if (discrepancies.length === 0) {
    return "Select at least one correction area.";
  }

  const selectedKeys = new Set<FinanceAssessmentKey>();
  for (const discrepancy of discrepancies) {
    const area = FINANCE_ASSESSMENT_AREAS.find(({ key }) => key === discrepancy.key);
    if (!area) {
      return "Choose a valid correction area for each item.";
    }
    if (selectedKeys.has(area.key)) {
      return "Each correction area can be selected only once.";
    }
    selectedKeys.add(area.key);

    if (!discrepancy.reason.trim()) {
      return `Enter correction remarks for ${area.label}.`;
    }

    const sourceRecords = discrepancy.sourceRecords ?? [];
    if (area.key === "production" && sourceRecords.length === 0) {
      return "Select at least one production record to correct.";
    }
    if (area.key !== "production" && sourceRecords.length > 0) {
      return "Production records can only be attached to the Production Record correction area.";
    }
    const sourceIdentities = sourceRecords.map(({ source_table, source_record_id }) => `${source_table}:${source_record_id}`);
    if (new Set(sourceIdentities).size !== sourceIdentities.length) {
      return "Select each production record only once.";
    }
  }

  return null;
}

export function buildFinanceAssessmentPayload(
  decision: FinanceAssessmentDecision,
  discrepancies: readonly FinanceDiscrepancyDraft[],
): FinanceAssessmentPayload | null {
  if (getFinanceAssessmentIssue(decision, discrepancies)) {
    return null;
  }

  if (decision === "Matched") {
    return { overall_result: "Matched" };
  }

  if (decision === "Not Matched") {
    return {
      overall_result: "Not Matched",
      discrepancies: discrepancies.map(({ key, reason, sourceRecords }) => ({
        key: key as FinanceAssessmentKey,
        reason: reason.trim(),
        ...(key === "production" ? { source_records: sourceRecords ?? [] } : {}),
      })),
    };
  }

  return null;
}
