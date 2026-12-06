import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreditReceiptRows,
  filterSalesTransactionsByPaymentMethod,
  getSalesTransactionItemCount,
  mapLegacySalesHistoryDetails,
  mapSalesReceiptDetails,
} from "../../resources/ts/app/lib/sales-transactions.ts";

test("maps saved receipt identity, processor, totals, and historical item values", () => {
  const details = mapSalesReceiptDetails({
    receipt_no: "POS-20261130-123456-ABC12345",
    transaction_at: "2026-11-30 12:34:56",
    beneficiary_id: 17,
    customer_name: "Beneficiary Name",
    payment_method: "Beneficiary Credit",
    total_amount: "125.50",
    processed_by: "Bookkeeper Name",
    items: [{
      item_name: "Saved Item Name",
      category: "Saved Category",
      quantity: "2",
      unit: "kg",
      unit_price: "62.75",
      total_amount: "125.50",
    }],
  }, "Nov 30, 2026, 8:34 PM");

  assert.equal(details.transactionNo, "POS-20261130-123456-ABC12345");
  assert.equal(details.transactionDate, "Nov 30, 2026, 8:34 PM");
  assert.equal(details.customerType, "Registered Beneficiary");
  assert.equal(details.customerName, "Beneficiary Name");
  assert.equal(details.processedBy, "Bookkeeper Name");
  assert.equal(details.totalAmount, 125.5);
  assert.deepEqual(details.items[0], {
    itemName: "Saved Item Name",
    category: "Saved Category",
    quantity: 2,
    unit: "kg",
    unitPrice: 62.75,
    subtotal: 125.5,
  });
});

test("preserves the saved walk-in name and cash payment details", () => {
  const details = mapSalesReceiptDetails({
    receipt_no: "POS-WALKIN-1",
    beneficiary_id: null,
    customer_name: "Walk-in Customer",
    payment_method: "Cash",
    total_amount: "48.00",
    cash_payment: "48.00",
    remaining_balance: "0",
    processed_by: "Saved Staff Name",
    items: [{
      item_name: "Saved Item",
      category: "Farm Materials",
      quantity: 2,
      unit: "pcs",
      unit_price: 24,
      total_amount: 48,
    }],
  }, "Nov 30, 2026, 9:00 PM");

  assert.equal(details.customerType, "Walk-in Customer");
  assert.equal(details.customerName, "Walk-in Customer");
  assert.equal(details.processedBy, "Saved Staff Name");
  assert.equal(details.paymentMethod, "Cash");
  assert.equal(details.cashPayment, 48);
  assert.equal(details.remainingBalance, 0);
  assert.equal(details.items[0].category, "Farm Materials");
  assert.equal(details.items[0].quantity, 2);
  assert.equal(details.items[0].unit, "pcs");
  assert.equal(details.items[0].unitPrice, 24);
  assert.equal(details.items[0].subtotal, 48);
});

test("does not invent customer type or item details for legacy POS history", () => {
  const details = mapLegacySalesHistoryDetails({
    ref: "POS-LEGACY-1",
    date: "Nov 30, 2026, 8:34 PM",
    beneficiary: "Customer Name",
    account: "Bookkeeper Name",
    material: "Historical Item",
    category: "Farm Materials",
    qty: -3,
    unit: "pcs",
    unitCost: 10,
    totalAmount: 30,
  }, "Cash");

  assert.equal(details.customerType, "Not recorded");
  assert.equal(details.paymentMethod, "Cash");
  assert.equal(details.totalAmount, 30);
  assert.equal(details.items.length, 1);
  assert.equal(details.items[0].quantity, 3);
  assert.equal(details.items[0].subtotal, 30);
});

test("counts distinct saved receipt lines and legacy single-item rows", () => {
  assert.equal(getSalesTransactionItemCount({ items: [{}, {}] }), 2);
  assert.equal(getSalesTransactionItemCount({ material: "Historical Item" }), 1);
  assert.equal(getSalesTransactionItemCount({}), 0);
});

