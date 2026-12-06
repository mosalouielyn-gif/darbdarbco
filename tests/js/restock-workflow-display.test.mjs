import assert from "node:assert/strict";
import test from "node:test";
import {
  getRestockHistoryStatus,
  getRestockRequestsForManagementTab,
  getRestockStatusDisplayLabel,
  isActiveRestockRequestStatus,
} from "../../resources/ts/app/lib/restock-workflow-display.ts";

test("maps internal restock states to concise display labels", () => {
  assert.deepEqual(
    ["Pending", "Approved", "Completed", "Rejected", "Returned", "Cancelled"].map(getRestockStatusDisplayLabel),
    ["Pending Approval", "Awaiting Delivery", "Delivered", "Declined", "Declined", "Cancelled"],
  );
});

test("keeps pending approval and approved requests active until delivery completes", () => {
  const fixtures = ["Pending", "Approved", "Completed", "Rejected", "Returned", "Cancelled"];

  assert.deepEqual(fixtures.filter(isActiveRestockRequestStatus), ["Pending", "Approved"]);
});

test("includes only final outcomes in history and keeps cancellations distinct", () => {
  const fixtures = ["Pending", "Approved", "Completed", "Rejected", "Returned", "Cancelled"];

  assert.deepEqual(fixtures.map(getRestockHistoryStatus), [null, null, "Delivered", "Declined", "Declined", "Cancelled"]);
});

test("partitions active requests separately from final history outcomes", () => {
  const requests = ["Pending", "Approved", "Completed", "Rejected", "Returned", "Cancelled"]
    .map((status) => ({ id: status, status }));

  assert.deepEqual(getRestockRequestsForManagementTab(requests, "pending-approval").map(({ status }) => status), ["Pending"]);
  assert.deepEqual(getRestockRequestsForManagementTab(requests, "awaiting-delivery").map(({ status }) => status), ["Approved"]);
  assert.deepEqual(getRestockRequestsForManagementTab(requests, "history").map(({ status }) => status), ["Completed", "Rejected", "Returned", "Cancelled"]);
});
