export interface FinancePayrollFilterValues {
  search: string;
  payrollPeriod: string;
  status: string;
}

export interface FinancePayrollFilterRecord {
  beneficiaryName: string;
  slipNo: string;
  payrollPeriod: string;
  status: string;
}

export function getFinancePayrollStatusLabel(status: string): string {
  return status === "Submitted to Finance" ? "Pending" : status;
}

export function filterFinancePayrollRecords<T extends FinancePayrollFilterRecord>(
  records: readonly T[],
  filters: FinancePayrollFilterValues,
): T[] {
  const query = filters.search.trim().toLowerCase();

  return records.filter((record) => {
    const matchesSearch = !query
      || record.beneficiaryName.toLowerCase().includes(query)
      || record.slipNo.toLowerCase().includes(query);

    return matchesSearch
      && (filters.payrollPeriod === "all" || record.payrollPeriod === filters.payrollPeriod)
      && (filters.status === "all" || record.status === filters.status);
  });
}
