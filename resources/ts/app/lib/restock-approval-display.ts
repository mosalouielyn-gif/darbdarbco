export function getRestockApprovalStockComparisonLabel(
  stockAtRequest: number | null,
  currentStock: number | null,
): string | null {
  if (stockAtRequest === currentStock) {
    return null;
  }

  const formatStock = (value: number | null) => value == null ? "N/A" : value.toLocaleString("en-US");

  return `Stock when requested: ${formatStock(stockAtRequest)} → Current stock: ${formatStock(currentStock)}`;
}
