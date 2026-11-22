export interface PayrollReadDetails {
  productionRecordId: string;
  categoryQuantities: Record<string, number>;
  materialCredits: unknown[];
  productionSource: unknown;
  productionSourceDetails: unknown[];
  productionReconciliationStatus: string;
  productionReconciliationMessage: string;
  financialReconciliation: unknown;
}

export function preservePayrollReadDetails<T extends PayrollReadDetails>(updated: T, current: PayrollReadDetails): T {
  return {
    ...updated,
    productionRecordId: current.productionRecordId,
    categoryQuantities: current.categoryQuantities,
    materialCredits: current.materialCredits,
    productionSource: current.productionSource,
    productionSourceDetails: current.productionSourceDetails,
    productionReconciliationStatus: current.productionReconciliationStatus,
    productionReconciliationMessage: current.productionReconciliationMessage,
    financialReconciliation: current.financialReconciliation,
  };
}
