import assert from "node:assert/strict";
import test from "node:test";
import {
  createInventoryClientId,
  getInventoryExpirationDateError,
  getInventoryCategoryNameError,
  getInventoryOnHandLabel,
  getInventoryStatusLabel,
  getSelectableInventoryCategories,
  getInventoryReceivedDateError,
  getInventoryItemsEmptyStateMessage,
  isInventoryItemListResponse,
  mapInventoryItem,
  normalizeInventoryCategoryName,
  refreshInventoryReceivedDateDefault,
} from "../../resources/ts/app/lib/inventory-items.ts";

test("uses browser UUID generation when the API is available", () => {
  const id = createInventoryClientId({ crypto: { randomUUID: () => "test-uuid" } });

  assert.equal(id, "test-uuid");
});

test("generates distinct client IDs when browser crypto is unavailable", () => {
  const options = { crypto: null, now: () => 1_700_000_000_000, random: () => 0.5 };
  const firstId = createInventoryClientId(options);
  const secondId = createInventoryClientId(options);

  assert.notEqual(firstId, secondId);
  assert.match(firstId, /^inventory-/);
});

test("accepts empty and valid inventory item response arrays", () => {
  assert.equal(isInventoryItemListResponse([]), true);
  assert.equal(isInventoryItemListResponse([{ id: 1, name: "Fertilizer" }]), true);
});

test("maps inventory records with missing optional fields safely", () => {
  const item = mapInventoryItem({ id: 7 });

  assert.equal(item.id, "7");
  assert.equal(item.name, "");
  assert.equal(item.category, "");
  assert.equal(item.unit, "");
  assert.equal(item.onHand, 0);
  assert.equal(item.cost, 0);
  assert.equal(item.expiry, "No Expiration Date");
  assert.equal(item.dateReceived, undefined);
  assert.equal(item.updatedAtTimestamp, undefined);
});

test("preserves received-date and updated-timestamp source fields for item details", () => {
  const item = mapInventoryItem({
    id: 8,
    stock_date: "2026-11-24",
    updated_at: "2026-11-29 14:35:12",
  });

  assert.equal(item.dateReceived, "2026-11-24");
  assert.equal(item.updatedAtTimestamp, "2026-11-29 14:35:12");
});

test("formats on-hand quantities with their saved unit and without conversions", () => {
  assert.equal(getInventoryOnHandLabel(150, "pcs"), "150 pcs");
  assert.equal(getInventoryOnHandLabel(60, "kg"), "60 kg");
  assert.equal(getInventoryOnHandLabel(0, "pair"), "0 pair");
  assert.equal(getInventoryOnHandLabel(3, " "), "3 N/A");
});

test("maps healthy stock to In Stock while preserving other computed statuses", () => {
  assert.equal(getInventoryStatusLabel("OK"), "In Stock");
  assert.equal(getInventoryStatusLabel("Low Stock"), "Low Stock");
  assert.equal(getInventoryStatusLabel("Out of Stock"), "Out of Stock");
});

test("rejects malformed inventory item response shapes", () => {
  assert.equal(isInventoryItemListResponse(null), false);
  assert.equal(isInventoryItemListResponse({ items: [] }), false);
  assert.equal(isInventoryItemListResponse([null]), false);
});

test("shows an empty state only after a successful inventory load", () => {
  assert.equal(getInventoryItemsEmptyStateMessage({ loading: false, error: "", itemCount: 0, filteredCount: 0 }), "No inventory items found. Add an item to get started.");
  assert.equal(getInventoryItemsEmptyStateMessage({ loading: false, error: "", itemCount: 3, filteredCount: 0 }), "No matching inventory items. Items that are out of stock or no longer needed can be removed using the delete action.");
});

test("shows loading and error feedback instead of a misleading empty state", () => {
  assert.equal(getInventoryItemsEmptyStateMessage({ loading: false, error: "Unable to load database records.", itemCount: 0, filteredCount: 0 }), "Unable to load inventory items.");
  assert.equal(getInventoryItemsEmptyStateMessage({ loading: true, error: "", itemCount: 0, filteredCount: 0 }), "Loading inventory items...");
});

