export type FinancePayrollPageId = "pending" | "validated" | "returned" | "history";

const FINANCE_PAYROLL_PAGE_IDS = new Set<string>(["pending", "validated", "returned", "history"]);

export function isFinancePayrollPageId(pageId: string): pageId is FinancePayrollPageId {
  return FINANCE_PAYROLL_PAGE_IDS.has(pageId);
}

export function getFinanceSidebarActiveId(activePageId: string): string {
  return isFinancePayrollPageId(activePageId) ? "payroll-management" : activePageId;
}

export function getFinancePayrollTab(activePageId: string): FinancePayrollPageId {
  return isFinancePayrollPageId(activePageId) ? activePageId : "pending";
}

export function getFinanceNavigationTarget(navItemId: string): string {
  return navItemId === "payroll-management" ? "pending" : navItemId;
}
