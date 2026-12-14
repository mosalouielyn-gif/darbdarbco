import assert from "node:assert/strict";
import test from "node:test";
import {
  addSalesCartItemOnce,
  adjustSalesCartItemQuantity,
  clearAllSalesCartDrafts,
  createEmptySalesCartDraft,
  findInvalidSalesCartLine,
  getAvailableSalesItems,
  getSalesCartDraftStorageKey,
  isValidSalesCartQuantity,
  reconcileSalesCartWithInventory,
  readSalesCartDraft,
  setSalesCartItemQuantity,
  writeSalesCartDraft,
} from "../../resources/ts/app/lib/sales-cart.ts";

const firstItem = { id: "inventory-1", name: "Same Name", onHand: 8 };
const differentItemWithSameName = { id: "inventory-2", name: "Same Name", onHand: 8 };

class MemoryStorage {
  values = new Map();

  get length() {
    return this.values.size;
  }

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }

  key(index) {
    return [...this.values.keys()][index] ?? null;
  }
}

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

test("shows active sales items only while stock is positive and reflects depletion or replenishment", () => {
  const items = [
    { id: "in-stock", active: true, onHand: 4 },
    { id: "low-stock", active: true, onHand: 1 },
    { id: "out-of-stock", active: true, onHand: 0 },
    { id: "negative-stock", active: true, onHand: -3 },
    { id: "inactive-stock", active: false, onHand: 12 },
  ];

  assert.deepEqual(getAvailableSalesItems(items).map((item) => item.id), ["in-stock", "low-stock"]);
  assert.deepEqual(getAvailableSalesItems([{ id: "depleted", active: true, onHand: 0 }]), []);
  assert.deepEqual(getAvailableSalesItems([{ id: "restocked", active: true, onHand: 7 }]).map((item) => item.id), ["restocked"]);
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

test("persists a sales draft by account and restores its cart and form selections", () => {
  const storage = new MemoryStorage();
  const draft = {
    ...createEmptySalesCartDraft(),
    cart: [{ item: { ...firstItem, cost: 18, unit: "pcs" }, quantity: 3 }],
    customerType: "registered",
    customer: "beneficiary-7",
    paymentMethod: "Beneficiary Credit",
    search: "banana",
    categoryFilter: "Packaging Materials",
    transactionFilter: "Beneficiary Credit",
  };

  writeSalesCartDraft(storage, "user-1", draft);

  assert.deepEqual(readSalesCartDraft(storage, "user-1"), draft);
  assert.deepEqual(readSalesCartDraft(storage, "user-2"), createEmptySalesCartDraft());
});

test("normalizes invalid persisted payment combinations and ignores malformed cart lines", () => {
  const storage = new MemoryStorage();
  storage.setItem(getSalesCartDraftStorageKey("user-1"), JSON.stringify({
    cart: [
      { item: { id: "inventory-1", name: "Banana" }, quantity: 2 },
      { item: { id: "inventory-2" }, quantity: 0 },
    ],
    customerType: "walk-in",
    customer: "beneficiary-1",
    manualCustomer: "Walk in",
    paymentMethod: "Beneficiary Credit",
  }));

  const draft = readSalesCartDraft(storage, "user-1");

  assert.equal(draft.cart.length, 1);
  assert.equal(draft.customerType, "walk-in");
  assert.equal(draft.paymentMethod, "Cash");
  assert.equal(draft.customer, "beneficiary-1");
  assert.equal(draft.manualCustomer, "Walk in");
});

test("clears only sales drafts when requested for account logout", () => {
  const storage = new MemoryStorage();
  writeSalesCartDraft(storage, "user-1", {
    ...createEmptySalesCartDraft(),
    cart: [{ item: firstItem, quantity: 1 }],
  });
  writeSalesCartDraft(storage, "user-2", {
    ...createEmptySalesCartDraft(),
    cart: [{ item: differentItemWithSameName, quantity: 1 }],
  });
  storage.setItem("unrelated-session-state", "keep");

  clearAllSalesCartDrafts(storage);

  assert.equal(storage.getItem(getSalesCartDraftStorageKey("user-1")), null);
  assert.equal(storage.getItem(getSalesCartDraftStorageKey("user-2")), null);
  assert.equal(storage.getItem("unrelated-session-state"), "keep");
});

test("removes an empty default draft after successful checkout cleanup", () => {
  const storage = new MemoryStorage();
  writeSalesCartDraft(storage, "user-1", {
    ...createEmptySalesCartDraft(),
    cart: [{ item: firstItem, quantity: 1 }],
  });

  writeSalesCartDraft(storage, "user-1", createEmptySalesCartDraft());

  assert.equal(storage.getItem(getSalesCartDraftStorageKey("user-1")), null);
});

test("allows decrementing an overstocked restored line so the user can correct it", () => {
  const overstockedCart = [{ item: { ...firstItem, onHand: 4 }, quantity: 6 }];

  assert.equal(adjustSalesCartItemQuantity(overstockedCart, firstItem.id, -1, 4)[0].quantity, 5);
  assert.equal(adjustSalesCartItemQuantity(overstockedCart, firstItem.id, 1, 4), overstockedCart);
});

test("revalidates restored quantities and prices without changing the selected quantity or inventory", () => {
  const cart = [{ item: { ...firstItem, cost: 18, unit: "pcs" }, quantity: 3 }];
  const latestItem = { ...firstItem, cost: 20, onHand: 2, unit: "pcs", active: true };
  const reconciliation = reconcileSalesCartWithInventory(cart, [latestItem]);

  assert.equal(reconciliation.cart[0].quantity, 3);
  assert.equal(reconciliation.cart[0].item.cost, 20);
  assert.equal(reconciliation.cart[0].priceChangedFrom, 18);
  assert.deepEqual(reconciliation.priceChanges, [{ name: "Same Name", oldPrice: 18, newPrice: 20 }]);
  assert.deepEqual(reconciliation.overstockedItems, [{ name: "Same Name", availableStock: 2, quantity: 3 }]);
  assert.equal(findInvalidSalesCartLine(reconciliation.cart, [latestItem]), reconciliation.cart[0]);
  assert.equal(latestItem.onHand, 2);
});

test("marks a restored cart line unavailable when its inventory item is missing", () => {
  const cart = [{ item: { ...firstItem, cost: 18 }, quantity: 1 }];
  const reconciliation = reconcileSalesCartWithInventory(cart, []);

  assert.equal(reconciliation.cart[0].quantity, 1);
  assert.equal(reconciliation.cart[0].inventoryUnavailable, true);
  assert.deepEqual(reconciliation.unavailableItems, ["Same Name"]);
  assert.equal(findInvalidSalesCartLine(reconciliation.cart, []), reconciliation.cart[0]);
});

test("preserves a cart item for correction when its current stock reaches zero", () => {
  const cart = [{ item: { ...firstItem, cost: 18 }, quantity: 1 }];
  const depletedItem = { ...firstItem, active: true, onHand: 0 };
  const reconciliation = reconcileSalesCartWithInventory(cart, [depletedItem]);

  assert.equal(reconciliation.cart.length, 1);
  assert.equal(reconciliation.cart[0].inventoryUnavailable, true);
  assert.equal(findInvalidSalesCartLine(reconciliation.cart, [depletedItem]), reconciliation.cart[0]);
});
