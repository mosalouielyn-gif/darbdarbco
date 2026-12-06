export interface SalesTransactionDetailItem {
  itemName: string;
  category: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  subtotal: number | null;
}

export interface SalesTransactionDetails {
  transactionNo: string;
  transactionDate: string;
  customerType: string;
  customerName: string;
  processedBy: string;
  paymentMethod: string;
  totalAmount: number | null;
  cashPayment?: number;
  creditAmount?: number;
  remainingBalance?: number;
  items: SalesTransactionDetailItem[];
}

export interface CreditDeductionDisplayRecord {
  date: string;
  amount: number;
  recordedBy: string;
}

export interface CreditReceiptItemRecord {
  inventory_item_id?: number;
  item_name: string;
  category?: string;
  quantity: number;
  unit: string;
  unit_price: number;
  total_amount: number;
}

export interface CreditTransactionDisplayRecord {
  dbId?: number;
  creditNo?: string;
  receipt: string;
  date: string;
  beneficiary: string;
  beneficiaryId?: string;
  material: string;
  qty: number;
  unit: string;
  unitCost: number;
  amount: number;
  status: string;
  remaining: number;
  slip: string;
  items?: CreditReceiptItemRecord[];
  processedBy?: string;
  deductionHistory?: CreditDeductionDisplayRecord[];
}

interface ReceiptItemSource {
  item_name?: string | null;
  category?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  unit_price?: number | string | null;
  total_amount?: number | string | null;
}

interface SalesReceiptSource {
  receipt_no?: string | null;
  transaction_at?: string | null;
  beneficiary_id?: number | string | null;
  customer_name?: string | null;
  payment_method?: string | null;
  total_amount?: number | string | null;
  cash_payment?: number | string | null;
  credit_amount?: number | string | null;
  remaining_balance?: number | string | null;
  processed_by?: string | null;
  items?: ReceiptItemSource[] | null;
}

interface CreditSalesReceiptSource {
  receipt_no: string;
  transaction_at: string;
  payment_method: string;
  customer_name: string;
  beneficiary_code?: string | null;
  credit_amount: number;
  remaining_balance: number;
  processed_by: string;
  items: CreditReceiptItemRecord[];
}

interface SalesHistorySource {
  ref?: string | null;
  date?: string | null;
  beneficiary?: string | null;
  account?: string | null;
  paymentMethod?: string | null;
  totalAmount?: number | null;
  material?: string | null;
  category?: string | null;
  qty?: number | null;
  unit?: string | null;
  unitCost?: number | null;
  items?: ReceiptItemSource[] | null;
}

