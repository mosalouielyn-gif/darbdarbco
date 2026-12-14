export interface SalesCartLine<TItem extends { id: string }> {
  item: TItem;
  quantity: number;
  inventoryUnavailable?: boolean;
  priceChangedFrom?: number;
}

export type SalesCustomerType = "registered" | "walk-in";
export type SalesPaymentMethod = "Cash" | "Beneficiary Credit";
export type SalesTransactionFilter = "all" | SalesPaymentMethod;

export interface SalesCartDraft<TItem extends { id: string }> {
  cart: SalesCartLine<TItem>[];
  customerType: SalesCustomerType;
  customer: string;
  manualCustomer: string;
  paymentMethod: SalesPaymentMethod;
  search: string;
  categoryFilter: string;
  transactionFilter: SalesTransactionFilter;
}

export interface SalesCartDraftStorage {
  readonly length: number;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
}

const SALES_CART_DRAFT_KEY_PREFIX = "darbco.inventoryBookkeeper.salesDraft.v1:";

export function createEmptySalesCartDraft<TItem extends { id: string }>(): SalesCartDraft<TItem> {
  return {
    cart: [],
    customerType: "registered",
    customer: "",
    manualCustomer: "",
    paymentMethod: "Cash",
    search: "",
    categoryFilter: "all",
    transactionFilter: "all",
  };
}

export function getSalesCartDraftStorageKey(userId: string): string {
  return `${SALES_CART_DRAFT_KEY_PREFIX}${encodeURIComponent(userId)}`;
}

export function readSalesCartDraft<TItem extends { id: string }>(
  storage: SalesCartDraftStorage,
  userId: string,
): SalesCartDraft<TItem> {
  const emptyDraft = createEmptySalesCartDraft<TItem>();

  try {
    const serializedDraft = storage.getItem(getSalesCartDraftStorageKey(userId));
    if (!serializedDraft) {
      return emptyDraft;
    }

    const parsedDraft = JSON.parse(serializedDraft) as Partial<SalesCartDraft<TItem>>;
    const customerType = parsedDraft.customerType === "walk-in" ? "walk-in" : "registered";
    const paymentMethod = parsedDraft.paymentMethod === "Beneficiary Credit" ? "Beneficiary Credit" : "Cash";

    return {
      cart: Array.isArray(parsedDraft.cart)
        ? parsedDraft.cart.filter(isValidPersistedSalesCartLine)
        : emptyDraft.cart,
      customerType,
      customer: typeof parsedDraft.customer === "string" ? parsedDraft.customer : "",
      manualCustomer: typeof parsedDraft.manualCustomer === "string" ? parsedDraft.manualCustomer : "",
      paymentMethod: customerType === "walk-in" ? "Cash" : paymentMethod,
      search: typeof parsedDraft.search === "string" ? parsedDraft.search : "",
      categoryFilter: typeof parsedDraft.categoryFilter === "string" ? parsedDraft.categoryFilter : "all",
      transactionFilter: isSalesTransactionFilter(parsedDraft.transactionFilter)
        ? parsedDraft.transactionFilter
        : "all",
    };
  } catch {
    return emptyDraft;
  }
}

export function writeSalesCartDraft<TItem extends { id: string }>(
  storage: SalesCartDraftStorage,
  userId: string,
  draft: SalesCartDraft<TItem>,
): void {
  try {
    const key = getSalesCartDraftStorageKey(userId);
    const hasDraftValues = draft.cart.length > 0
      || draft.customerType !== "registered"
      || draft.customer !== ""
      || draft.manualCustomer !== ""
      || draft.paymentMethod !== "Cash"
      || draft.search !== ""
      || draft.categoryFilter !== "all"
      || draft.transactionFilter !== "all";

    if (!hasDraftValues) {
      storage.removeItem(key);
      return;
    }

    storage.setItem(key, JSON.stringify(draft));
  } catch {
    // Keep the live cart usable if this browser session cannot write storage.
  }
}

