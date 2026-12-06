import assert from "node:assert/strict";
import test from "node:test";
import {
  addSalesCartItemOnce,
  adjustSalesCartItemQuantity,
  isValidSalesCartQuantity,
  setSalesCartItemQuantity,
} from "../../resources/ts/app/lib/sales-cart.ts";

const firstItem = { id: "inventory-1", name: "Same Name", onHand: 8 };
const differentItemWithSameName = { id: "inventory-2", name: "Same Name", onHand: 8 };

test("adds each inventory ID once with quantity one despite repeated queued adds", () => {
  const cart = addSalesCartItemOnce([], firstItem);
  const afterRepeatedClick = addSalesCartItemOnce(cart, firstItem);
  const afterRapidQueuedClick = addSalesCartItemOnce(afterRepeatedClick, firstItem);

  assert.equal(afterRepeatedClick, cart);
  assert.equal(afterRapidQueuedClick, cart);
  assert.deepEqual(afterRapidQueuedClick, [{ item: firstItem, quantity: 1 }]);
  assert.deepEqual(addSalesCartItemOnce(cart, differentItemWithSameName).map((line) => line.item.id), ["inventory-1", "inventory-2"]);
});

test("allows an item to be added again after it is removed", () => {
  const cart = addSalesCartItemOnce([], firstItem);
  const removed = cart.filter((line) => line.item.id !== firstItem.id);

  assert.deepEqual(addSalesCartItemOnce(removed, firstItem), [{ item: firstItem, quantity: 1 }]);
});

test("accepts only whole quantities between one and available stock", () => {
  assert.equal(isValidSalesCartQuantity(1, 8), true);
  assert.equal(isValidSalesCartQuantity(8, 8), true);
  assert.equal(isValidSalesCartQuantity(0, 8), false);
  assert.equal(isValidSalesCartQuantity(-1, 8), false);
  assert.equal(isValidSalesCartQuantity(1.5, 8), false);
  assert.equal(isValidSalesCartQuantity(9, 8), false);
  assert.equal(isValidSalesCartQuantity(1, 0), false);
});

test("supports typed quantities and increments or decrements by one within bounds", () => {
  const cart = [{ item: firstItem, quantity: 1 }];

  assert.deepEqual(setSalesCartItemQuantity(cart, firstItem.id, 4, firstItem.onHand)[0].quantity, 4);
  assert.deepEqual(adjustSalesCartItemQuantity(cart, firstItem.id, 1, firstItem.onHand)[0].quantity, 2);
  assert.deepEqual(adjustSalesCartItemQuantity(cart, firstItem.id, -1, firstItem.onHand)[0].quantity, 1);
  assert.equal(adjustSalesCartItemQuantity(cart, firstItem.id, -1, firstItem.onHand), cart);
  assert.equal(adjustSalesCartItemQuantity([{ item: firstItem, quantity: 8 }], firstItem.id, 1, firstItem.onHand)[0].quantity, 8);
  assert.equal(setSalesCartItemQuantity(cart, firstItem.id, 9, firstItem.onHand), cart);
  assert.equal(setSalesCartItemQuantity(cart, firstItem.id, 1.5, firstItem.onHand), cart);
});