function toNumber(value: number | string | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toOptionalNumber(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === "") {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function getCreditStatus(amount: number, remaining: number): string {
  if (remaining <= 0) {
    return "Fully Deducted";
  }

  if (remaining < amount) {
    return "Partially Deducted";
  }

  return "Pending";
}

export function normalizeCreditTransactionRows<T extends CreditTransactionDisplayRecord>(
  credits: readonly T[],
  beneficiaryIdForName: (name: string) => string,
): Array<T & { beneficiaryId: string; deductionHistory: CreditDeductionDisplayRecord[] }> {
  return credits.map((credit) => ({
    ...credit,
    beneficiaryId: credit.beneficiaryId || beneficiaryIdForName(credit.beneficiary),
    status: credit.status === "Deducted" ? "Fully Deducted" : credit.status,
    deductionHistory: credit.deductionHistory ?? [],
  }));
}

export function buildCreditReceiptRows(
  credits: readonly CreditTransactionDisplayRecord[],
  salesReceipts: readonly CreditSalesReceiptSource[],
  formatReceiptDate: (value: string) => string,
): CreditTransactionDisplayRecord[] {
  const receiptGroups = salesReceipts
    .filter((receipt) => receipt.payment_method === "Beneficiary Credit")
    .map((receipt): CreditTransactionDisplayRecord => {
      const matchingCredits = credits.filter((credit) => credit.receipt === receipt.receipt_no);
      const remaining = matchingCredits.reduce((sum, credit) => sum + credit.remaining, 0);
      const amount = matchingCredits.reduce((sum, credit) => sum + credit.amount, 0);
      const chargedAmount = amount || receipt.credit_amount;
      const remainingBalance = matchingCredits.length ? remaining : receipt.remaining_balance;

      return {
        receipt: receipt.receipt_no,
        date: formatReceiptDate(receipt.transaction_at),
        beneficiary: receipt.customer_name,
        beneficiaryId: receipt.beneficiary_code ?? "",
        material: receipt.items.map((item) => item.item_name).join(", "),
        qty: receipt.items.reduce((sum, item) => sum + item.quantity, 0),
        unit: receipt.items.length === 1 ? receipt.items[0].unit : "items",
        unitCost: receipt.items.length === 1 ? receipt.items[0].unit_price : 0,
        amount: chargedAmount,
        remaining: remainingBalance,
        status: getCreditStatus(chargedAmount, remainingBalance),
        slip: receipt.receipt_no,
        items: receipt.items,
        processedBy: receipt.processed_by,
        deductionHistory: matchingCredits.flatMap((credit) => credit.deductionHistory ?? []),
      };
    });
  const legacyCreditRows = credits.filter((credit) => !salesReceipts.some((receipt) => receipt.receipt_no === credit.receipt));

  return [...receiptGroups, ...legacyCreditRows];
}

export function getSalesTransactionPaymentMethod(row: {
  paymentMethod?: string | null;
  type?: string | null;
  reason?: string | null;
}): string {
  if (row.paymentMethod) {
    return row.paymentMethod;
  }

  if (row.type === "Credit Issued") {
    return "Beneficiary Credit";
  }

  const match = String(row.reason ?? "").match(/Payment Method:\s*([^.;]+)/i);
  if (match?.[1]) {
    return match[1].trim();
  }

  return row.type === "Direct Release" ? "Cash" : "";
}

export function filterSalesTransactionsByPaymentMethod<T extends {
  paymentMethod?: string | null;
  type?: string | null;
  reason?: string | null;
}>(
  rows: readonly T[],
  filter: "all" | "Cash" | "Beneficiary Credit",
): T[] {
  return rows.filter((row) => filter === "all" || getSalesTransactionPaymentMethod(row) === filter);
}

function mapReceiptItem(item: ReceiptItemSource): SalesTransactionDetailItem {
  return {
    itemName: item.item_name ?? "",
    category: item.category ?? "",
    quantity: toNumber(item.quantity),
    unit: item.unit ?? "",
    unitPrice: toNumber(item.unit_price),
    subtotal: item.total_amount == null ? null : toNumber(item.total_amount),
  };
}

export function getSalesTransactionItemCount(row: { items?: unknown[] | null; material?: string | null }): number {
  if (Array.isArray(row.items)) {
    return row.items.length;
  }

  return row.material ? 1 : 0;
}

export function mapSalesReceiptDetails(
  receipt: SalesReceiptSource,
  formattedTransactionDate: string,
): SalesTransactionDetails {
  return {
    transactionNo: receipt.receipt_no ?? "",
    transactionDate: formattedTransactionDate,
    customerType: receipt.beneficiary_id == null ? "Walk-in Customer" : "Registered Beneficiary",
    customerName: receipt.customer_name ?? "",
    processedBy: receipt.processed_by ?? "",
    paymentMethod: receipt.payment_method ?? "",
    totalAmount: receipt.total_amount == null ? null : toNumber(receipt.total_amount),
    cashPayment: toOptionalNumber(receipt.cash_payment),
    creditAmount: toOptionalNumber(receipt.credit_amount),
    remainingBalance: toOptionalNumber(receipt.remaining_balance),
    items: (receipt.items ?? []).map(mapReceiptItem),
  };
}

export function mapLegacySalesHistoryDetails(
  row: SalesHistorySource,
  paymentMethod: string,
): SalesTransactionDetails {
  const items = Array.isArray(row.items) && row.items.length > 0
    ? row.items.map(mapReceiptItem)
    : row.material
      ? [{
          itemName: row.material,
          category: row.category ?? "",
          quantity: Math.abs(toNumber(row.qty)),
          unit: row.unit ?? "",
          unitPrice: toNumber(row.unitCost),
          subtotal: row.totalAmount == null ? null : toNumber(row.totalAmount),
        }]
      : [];

  return {
    transactionNo: row.ref ?? "",
    transactionDate: row.date ?? "",
    customerType: "Not recorded",
    customerName: row.beneficiary ?? "",
    processedBy: row.account ?? "",
    paymentMethod,
    totalAmount: row.totalAmount == null ? null : toNumber(row.totalAmount),
    items,
  };
}
