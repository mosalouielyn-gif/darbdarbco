import type { PayrollProductionAvailabilityRow } from "./api";
import { filterPayrollPreparationAvailabilityRows } from "./payroll-personnel-records.ts";

export type PayrollAvailabilitySummaryState = "loading" | "error" | "ready";

export function getAwaitingPreparationBeneficiaryCount(
  rows: readonly PayrollProductionAvailabilityRow[] | null,
  state: PayrollAvailabilitySummaryState,
): number | null {
  if (state !== "ready" || rows === null) {
    return null;
  }

  const eligibleBeneficiaryIds = new Set(
    filterPayrollPreparationAvailabilityRows(rows)
      .filter((row) => row.available_record_count > 0 && !row.requires_review && row.existing_slips.length === 0)
      .map((row) => row.beneficiary_id),
  );

  return eligibleBeneficiaryIds.size;
}