test("groups saved credit details by receipt without replacing recorded balances", () => {
  const grouped = buildCreditReceiptRows([
    {
      receipt: "POS-CREDIT-1",
      date: "December 1, 2026",
      beneficiary: "Beneficiary Name",
      material: "Item A",
      qty: 1,
      unit: "kg",
      unitCost: 100,
      amount: 100,
      remaining: 60,
      status: "Partially Deducted",
      slip: "POS-CREDIT-1",
      deductionHistory: [{ date: "December 2, 2026", amount: 40, recordedBy: "Payroll Personnel" }],
    },
    {
      receipt: "POS-CREDIT-1",
      date: "December 1, 2026",
      beneficiary: "Beneficiary Name",
      material: "Item B",
      qty: 1,
      unit: "pcs",
      unitCost: 50,
      amount: 50,
      remaining: 25,
      status: "Partially Deducted",
      slip: "POS-CREDIT-1",
      deductionHistory: [{ date: "December 3, 2026", amount: 25, recordedBy: "Payroll Personnel" }],
    },
  ], [
    {
      receipt_no: "POS-CREDIT-1",
      transaction_at: "2026-12-01T09:00:00",
      payment_method: "Beneficiary Credit",
      customer_name: "Beneficiary Name",
      credit_amount: 999,
      remaining_balance: 999,
      processed_by: "Saved Bookkeeper",
      items: [
        { item_name: "Item A", quantity: 1, unit: "kg", unit_price: 100, total_amount: 100 },
        { item_name: "Item B", quantity: 1, unit: "pcs", unit_price: 50, total_amount: 50 },
      ],
    },
  ], (value) => value);

  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].amount, 150);
  assert.equal(grouped[0].remaining, 85);
  assert.equal(grouped[0].status, "Partially Deducted");
  assert.equal(grouped[0].processedBy, "Saved Bookkeeper");
  assert.equal(grouped[0].deductionHistory?.length, 2);
});

test("uses saved receipt credit values when ledger rows are unavailable and retains unmatched legacy credits", () => {
  const rows = buildCreditReceiptRows([
    {
      receipt: "LEGACY-CREDIT-1",
      date: "December 1, 2026",
      beneficiary: "Legacy Beneficiary",
      material: "Legacy Item",
      qty: 2,
      unit: "kg",
      unitCost: 12,
      amount: 24,
      remaining: 12,
      status: "Partially Deducted",
      slip: "LEGACY-CREDIT-1",
    },
  ], [
    {
      receipt_no: "POS-CREDIT-2",
      transaction_at: "2026-12-01T10:00:00",
      payment_method: "Beneficiary Credit",
      customer_name: "Saved Beneficiary",
      credit_amount: 86,
      remaining_balance: 86,
      processed_by: "Saved Bookkeeper",
      items: [{ item_name: "Saved Item", quantity: 2, unit: "kg", unit_price: 43, total_amount: 86 }],
    },
  ], (value) => value);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].amount, 86);
  assert.equal(rows[0].remaining, 86);
  assert.equal(rows[0].status, "Pending");
  assert.equal(rows[1].receipt, "LEGACY-CREDIT-1");
  assert.equal(rows[1].remaining, 12);
});

test("filters combined transaction rows by saved or legacy payment method", () => {
  const rows = [
    { ref: "CASH-1", paymentMethod: "Cash", type: "Direct Release", reason: "" },
    { ref: "CREDIT-1", paymentMethod: "Beneficiary Credit", type: "Credit Issued", reason: "" },
    { ref: "CASH-LEGACY", type: "Direct Release", reason: "POS sale. Payment Method: Cash; Receipt CASH-LEGACY." },
  ];

  assert.deepEqual(filterSalesTransactionsByPaymentMethod(rows, "all").map((row) => row.ref), ["CASH-1", "CREDIT-1", "CASH-LEGACY"]);
  assert.deepEqual(filterSalesTransactionsByPaymentMethod(rows, "Cash").map((row) => row.ref), ["CASH-1", "CASH-LEGACY"]);
  assert.deepEqual(filterSalesTransactionsByPaymentMethod(rows, "Beneficiary Credit").map((row) => row.ref), ["CREDIT-1"]);
});
