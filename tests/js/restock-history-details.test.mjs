import assert from "node:assert/strict";
import test from "node:test";
import { getRestockHistoryDetails } from "../../resources/ts/app/lib/restock-history-details.ts";

test("shows a delivered request's saved details without repeating identity or generic decision notes", () => {
  const details = getRestockHistoryDetails({
    id: "RR-DELIVERED-1",
    materialName: "Test Item 1",
    category: "Test Category",
    requestedQuantity: 500,
    actualQuantityReceived: 498,
    dateRequested: "December 1, 2026",
    dateFinalized: "December 2, 2026",
    finalStatus: "Delivered",
    reason: "Below minimum stock.",
    decisionNotes: "Delivery confirmed (DEL-001).",
    deliveryReference: "DEL-001",
  });

  assert.deepEqual(details, {
    requestId: "RR-DELIVERED-1",
    finalStatus: "Delivered",
    materialName: "Test Item 1",
    category: "Test Category",
    requestedQuantity: 500,
    quantityReceived: 498,
    dateRequested: "December 1, 2026",
    finalDate: "December 2, 2026",
    finalDateLabel: "Date Delivered",
    deliveryReference: "DEL-001",
    reasonForRestock: "Below minimum stock.",
  });
});

test("shows a declined request's saved reason and decision date without inventing received quantity", () => {
  const details = getRestockHistoryDetails({
    id: "RR-DECLINED-1",
    materialName: "Test Item 2",
    category: "Farm Materials",
    requestedQuantity: 20,
    actualQuantityReceived: null,
    dateRequested: "December 1, 2026",
    dateFinalized: "December 3, 2026",
    finalStatus: "Declined",
    reason: "Below minimum.",
    decisionNotes: "N/A",
    managerDecision: { reason: "Request quantity needs correction." },
    deliveryReference: "N/A",
  });

  assert.equal(details.finalDateLabel, "Date Declined");
  assert.equal(details.declineReason, "Request quantity needs correction.");
  assert.equal(details.quantityReceived, undefined);
  assert.equal(details.deliveryReference, undefined);
});

test("shows a cancelled request's recorded data with cancellation-specific labeling", () => {
  const details = getRestockHistoryDetails({
    id: "RR-CANCELLED-1",
    materialName: "Ground Calcium",
    category: "Farm Materials",
    requestedQuantity: 10,
    actualQuantityReceived: 2,
    dateRequested: "December 1, 2026",
    dateFinalized: "December 4, 2026",
    finalStatus: "Cancelled",
    reason: "Seasonal restock.",
    decisionNotes: "Supplier could not fulfill the request.",
    deliveryReference: "N/A",
  });

  assert.equal(details.finalDateLabel, "Date Cancelled");
  assert.equal(details.cancellationReason, "Supplier could not fulfill the request.");
  assert.equal(details.quantityReceived, 2);
  assert.equal(details.deliveryReference, undefined);
});

test("omits unavailable optional information and preserves long saved text", () => {
  const longMaterialName = "NPK Fertilizer 14-14-14 ".repeat(8).trim();
  const longReason = "Request details ".repeat(24).trim();
  const details = getRestockHistoryDetails({
    id: "RR-MINIMAL-1",
    materialName: longMaterialName,
    category: "N/A",
    requestedQuantity: 3,
    actualQuantityReceived: undefined,
    dateRequested: "N/A",
    dateFinalized: "",
    finalStatus: "Delivered",
    reason: longReason,
    decisionNotes: "N/A",
    deliveryReference: "",
  });

  assert.equal(details.materialName, longMaterialName);
  assert.equal(details.reasonForRestock, longReason);
  assert.equal(details.category, undefined);
  assert.equal(details.dateRequested, undefined);
  assert.equal(details.finalDateLabel, undefined);
  assert.equal(details.quantityReceived, undefined);
  assert.equal(details.deliveryReference, undefined);
});
