export type StockMovementTone = "emerald" | "blue" | "amber" | "red" | "purple" | "teal" | "slate";

export interface StockMovementDisplay {
  label: string;
  tone: StockMovementTone;
}

export interface StockHistorySearchRecord {
  date?: string;
  material?: string;
  type?: string;
  paymentMethod?: string;
  qty?: number | null;
  unit?: string;
  ref?: string;
  reason?: string;
  beneficiary?: string;
}

export function getStockQuantityDirection(type: string, reason: string): 1 | -1 {
  if (type === "Adjustment") {
    return reason.startsWith("Increase adjustment") ? 1 : -1;
  }

  return [
    "Release",
    "Direct Release",
    "Credit Issued",
    "Borrowed Material",
    "Internal Use",
    "Adjustment",
    "Sale",
    "Stock Out",
    "Stock Out (Expired)",
    "Stock Out — Expired",
  ].includes(type) ? -1 : 1;
}

export function getStockMovementDisplay(type: string, paymentMethod = ""): StockMovementDisplay {
  const normalizedType = type.trim();
  const normalizedPaymentMethod = paymentMethod.trim().toLowerCase();

  if (["Direct Release", "Credit Issued", "Sale"].includes(normalizedType)) {
    const isCredit = normalizedPaymentMethod === "beneficiary credit"
      || (normalizedPaymentMethod === "" && normalizedType === "Credit Issued");
    const isCash = normalizedPaymentMethod === "cash"
      || (normalizedPaymentMethod === "" && normalizedType === "Direct Release");

    if (isCredit) {
      return { label: "Sale — Credit", tone: "amber" };
    }
    if (isCash) {
      return { label: "Sale — Cash", tone: "blue" };
    }
    return { label: "Sale", tone: "slate" };
  }

  if (normalizedType === "Release" || normalizedType === "Stock Out") {
    return { label: "Stock Out", tone: "red" };
  }
  if (normalizedType === "Stock Out (Expired)" || normalizedType === "Stock Out — Expired") {
    return { label: "Stock Out — Expired", tone: "red" };
  }
  if (normalizedType === "Stock In") {
    return { label: normalizedType, tone: "emerald" };
  }
  if (normalizedType === "Returned Material") {
    return { label: normalizedType, tone: "teal" };
  }
  if (normalizedType === "Borrowed Material") {
    return { label: normalizedType, tone: "purple" };
  }
  if (normalizedType === "Adjustment") {
    return { label: normalizedType, tone: "amber" };
  }

  return { label: normalizedType || "Not recorded", tone: "slate" };
}

export function formatStockQuantityChange(
  quantity: number | null | undefined,
  unit: string,
  isRecorded = quantity !== null && quantity !== undefined,
): string {
  if (!isRecorded || typeof quantity !== "number" || !Number.isFinite(quantity)) {
    return "Not recorded";
  }

  const sign = quantity > 0 ? "+" : quantity < 0 ? "−" : "";
  const amount = String(Math.abs(quantity));
  const trimmedUnit = unit.trim();

  return `${sign}${amount}${trimmedUnit ? ` ${trimmedUnit}` : ""}`;
}

export function parseOptionalStockHistoryNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) {
    return undefined;
  }

  const numericValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numericValue) ? numericValue : undefined;
}

export function matchesStockHistorySearch(record: StockHistorySearchRecord, query: string): boolean {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  const movement = getStockMovementDisplay(record.type ?? "", record.paymentMethod ?? "").label;
  const quantity = formatStockQuantityChange(record.qty, record.unit);
  const searchableText = [
    record.date,
    record.material,
    movement,
    quantity,
    record.ref,
    record.reason,
    record.beneficiary,
    record.paymentMethod,
  ].filter(Boolean).join(" ").toLocaleLowerCase();

  return searchableText.includes(normalizedQuery);
}
