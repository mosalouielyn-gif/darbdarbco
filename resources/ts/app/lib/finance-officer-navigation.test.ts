import assert from "node:assert/strict";
import test from "node:test";
import {
  getFinanceNavigationTarget,
  getFinancePayrollTab,
  getFinanceSidebarActiveId,
  isFinancePayrollPageId,
} from "./finance-officer-navigation.ts";

test("maps all existing Finance payroll page IDs to the Payroll Management sidebar item", () => {
  for (const pageId of ["pending", "validated", "returned", "history"] as const) {
    assert.equal(getFinanceSidebarActiveId(pageId), "payroll-management");
    assert.equal(getFinancePayrollTab(pageId), pageId);
    assert.equal(isFinancePayrollPageId(pageId), true);
  }
});

test("opens Pending Validation when Payroll Management is selected from the sidebar", () => {
  assert.equal(getFinanceNavigationTarget("payroll-management"), "pending");
});

test("preserves Dashboard and Reports navigation IDs", () => {
  for (const pageId of ["dashboard", "reports"] as const) {
    assert.equal(getFinanceSidebarActiveId(pageId), pageId);
    assert.equal(getFinanceNavigationTarget(pageId), pageId);
    assert.equal(isFinancePayrollPageId(pageId), false);
  }
});
