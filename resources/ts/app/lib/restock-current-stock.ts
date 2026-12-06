type RestockCurrentStockRow = {
  id?: unknown;
  item_id?: unknown;
  inventory_item_id?: unknown;
  inventory_current_quantity?: unknown;
};

function getPositiveInteger(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) {
    return null;
  }

  const numericValue = Number(value);
  return Number.isSafeInteger(numericValue) && numericValue > 0 ? numericValue : null;
}

export function getRestockLinkedCurrentStock(
  restockRows: readonly RestockCurrentStockRow[],
  restockRequestId: number | undefined,
  inventoryItemId: number | undefined,
): number | null {
  const requestId = getPositiveInteger(restockRequestId);
  const linkedItemId = getPositiveInteger(inventoryItemId);
  if (requestId === null || linkedItemId === null) {
    return null;
  }

  const request = restockRows.find((row) => getPositiveInteger(row.id) === requestId);
  if (!request || getPositiveInteger(request.item_id ?? request.inventory_item_id) !== linkedItemId) {
    return null;
  }

  const rawCurrentStock = request.inventory_current_quantity;
  if (typeof rawCurrentStock !== "number" && typeof rawCurrentStock !== "string") {
    return null;
  }
  if (typeof rawCurrentStock === "string" && rawCurrentStock.trim() === "") {
    return null;
  }

  const currentStock = Number(rawCurrentStock);
  return Number.isFinite(currentStock) && currentStock >= 0 ? currentStock : null;
}