export function clearAllSalesCartDrafts(storage?: SalesCartDraftStorage): void {
  try {
    const sessionStorage = storage ?? (typeof window === "undefined" ? undefined : window.sessionStorage);
    if (!sessionStorage) {
      return;
    }

    const draftKeys: string[] = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(SALES_CART_DRAFT_KEY_PREFIX)) {
        draftKeys.push(key);
      }
    }

    draftKeys.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Ignore unavailable browser storage during logout or session expiry.
  }
}

export function getAvailableSalesItems<TItem extends { onHand: number; active?: boolean }>(items: readonly TItem[]): TItem[] {
  return items.filter((item) => item.active !== false && Number.isFinite(item.onHand) && item.onHand > 0);
}

export function reconcileSalesCartWithInventory<TItem extends {
  id: string;
  name: string;
  cost: number;
  onHand: number;
  active?: boolean;
}>(cart: SalesCartLine<TItem>[], currentItems: TItem[]): {
  cart: SalesCartLine<TItem>[];
  unavailableItems: string[];
  overstockedItems: Array<{ name: string; availableStock: number; quantity: number }>;
  priceChanges: Array<{ name: string; oldPrice: number; newPrice: number }>;
} {
  const latestItems = new Map(currentItems.map((item) => [item.id, item]));
  const unavailableItems: string[] = [];
  const overstockedItems: Array<{ name: string; availableStock: number; quantity: number }> = [];
  const priceChanges: Array<{ name: string; oldPrice: number; newPrice: number }> = [];

  const reconciledCart = cart.map((line) => {
    const currentItem = latestItems.get(line.item.id);
    if (!currentItem || currentItem.active === false || currentItem.onHand <= 0) {
      unavailableItems.push(line.item.name);
      return { ...line, inventoryUnavailable: true };
    }

    if (line.quantity > currentItem.onHand) {
      overstockedItems.push({
        name: currentItem.name,
        availableStock: currentItem.onHand,
        quantity: line.quantity,
      });
    }

    const priceChanged = line.item.cost !== currentItem.cost;
    if (priceChanged) {
      priceChanges.push({ name: currentItem.name, oldPrice: line.item.cost, newPrice: currentItem.cost });
    }

    return {
      ...line,
      item: currentItem,
      inventoryUnavailable: false,
      ...(priceChanged ? { priceChangedFrom: line.item.cost } : {}),
    };
  });

  return { cart: reconciledCart, unavailableItems, overstockedItems, priceChanges };
}

export function findInvalidSalesCartLine<TItem extends { id: string; onHand: number; active?: boolean }>(
  cart: SalesCartLine<TItem>[],
  currentItems: TItem[],
): SalesCartLine<TItem> | undefined {
  return cart.find((line) => {
    const currentItem = currentItems.find((item) => item.id === line.item.id);
    return !currentItem
      || currentItem.active === false
      || currentItem.onHand <= 0
      || line.quantity > currentItem.onHand
      || !Number.isInteger(line.quantity)
      || line.quantity < 1;
  });
}

function isValidPersistedSalesCartLine<TItem extends { id: string }>(value: unknown): value is SalesCartLine<TItem> {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const line = value as Partial<SalesCartLine<TItem>>;
  return typeof line.item === "object"
    && line.item !== null
    && typeof line.item.id === "string"
    && Number.isInteger(line.quantity)
    && Number(line.quantity) >= 1;
}

function isSalesTransactionFilter(value: unknown): value is SalesTransactionFilter {
  return value === "all" || value === "Cash" || value === "Beneficiary Credit";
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

  if (change === -1 && line.quantity > 1) {
    return cart.map((entry) => entry.item.id === itemId ? { ...entry, quantity: entry.quantity - 1 } : entry);
  }

  return setSalesCartItemQuantity(cart, itemId, line.quantity + change, availableStock);
}
