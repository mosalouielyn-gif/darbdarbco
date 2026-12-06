import test from "node:test";
import assert from "node:assert/strict";
import { getInventoryItemAuditId } from "../../resources/ts/app/lib/inventory-item-notification.ts";

test("resolves a positive audit id for inventory item update notifications", () => {
  assert.equal(getInventoryItemAuditId("App\\Notifications\\InventoryItemUpdated", { audit_log_id: 42 }), 42);
});

test("does not create an audit destination for unrelated or invalid notifications", () => {
  assert.equal(getInventoryItemAuditId("App\\Notifications\\RestockRequestSubmitted", { audit_log_id: 42 }), null);
  assert.equal(getInventoryItemAuditId("App\\Notifications\\InventoryItemUpdated", { audit_log_id: 0 }), null);
  assert.equal(getInventoryItemAuditId("App\\Notifications\\InventoryItemUpdated", { audit_log_id: "not-an-id" }), null);
});