test("allows today and valid historical inventory receipt dates", () => {
  const today = "2026-11-30";

  assert.equal(getInventoryReceivedDateError(today, today), null);
  assert.equal(getInventoryReceivedDateError("2026-11-29", today), null);
  assert.equal(getInventoryReceivedDateError("2026-11-23", today), null);
});

test("rejects future and invalid calendar inventory receipt dates", () => {
  const today = "2026-11-30";

  assert.equal(getInventoryReceivedDateError("2026-12-01", today), "Date Received cannot be later than today.");
  assert.equal(getInventoryReceivedDateError("2027-01-15", today), "Date Received cannot be later than today.");
  assert.equal(getInventoryReceivedDateError("2026-02-30", today), "Enter a valid Date Received.");
  assert.equal(getInventoryReceivedDateError("11/29/2026", today), "Enter a valid Date Received.");
});

test("requires expiration dates to be valid, future, and later than receipt", () => {
  const today = "2026-11-30";
  const message = "Expiration date must be later than today and the date received.";

  assert.equal(getInventoryExpirationDateError("2026-12-01", today, today), null);
  assert.equal(getInventoryExpirationDateError("2026-11-29", today, today), message);
  assert.equal(getInventoryExpirationDateError(today, today, today), message);
  assert.equal(getInventoryExpirationDateError("2026-11-29", "2026-11-29", today), message);
  assert.equal(getInventoryExpirationDateError("2026-02-30", today, today), message);
  assert.equal(getInventoryExpirationDateError("", today, today), message);
});

test("refreshes only an untouched default and preserves manually selected past dates", () => {
  assert.equal(refreshInventoryReceivedDateDefault("2026-11-30", "2026-11-30", "2026-12-01", false), "2026-12-01");
  assert.equal(refreshInventoryReceivedDateDefault("2026-11-29", "2026-11-30", "2026-12-01", false), "2026-11-29");
  assert.equal(refreshInventoryReceivedDateDefault("2026-11-30", "2026-11-30", "2026-12-01", true), "2026-11-30");
});

test("trims new inventory category names and requires a nonblank value", () => {
  assert.equal(normalizeInventoryCategoryName("  New Farm Supply  "), "New Farm Supply");
  assert.equal(getInventoryCategoryNameError("", []), "Category name is required.");
  assert.equal(getInventoryCategoryNameError("   ", []), "Category name is required.");
});

test("rejects category names that duplicate an existing category ignoring case", () => {
  const categories = ["Other Supplies", "Farm Materials"];

  assert.equal(getInventoryCategoryNameError("other supplies", categories), "A category with this name already exists.");
  assert.equal(getInventoryCategoryNameError(" FARM MATERIALS ", categories), "A category with this name already exists.");
  assert.equal(getInventoryCategoryNameError("New Farm Supply", categories), null);
});

test("hides Other Supplies from selectable categories without mutating saved category data", () => {
  const categories = ["Farm Materials", "Other Supplies", " Other Supplies ", "Protective Equipment"];

  assert.deepEqual(getSelectableInventoryCategories(categories), ["Farm Materials", "Protective Equipment"]);
  assert.deepEqual(categories, ["Farm Materials", "Other Supplies", " Other Supplies ", "Protective Equipment"]);
});

test("preserves a legacy Other Supplies assignment while excluding it from new category choices", () => {
  const item = mapInventoryItem({ id: 42, name: "Legacy supply", category: "Other Supplies" });
  const existingCategories = ["Farm Materials", item.category, "Protective Equipment"];

  assert.equal(item.category, "Other Supplies");
  assert.deepEqual(getSelectableInventoryCategories(existingCategories), ["Farm Materials", "Protective Equipment"]);
  assert.equal(getInventoryCategoryNameError("Other Supplies", existingCategories), "A category with this name already exists.");
});
