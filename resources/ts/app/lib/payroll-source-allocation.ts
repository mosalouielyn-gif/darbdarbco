export type PayrollSourceReference = {
  sourceTable: string;
  id: number;
};

export type PayrollSourceOwner = {
  id: number;
  productionSources?: PayrollSourceReference[];
};

export function isPayrollSourceAvailableForSlip(
  source: PayrollSourceReference,
  payrollSlips: PayrollSourceOwner[],
  currentPayrollSlipId?: number,
): boolean {
  const hasSource = (slip: PayrollSourceOwner) => (slip.productionSources ?? []).some(
    (allocatedSource) => allocatedSource.sourceTable === source.sourceTable && allocatedSource.id === source.id,
  );

  if (payrollSlips.some((slip) => slip.id !== currentPayrollSlipId && hasSource(slip))) {
    return false;
  }

  if (currentPayrollSlipId !== undefined) {
    return payrollSlips.some((slip) => slip.id === currentPayrollSlipId && hasSource(slip));
  }

  return !payrollSlips.some(hasSource);
}
