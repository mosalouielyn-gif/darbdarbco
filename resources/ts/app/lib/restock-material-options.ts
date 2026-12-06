type RestockMaterialOption = {
  id: string;
};

type RestockMaterialSelection = {
  key: string;
  material: string;
};

export function getRestockMaterialOptionsForRow<
  T extends RestockMaterialOption,
  R extends RestockMaterialSelection,
>(items: readonly T[], rows: readonly R[], rowKey: string): T[] {
  const currentSelection = rows.find((row) => row.key === rowKey)?.material;
  const selectedByOtherRows = new Set(
    rows.filter((row) => row.key !== rowKey && row.material).map((row) => row.material),
  );

  return items.filter((item) => item.id === currentSelection || !selectedByOtherRows.has(item.id));
}

export function hasAvailableRestockMaterials<T extends RestockMaterialOption>(items: readonly T[], rows: readonly RestockMaterialSelection[]): boolean {
  const selectedItems = new Set(rows.map((row) => row.material).filter(Boolean));

  return items.some((item) => !selectedItems.has(item.id));
}

export function canAddRestockRequestRow<T extends RestockMaterialOption>(items: readonly T[], rows: readonly RestockMaterialSelection[]): boolean {
  const selectedItems = new Set(rows.map((row) => row.material).filter(Boolean));
  const availableItemCount = items.filter((item) => !selectedItems.has(item.id)).length;
  const blankRowCount = rows.filter((row) => !row.material).length;

  return availableItemCount > blankRowCount;
}
