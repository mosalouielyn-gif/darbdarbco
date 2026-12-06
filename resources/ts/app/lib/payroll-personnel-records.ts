import type { PayrollPersonnelTab } from "./payroll-personnel-navigation";

export type PayrollPersonnelRecordStatus = {
  validationStatus: string;
  approvalStatus: string;
  returnCategory?: string;
};

type PayrollAvailabilityRecord<TSlip extends { validation_status: string }> = {
  existing_slips: TSlip[];
};

export function filterPayrollPersonnelRecords<T extends PayrollPersonnelRecordStatus>(
  records: readonly T[],
  tab: PayrollPersonnelTab,
): T[] {
  return records.filter((record) => getPayrollPersonnelRecordTab(record) === tab);
}

export function filterPayrollPersonnelTableRecords<T extends { slipNo: string; beneficiary: string; period: string }>(
  records: readonly T[],
  search: string,
  periodFilter: string,
  includePeriodInSearch: boolean,
): T[] {
  const query = search.trim().toLowerCase();

  return records.filter((record) => {
    const matchesSearch = !query || [
      record.slipNo,
      record.beneficiary,
      ...(includePeriodInSearch ? [record.period] : []),
    ].some((value) => value.toLowerCase().includes(query));

    return matchesSearch && (periodFilter === "all-period" || record.period === periodFilter);
  });
}

export function paginatePayrollPersonnelRecords<T>(records: readonly T[], page: number, pageSize: number): T[] {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const safePage = Math.max(1, Math.floor(page));
  const startIndex = (safePage - 1) * safePageSize;

  return records.slice(startIndex, startIndex + safePageSize);
}

export function getPayrollPersonnelRecordTab(record: PayrollPersonnelRecordStatus): PayrollPersonnelTab | null {
  if (record.approvalStatus === "Approved") {
    return "history";
  }

  if (record.validationStatus === "Returned for Correction") {
    return "returned";
  }

  if (record.validationStatus === "Submitted for Validation") {
    return "submitted";
  }

  if (record.validationStatus === "Validated" && record.approvalStatus === "Pending Manager Approval") {
    return "submitted";
  }

  if (record.validationStatus === "Draft" && record.approvalStatus !== "Approved") {
    return "prepare";
  }

  return null;
}

export function filterPayrollPreparationAvailabilityRows<
  TSlip extends { validation_status: string; approval_status?: string },
  TRow extends PayrollAvailabilityRecord<TSlip> & { available_record_count: number; requires_review: boolean },
>(
  rows: readonly TRow[],
): TRow[] {
  return rows.flatMap((row) => {
    const draftSlips = row.existing_slips.filter((slip) => (
      slip.validation_status === "Draft" && slip.approval_status !== "Approved"
    ));
    if (row.existing_slips.length > 0 && draftSlips.length === 0 && row.available_record_count === 0) {
      return [];
    }

    return [{ ...row, existing_slips: draftSlips }];
  });
}
