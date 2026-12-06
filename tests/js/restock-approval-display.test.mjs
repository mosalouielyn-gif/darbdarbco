import assert from "node:assert/strict";
import test from "node:test";
import { getRestockApprovalStockComparisonLabel } from "../../resources/ts/app/lib/restock-approval-display.ts";

test("omits request-time stock when it is identical to current stock", () => {
  const requestFixture = Object.freeze({ currentStockAtRequest: 3, liveCurrentStock: 3 });

  assert.equal(
    getRestockApprovalStockComparisonLabel(requestFixture.currentStockAtRequest, requestFixture.liveCurrentStock),
    null,
  );
  assert.equal(requestFixture.currentStockAtRequest, 3);
});

test("shows a compact comparison when current stock differs from the saved request snapshot", () => {
  const requestFixture = Object.freeze({ currentStockAtRequest: 3, liveCurrentStock: 20 });

  assert.equal(
    getRestockApprovalStockComparisonLabel(requestFixture.currentStockAtRequest, requestFixture.liveCurrentStock),
    "Stock when requested: 3 → Current stock: 20",
  );
  assert.equal(requestFixture.currentStockAtRequest, 3);
});

test("retains unavailable values in a changed-stock comparison", () => {
  assert.equal(
    getRestockApprovalStockComparisonLabel(null, 20),
    "Stock when requested: N/A → Current stock: 20",
  );
});
