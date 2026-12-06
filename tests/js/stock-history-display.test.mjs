import assert from "node:assert/strict";
import test from "node:test";
import {
  formatStockQuantityChange,
  getStockMovementDisplay,
  getStockQuantityDirection,
  matchesStockHistorySearch,
  parseOptionalStockHistoryNumber,
} from "../../resources/ts/app/lib/stock-history-display.ts";

test("labels saved sales, stock, and adjustment movement types accurately", () => {
  assert.deepEqual(getStockMovementDisplay("Stock In"), { label: "Stock In", tone: "emerald" });
  assert.deepEqual(getStockMovementDisplay("Direct Release", "Cash"), { label: "Sale — Cash", tone: "blue" });
  assert.deepEqual(getStockMovementDisplay("Credit Issued", "Beneficiary Credit"), { label: "Sale — Credit", tone: "amber" });
  assert.deepEqual(getStockMovementDisplay("Adjustment"), { label: "Adjustment", tone: "amber" });
});

test("quantity direction follows the saved movement type without losing units", () => {
  assert.equal(getStockQuantityDirection("Stock In", ""), 1);
  assert.equal(getStockQuantityDirection("Sale", ""), -1);
  assert.equal(getStockQuantityDirection("Credit Issued", ""), -1);
  assert.equal(getStockQuantityDirection("Adjustment", "Increase adjustment after count"), 1);
  assert.equal(getStockQuantityDirection("Adjustment", "Decrease adjustment after count"), -1);
  assert.equal(formatStockQuantityChange(423, "kg"), "+423 kg");
  assert.equal(formatStockQuantityChange(-2, "pairs"), "−2 pairs");
  assert.equal(formatStockQuantityChange(0, "pcs"), "0 pcs");
  assert.equal(formatStockQuantityChange(132, ""), "+132");
  assert.equal(formatStockQuantityChange(-1, ""), "−1");
  assert.equal(formatStockQuantityChange(undefined, "kg", false), "Not recorded");
});

test("missing balance snapshots stay unavailable while saved zero remains zero", () => {
  assert.equal(parseOptionalStockHistoryNumber(undefined), undefined);
  assert.equal(parseOptionalStockHistoryNumber(null), undefined);
  assert.equal(parseOptionalStockHistoryNumber(""), undefined);
  assert.equal(parseOptionalStockHistoryNumber("0"), 0);
  assert.equal(parseOptionalStockHistoryNumber("15.25"), 15.25);
  assert.equal(parseOptionalStockHistoryNumber("not a number"), undefined);
});

test("stock history search can find full references and movement labels", () => {
  const record = {
    date: "November 30, 2026 at 9:16 PM",
    material: "Test Item",
    type: "Credit Issued",
    paymentMethod: "Beneficiary Credit",
    qty: -1,
    unit: "kg",
    ref: "POS-20261130-123456-ITEM-0001",
    reason: "POS sale",
  };

  assert.equal(matchesStockHistorySearch(record, "ITEM-0001"), true);
  assert.equal(matchesStockHistorySearch(record, "Sale — Credit"), true);
  assert.equal(matchesStockHistorySearch(record, "missing"), false);
  assert.equal(matchesStockHistorySearch(record, "  "), true);
});
