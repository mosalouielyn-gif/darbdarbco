import assert from "node:assert/strict";
import test from "node:test";
import {
  getPayrollPersonnelNavigationTarget,
  getPayrollPersonnelPageId,
  getPayrollPersonnelSidebarActiveId,
  getPayrollPersonnelTab,
  isPayrollPersonnelPageId,
} from "./payroll-personnel-navigation.ts";

test("maps existing payroll page IDs to the correct management tab", () => {
  assert.equal(isPayrollPersonnelPageId("work"), true);
  assert.equal(getPayrollPersonnelSidebarActiveId("work"), "payroll-management");
  assert.equal(getPayrollPersonnelTab("work"), "prepare");

  assert.equal(isPayrollPersonnelPageId("beneficiary"), true);
  assert.equal(getPayrollPersonnelSidebarActiveId("beneficiary"), "payroll-management");
  assert.equal(getPayrollPersonnelTab("beneficiary"), "history");

  assert.equal(isPayrollPersonnelPageId("returned"), true);
  assert.equal(getPayrollPersonnelSidebarActiveId("returned"), "payroll-management");
  assert.equal(getPayrollPersonnelTab("returned"), "returned");

  assert.equal(isPayrollPersonnelPageId("submitted"), true);
  assert.equal(getPayrollPersonnelSidebarActiveId("submitted"), "payroll-management");
  assert.equal(getPayrollPersonnelTab("submitted"), "submitted");
});

test("maps tab selections back to the existing page IDs", () => {
  assert.equal(getPayrollPersonnelPageId("prepare"), "work");
  assert.equal(getPayrollPersonnelPageId("returned"), "returned");
  assert.equal(getPayrollPersonnelPageId("submitted"), "submitted");
  assert.equal(getPayrollPersonnelPageId("history"), "beneficiary");
});

test("selecting Payroll Management opens Prepare Payroll without changing legacy destinations", () => {
  assert.equal(getPayrollPersonnelNavigationTarget("payroll-management"), "work");
  assert.equal(getPayrollPersonnelNavigationTarget("dashboard"), "dashboard");
  assert.equal(getPayrollPersonnelNavigationTarget("work"), "work");
  assert.equal(getPayrollPersonnelNavigationTarget("beneficiary"), "beneficiary");
});
