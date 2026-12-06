import assert from "node:assert/strict";
import test from "node:test";
import { getProductionBoxSpecialProductQuantity } from "../../resources/ts/app/lib/production-box-table.ts";

test("maps the saved special_product quantity for Production Boxes", () => {
  assert.equal(getProductionBoxSpecialProductQuantity({ special_product: 7 }), 7);
});

test("preserves zero and prefers the authoritative special_product field", () => {
  assert.equal(getProductionBoxSpecialProductQuantity({ special_product: 0, special_total: 9, special: 4 }), 0);
  assert.equal(getProductionBoxSpecialProductQuantity({ special_product: 3, special_total: 9 }), 3);
});

test("retains existing fallback mappings for compatible saved data", () => {
  assert.equal(getProductionBoxSpecialProductQuantity({ special_total: 5 }), 5);
  assert.equal(getProductionBoxSpecialProductQuantity({ special: 2 }), 2);
  assert.equal(getProductionBoxSpecialProductQuantity({}), 0);
});
