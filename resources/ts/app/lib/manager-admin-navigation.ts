export type PayrollManagementTab = "approvals" | "history";
export type RestockManagementTab = "requests" | "history";

export function getManagerSidebarActiveId(activePageId: string): string {
  if (activePageId === "payroll-history") return "payroll";
  if (activePageId === "restock-history") return "restock";

  return activePageId;
}

export function getPayrollManagementTab(activePageId: string): PayrollManagementTab {
  return activePageId === "payroll-history" ? "history" : "approvals";
}

export function getRestockManagementTab(activePageId: string): RestockManagementTab {
  return activePageId === "restock-history" ? "history" : "requests";
}
