export interface SalesCartLine<TItem extends { id: string }> {
  item: TItem;
  quantity: number;
}

export function addSalesCartItemOnce<TItem extends { id: string }>(
  cart: SalesCartLine<TItem>[],
  item: TItem,
): SalesCartLine<TItem>[] {
  if (cart.some((line) => line.item.id === item.id)) {
    return cart;
  }

  return [...cart, { item, quantity: 1 }];
}

export function isValidSalesCartQuantity(quantity: number, availableStock: number): boolean {
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= availableStock;
}

export function setSalesCartItemQuantity<TItem extends { id: string }>(
  cart: SalesCartLine<TItem>[],
  itemId: string,
  quantity: number,
  availableStock: number,
): SalesCartLine<TItem>[] {
  if (!isValidSalesCartQuantity(quantity, availableStock)) {
    return cart;
  }

  return cart.map((line) => line.item.id === itemId ? { ...line, quantity } : line);
}

export function adjustSalesCartItemQuantity<TItem extends { id: string }>(
  cart: SalesCartLine<TItem>[],
  itemId: string,
  change: -1 | 1,
  availableStock: number,
): SalesCartLine<TItem>[] {
  const line = cart.find((entry) => entry.item.id === itemId);
  if (!line) {
    return cart;
  }

  return setSalesCartItemQuantity(cart, itemId, line.quantity + change, availableStock);
}
