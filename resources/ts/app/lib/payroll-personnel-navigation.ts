export type PayrollPersonnelPageId = "work" | "submitted" | "returned" | "beneficiary";
export type PayrollPersonnelTab = "prepare" | "submitted" | "returned" | "history";

const PAYROLL_PERSONNEL_PAGE_IDS = new Set<string>(["work", "submitted", "returned", "beneficiary"]);

export function isPayrollPersonnelPageId(pageId: string): pageId is PayrollPersonnelPageId {
  return PAYROLL_PERSONNEL_PAGE_IDS.has(pageId);
}

export function getPayrollPersonnelSidebarActiveId(activePageId: string): string {
  return isPayrollPersonnelPageId(activePageId) ? "payroll-management" : activePageId;
}

export function getPayrollPersonnelTab(activePageId: string): PayrollPersonnelTab {
  if (activePageId === "beneficiary") return "history";
  if (activePageId === "submitted") return "submitted";
  if (activePageId === "returned") return "returned";
  return "prepare";
}

export function getPayrollPersonnelPageId(tab: string): PayrollPersonnelPageId {
  if (tab === "history") return "beneficiary";
  if (tab === "submitted") return "submitted";
  if (tab === "returned") return "returned";
  return "work";
}

export function getPayrollPersonnelNavigationTarget(navItemId: string): string {
  return navItemId === "payroll-management" ? "work" : navItemId;
}
