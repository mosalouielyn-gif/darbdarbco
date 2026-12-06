import { databaseDateKey, todaySystemDate } from "./date-time.ts";

let fallbackInventoryIdSequence = 0;

export interface InventoryItem {
  id: string;
  dbId?: number;
  name: string;
  category: string;
  unit: string;
  onHand: number;
  stockDate: string;
  dateReceived?: string;
  cost: number;
  expiry: string;
  minimumStock?: number;
  supplier?: string;
  createdAt?: string;
  updatedAt?: string;
  updatedAtTimestamp?: string;
  hasTransactions?: boolean;
  active?: boolean;
  editReason?: string;
}

interface InventoryClientIdOptions {
  crypto?: Pick<Crypto, "randomUUID"> | null;
  now?: () => number;
  random?: () => number;
}

interface InventoryItemsEmptyStateOptions {
  loading: boolean;
  error: string;
  itemCount: number;
  filteredCount: number;
}

export function getInventoryReceivedDateError(value: string, today: string): string | null {
  if (!value) {
    return "Date Received is required.";
  }

  if (!isValidCalendarDate(value)) {
    return "Enter a valid Date Received.";
  }

  if (!isValidCalendarDate(today)) {
    return "The current date is unavailable. Try again.";
  }

  if (value > today) {
    return "Date Received cannot be later than today.";
  }

  return null;
}

export function getInventoryExpirationDateError(value: string, receivedDate: string, today: string): string | null {
  if (!isValidCalendarDate(value) || !isValidCalendarDate(receivedDate) || !isValidCalendarDate(today)) {
    return "Expiration date must be later than today and the date received.";
  }

  if (value <= today || value <= receivedDate) {
    return "Expiration date must be later than today and the date received.";
  }

  return null;
}

export function normalizeInventoryCategoryName(value: string): string {
  return value.trim();
}

export function getSelectableInventoryCategories(categories: string[]): string[] {
  return categories.filter((category) => normalizeInventoryCategoryName(category).toLowerCase() !== "other supplies");
}

export function getInventoryStatusLabel(status: "OK" | "Low Stock" | "Out of Stock"): "In Stock" | "Low Stock" | "Out of Stock" {
  return status === "OK" ? "In Stock" : status;
}

export function getInventoryOnHandLabel(quantity: number, unit: string): string {
  return `${quantity} ${unit.trim() || "N/A"}`;
}

export function getInventoryCategoryNameError(value: string, categories: string[]): string | null {
  const normalizedName = normalizeInventoryCategoryName(value);
  if (!normalizedName) {
    return "Category name is required.";
  }

  const normalizedKey = normalizedName.toLowerCase();
  if (categories.some((category) => normalizeInventoryCategoryName(category).toLowerCase() === normalizedKey)) {
    return "A category with this name already exists.";
  }

  return null;
}

export function refreshInventoryReceivedDateDefault(
  selectedDate: string,
  previousToday: string,
  currentToday: string,
  hasExplicitSelection: boolean,
): string {
  return !hasExplicitSelection && selectedDate === previousToday ? currentToday : selectedDate;
}

export function createInventoryClientId(options: InventoryClientIdOptions = {}): string {
  const cryptoApi = options.crypto === undefined
    ? (typeof globalThis.crypto === "undefined" ? null : globalThis.crypto)
    : options.crypto;

  if (typeof cryptoApi?.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }

  fallbackInventoryIdSequence += 1;
  const timestamp = (options.now ?? Date.now)().toString(36);
  const sequence = fallbackInventoryIdSequence.toString(36);
  const randomPart = (options.random ?? Math.random)().toString(36).slice(2);

  return `inventory-${timestamp}-${sequence}-${randomPart}`;
}

export function isInventoryItemListResponse(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value)
    && value.every((item) => item !== null && typeof item === "object" && !Array.isArray(item));
}

export function mapInventoryItem(row: Record<string, any>): InventoryItem {
  return {
    id: String(row.code ?? row.item_code ?? row.material_id ?? row.id),
    dbId: Number(row.id) || undefined,
    name: row.name ?? row.item_name ?? "",
    category: row.category ?? "",
    unit: row.unit ?? "",
    onHand: Number(row.on_hand ?? row.onHand ?? 0),
    stockDate: databaseDateKey(row.stock_date ?? row.created_at ?? todaySystemDate()),
    dateReceived: row.stock_date ? databaseDateKey(row.stock_date) : undefined,
    cost: Number(row.unit_cost ?? row.cost ?? 0),
    expiry: row.expiry_date ? String(row.expiry_date).slice(0, 10) : "No Expiration Date",
    minimumStock: Number(row.minimum_stock ?? row.minimumStock ?? 20),
    supplier: row.supplier ?? "",
    createdAt: row.created_at ? databaseDateKey(row.created_at) : undefined,
    updatedAt: row.updated_at ? databaseDateKey(row.updated_at) : undefined,
    updatedAtTimestamp: row.updated_at ? String(row.updated_at) : undefined,
    hasTransactions: true,
    active: row.active === true || row.active === 1 || row.active === "1",
  };
}

export function getInventoryItemsEmptyStateMessage({
  loading,
  error,
  itemCount,
  filteredCount,
}: InventoryItemsEmptyStateOptions): string | null {
  if (error) {
    return "Unable to load inventory items.";
  }

  if (loading) {
    return "Loading inventory items...";
  }

  if (itemCount === 0) {
    return "No inventory items found. Add an item to get started.";
  }

  if (filteredCount === 0) {
    return "No matching inventory items. Items that are out of stock or no longer needed can be removed using the delete action.";
  }

  return null;
}

function isValidCalendarDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) {
    return false;
  }

  const isLeapYear = year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0);
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

  return day >= 1 && day <= daysInMonth;
}
