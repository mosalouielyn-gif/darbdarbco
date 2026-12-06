import assert from "node:assert/strict";
import test from "node:test";
import {
  getManagerSidebarActiveId,
  getPayrollManagementTab,
  getRestockManagementTab,
} from "./manager-admin-navigation.ts";

test("keeps legacy payroll page IDs mapped to the Payroll Management tab", () => {
  assert.equal(getManagerSidebarActiveId("payroll"), "payroll");
  assert.equal(getPayrollManagementTab("payroll"), "approvals");
  assert.equal(getManagerSidebarActiveId("payroll-history"), "payroll");
  assert.equal(getPayrollManagementTab("payroll-history"), "history");
});

test("keeps legacy restock page IDs mapped to the Restock Management tab", () => {
  assert.equal(getManagerSidebarActiveId("restock"), "restock");
  assert.equal(getRestockManagementTab("restock"), "requests");
  assert.equal(getManagerSidebarActiveId("restock-history"), "restock");
  assert.equal(getRestockManagementTab("restock-history"), "history");
});

test("leaves unrelated Manager/Admin navigation IDs unchanged", () => {
  assert.equal(getManagerSidebarActiveId("reports"), "reports");
});
