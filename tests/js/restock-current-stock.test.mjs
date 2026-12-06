import assert from "node:assert/strict";
import test from "node:test";
import { getRestockLinkedCurrentStock } from "../../resources/ts/app/lib/restock-current-stock.ts";
import { canAddRestockRequestRow, getRestockMaterialOptionsForRow, hasAvailableRestockMaterials } from "../../resources/ts/app/lib/restock-material-options.ts";

test("filters materials selected in other rows while retaining each row's own selection", () => {
  const items = [{ id: "1" }, { id: "2" }, { id: "3" }];
  const rows = [
    { key: "first", material: "1" },
    { key: "second", material: "2" },
    { key: "third", material: "" },
  ];

  assert.deepEqual(getRestockMaterialOptionsForRow(items, rows, "first").map((item) => item.id), ["1", "3"]);
  assert.deepEqual(getRestockMaterialOptionsForRow(items, rows, "second").map((item) => item.id), ["2", "3"]);
  assert.deepEqual(getRestockMaterialOptionsForRow(items, rows, "third").map((item) => item.id), ["3"]);
});

test("makes removed or changed materials available and limits adding rows to remaining materials", () => {
  const items = [{ id: "1" }, { id: "2" }];
  const rows = [
    { key: "first", material: "1" },
    { key: "second", material: "" },
  ];

  assert.equal(hasAvailableRestockMaterials(items, rows), true);
  assert.equal(canAddRestockRequestRow(items, rows), false);
  assert.deepEqual(getRestockMaterialOptionsForRow(items, [{ key: "second", material: "" }], "second"), items);
  assert.deepEqual(
    getRestockMaterialOptionsForRow(items, [{ key: "first", material: "2" }, { key: "second", material: "" }], "second").map((item) => item.id),
    ["1"],
  );
  assert.equal(hasAvailableRestockMaterials(items, [{ key: "first", material: "1" }, { key: "second", material: "2" }]), false);
  assert.equal(canAddRestockRequestRow(items, [{ key: "first", material: "1" }, { key: "second", material: "2" }]), false);
});

test("uses the linked inventory row's latest stock instead of the request snapshot", () => {
  const latestRows = [{
    id: 21,
    inventory_item_id: 7,
    current_quantity: 3,
    inventory_current_quantity: 20,
  }];

  assert.equal(getRestockLinkedCurrentStock(latestRows, 21, 7), 20);
  assert.equal(getRestockLinkedCurrentStock([{ ...latestRows[0], inventory_current_quantity: 28 }], 21, 7), 28);
});

test("preserves a genuine zero stock value", () => {
  assert.equal(getRestockLinkedCurrentStock([
    { id: 21, inventory_item_id: 7, inventory_current_quantity: "0.00" },
  ], 21, 7), 0);
});

test("returns unavailable when the linked item or current stock is missing or invalid", () => {
  assert.equal(getRestockLinkedCurrentStock([], 21, 7), null);
  assert.equal(getRestockLinkedCurrentStock([{ id: 21, inventory_item_id: 8, inventory_current_quantity: 12 }], 21, 7), null);
  assert.equal(getRestockLinkedCurrentStock([{ id: 21, inventory_item_id: 7, inventory_current_quantity: null }], 21, 7), null);
  assert.equal(getRestockLinkedCurrentStock([{ id: 21, inventory_item_id: 7, inventory_current_quantity: "" }], 21, 7), null);
  assert.equal(getRestockLinkedCurrentStock([{ id: 21, inventory_item_id: 7, inventory_current_quantity: "invalid" }], 21, 7), null);
  assert.equal(getRestockLinkedCurrentStock([{ id: 21, inventory_item_id: 7, inventory_current_quantity: -1 }], 21, 7), null);
});

test("resolves separate requests for the same inventory item by request and item IDs", () => {
  const latestRows = [
    { id: 21, inventory_item_id: 7, inventory_current_quantity: 12 },
    { id: 22, inventory_item_id: 7, inventory_current_quantity: 12 },
  ];

  assert.equal(getRestockLinkedCurrentStock(latestRows, 21, 7), 12);
  assert.equal(getRestockLinkedCurrentStock(latestRows, 22, 7), 12);
  assert.equal(getRestockLinkedCurrentStock(latestRows, 22, 9), null);
});
