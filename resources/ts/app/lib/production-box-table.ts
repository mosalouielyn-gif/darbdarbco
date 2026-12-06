export function getProductionBoxSpecialProductQuantity(record: {
  special_product?: unknown;
  special_total?: unknown;
  special?: unknown;
}): number {
  return Number(record.special_product ?? record.special_total ?? record.special ?? 0);
}
