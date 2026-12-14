import { useCallback, useEffect, useMemo, useState } from "react";
import { DarbcoLayout, NotificationBellSlot } from "../darbco-layout";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Tooltip as UiTooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { Textarea } from "../ui/textarea";
import { DateInput } from "../ui/date-input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import {
  LayoutDashboard, ClipboardCheck, PackagePlus, Activity, FileBarChart2, History, Users, Settings, CircleDollarSign,
  TrendingUp, AlertTriangle, Wallet, CheckCircle2, CircleX, Eye, Undo2, Plus, Edit, Power, Loader2, UserPlus,
  Database, Trash2, LockKeyhole, ChevronLeft, ChevronRight,
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, BarChart, Bar, CartesianGrid,
  PieChart, Pie, Cell,
} from "recharts";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { Role, ROLE_LABELS, User } from "../types";
import { toast } from "sonner";
import { useAppData } from "../../lib/app-data-context";
import { RestockDetailsModal, RestockHistory, type RestockHistoryRecord } from "../restock-history";
import { getManagerPayrollApprovalBlockReason, ManagerPayrollSlipDetails, ManagerPayrollSlipDetailsHeader, type ManagerPayrollSlipDetailsData } from "../manager-payroll-slip-details";
import { mapPayrollPricingSources, type PayrollPricingSourceSnapshot } from "../../lib/payroll-pricing-snapshots";
import {
  approvePayrollSlipByManager,
  approveRestockRequest,
  createBeneficiaryBatch,
  createHarvesterMasterRecordBatch,
  createUserAccount,
  deleteAllMaintenanceTables,
  fetchAppData,
  fetchHarvesterMasterRecords,
  fetchMaintenanceTables,
  MaintenanceTable,
  returnPayrollSlipByManager,
  returnRestockRequest,
  updateBeneficiary,
  updateBeneficiaryStatus,
  updateRolePermissions,
  updateHarvesterMasterRecord,
  updateUserAccount,
  updateUserAccountStatus,
  verifyAdminPassword,
  BatchRegistrationApiError,
  type AppNotification,
  type BeneficiaryBatchRecordData,
  type HarvesterMasterRecordData,
} from "../../lib/api";
import { currentSystemDateTime, databaseDateKey, formatDatabaseDateTime, formatSystemDate, parseDatabaseTimestamp, SYSTEM_TIME_ZONE, todaySystemDate } from "../../lib/date-time";
import { formatPayrollCurrencyAmount } from "../../lib/payroll-pricing-display";
import { getNegativeNumericTextClass, getNumericValueTone } from "../../lib/numeric-value-display";
import { getRestockApprovalStockComparisonLabel } from "../../lib/restock-approval-display";
import { getRestockHistoryStatus, getRestockStatusDisplayLabel } from "../../lib/restock-workflow-display";
import { usePersistentState } from "../../lib/use-persistent-state";
import { BoxRateErrorBoundary, BoxRateManagement } from "./box-rate-management";
import { getInventoryItemAuditId } from "../../lib/inventory-item-notification";
import { navigateToPayrollApprovalSlip } from "../../lib/payroll-approval-notification";
import { composeCanonicalFullName, formatStructuredPersonName, isSingleMiddleInitial, isValidMiddleInitial, normalizeMiddleInitial } from "../../lib/structured-person-name";
import {
  createMasterRecordRegistrationEntry as createRegistrationEntry,
  hasMasterRecordRegistrationChanges,
  mapMasterRecordBatchValidationErrors,
  removeMasterRecordRegistrationEntry,
  toMasterRecordBatchEntryInputs,
  validateMasterRecordRegistrationEntries,
  type MasterRecordRegistrationEntry,
  type MasterRecordRegistrationErrors,
} from "../../lib/master-record-batch-registration";
import {
  getManagerSidebarActiveId,
  getPayrollManagementTab,
  getRestockManagementTab,
} from "../../lib/manager-admin-navigation";
import { sortPayrollRows, type PayrollSortKey } from "../../lib/payroll-sorting";

interface Props { user: User; onLogout: () => void }
type MasterRecordRegistrationKind = "beneficiaries" | "harvesters";

const PAYROLL_FILTER_TOOLBAR_CLASS = "grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_11rem_13rem]";
const PAYROLL_FILTER_INPUT_CLASS = "h-9 w-full min-w-0";
const PAYROLL_FILTER_SELECT_TRIGGER_CLASS = "h-9 w-full justify-between gap-2 rounded-md px-3 py-2 text-sm font-medium";

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "payroll", label: "Payroll Management", icon: <ClipboardCheck className="h-4 w-4" />, section: "Operations" },
  { id: "restock", label: "Restock Management", icon: <PackagePlus className="h-4 w-4" />, section: "Operations" },
  { id: "beneficiary-harvester", label: "Beneficiary / Harvester", icon: <UserPlus className="h-4 w-4" />, section: "Operations" },
  { id: "reports", label: "Reports", icon: <FileBarChart2 className="h-4 w-4" />, section: "Monitoring & Reports" },
  { id: "audit", label: "Audit History", icon: <History className="h-4 w-4" />, section: "Monitoring & Reports" },
  { id: "users", label: "User Management", icon: <Users className="h-4 w-4" />, section: "Administration" },
  { id: "settings", label: "Settings / Role Access", icon: <Settings className="h-4 w-4" />, section: "Administration" },
  { id: "database-cleanup", label: "Database Cleanup", icon: <Database className="h-4 w-4" />, section: "Administration", separatorBefore: true },
];

interface PayrollRow {
  dbId?: number;
  id: string; name: string; date: string; sortDateValue: string | null; period: string; gross: number; deductions: number; net: number;
  beneficiaryId: string;
  payrollDate: string;
  preparedBy: string;
  validatedAt: string;
  validationResult: string;
  approvalStatus: string;
  validationStatus: string;
  returnCategory: string;
  returnRemarks: string;
  returnedBy: string;
  returnedAt: string;
  resubmissionCount: number;
  categoryQuantities: Record<string, number>;
  categoryRates: Record<string, number | null>;
  categoryRatesExact: Record<string, string | null>;
  classABoxes: number;
  classBBoxes: number;
  specialBoxes: number;
  specialPrice: number;
  classARateExact: string | null;
  classBRateExact: string | null;
  specialRateExact: string | null;
  pricingCalculationRuleId: string | null;
  exactGrossPhp: string | null;
  grossRoundingAdjustmentPhp: string | null;
  grossAmountExact: string | null;
  totalDeductionsExact: string | null;
  netAmountExact: string | null;
  calculationApprovalOnly: boolean;
  remainingOutstandingMaterialCreditBalanceExact: string | null;
  pricingSources: PayrollPricingSourceSnapshot[];
  previousBalance: number;
  previousBalanceExact: string | null;
  laborCostExact: string | null;
  laborDescription: string | null;
  laborRemarks: string | null;
  materialCreditDeductionExact: string | null;
  materialCredits: ManagerPayrollSlipDetailsData["materialCredits"];
  otherDeductionsExact: string | null;
  otherDeductionItems: ManagerPayrollSlipDetailsData["otherDeductionItems"];
  validatedBy: string; status: "Draft" | "Submitted" | "Validated" | "Approved" | "Returned";
  returnReason?: string;
}
interface RestockRow {
  dbId?: number;
  id: string; item: string; category: string; currentStock: number; reorder: number;
  liveCurrentStock: number | null;
  currentStockAtRequest: number | null; minimumStockAtRequest: number | null;
  qty: number; requestedBy: string; date: string; status: "Pending Review" | "Approved" | "Completed" | "Returned" | "Cancelled";
  workflowStatus: string;
  priority?: string;
  returnReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  deliveryAt?: string;
  finalizedAt?: string;
  actualQuantityReceived?: number | null;
  deliveryReference?: string;
  deliveryNotes?: string;
  notes?: string;
  reason?: string;
}
interface AuditRow {
  id?: string; ts: string; user: string; role?: string; action: "Validated" | "Submitted" | "Approved" | "Returned" | "Created" | "Updated" | "Activated" | "Deactivated" | "Deleted" | "Payroll Source Corrected"; module: string; affectedRecord?: string; description: string; remarks?: string; status: "Completed" | "Returned";
}
interface Account {
  id: string; name: string; email: string; username: string; role: Role; active: boolean; lastLogin: string;
  createdAt?: string; contact?: string; remarks?: string;
  firstName?: string; middleName?: string | null; lastName?: string;
}
interface MasterBeneficiary {
  id: string;
  name: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  manualNameReviewConfirmed?: boolean;
  code: string;
  contact: string;
  address: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}
interface HarvesterMasterRecord {
  id: string;
  name: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
  code: string;
  contact: string;
  address: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}
interface RolePermission {
  role: Role;
  permission: string;
  allowed: boolean;
}
interface ProductionSummaryRow {
  date: string;
  first: string;
  last: string;
  classA: number;
  classB: number;
  special: number;
  total: number;
}

const PAYROLL_SEED: PayrollRow[] = [];

const RESTOCK_SEED: RestockRow[] = [];

const AUDIT_SEED: AuditRow[] = [];

const USERS_SEED: Account[] = [];

const MONTHLY_PRODUCTION: { day: string; boxes: number }[] = [];

const HARVEST_7: { day: string; boxes: number }[] = [];

const TOP_WORKERS: { rank: number; name: string; output: number }[] = [];

const MANILA_TIME_ZONE = SYSTEM_TIME_ZONE;

export function ManagerAdminDashboard({ user, onLogout }: Props) {
  const { data } = useAppData();
  const [active, setActive] = usePersistentState("darbco.managerAdmin.active", "dashboard");
  const [payrollManagementTab, setPayrollManagementTab] = usePersistentState<"approvals" | "history" | "box-rates">(
    "darbco.managerAdmin.payrollManagementTab",
    getPayrollManagementTab(active) === "history" ? "history" : "approvals",
  );
  const [payroll, setPayroll] = useState(PAYROLL_SEED);
  const [payrollApprovalsSort, setPayrollApprovalsSort] = useState<PayrollSortKey>("date-desc");
  const [payrollHistorySort, setPayrollHistorySort] = useState<PayrollSortKey>("date-desc");
  const [restock, setRestock] = useState(RESTOCK_SEED);
  const [audit, setAudit] = useState(AUDIT_SEED);
  const [users, setUsers] = useState(USERS_SEED);
  const [beneficiaries, setBeneficiaries] = useState<MasterBeneficiary[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RolePermission[]>([]);
  const [notificationRequestId, setNotificationRequestId] = useState<number | null>(null);
  const [notificationAuditId, setNotificationAuditId] = useState<string | null>(null);
  const [notificationPayrollSlipId, setNotificationPayrollSlipId] = useState<number | null>(null);

  useEffect(() => {
    setPayroll((data?.payrollSlips ?? []).map(mapPayrollRow).filter(Boolean) as PayrollRow[]);
  }, [data?.payrollSlips]);

  useEffect(() => {
    setRolePermissions((data?.rolePermissions ?? []).map(mapRolePermission));
  }, [data?.rolePermissions]);

  useEffect(() => {
    if (Array.isArray(data?.restockRequests)) {
      setRestock(data.restockRequests.map(mapRestockRow));
    }
  }, [data?.restockRequests]);

  useEffect(() => {
    if (data?.users?.length) {
      setUsers(data.users.map(mapAccount));
    }
  }, [data?.users]);

  useEffect(() => {
    setBeneficiaries((data?.beneficiaries ?? []).map(mapBeneficiary));
  }, [data?.beneficiaries]);

  useEffect(() => {
    if (data?.auditLogs?.length) {
      setAudit(data.auditLogs.map(mapAuditLog));
    }
  }, [data?.auditLogs]);

  const approvePayroll = async (id: string) => {
    const row = payroll.find((item) => item.id === id);
    try {
      const saved = await approvePayrollSlipByManager(row?.dbId ?? id, {
        remarks: `Manager approved payroll ${id}.`,
      });
      const mapped = mapPayrollRow(saved);
      if (mapped) {
        setPayroll((cur) => cur.map((r) => r.id === id ? mapped : r));
      }
      setAudit((cur) => [{ ts: now(), user: user.name, role: user.role, action: "Approved", module: "Payroll", description: `Approved payroll ${id}`, status: "Completed" }, ...cur]);
      toast.success(mapped?.calculationApprovalOnly
        ? `${id} approved for calculation review only. No financial settlement was recorded.`
        : `${id} approved`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to approve payroll.");
      throw error;
    }
  };
  const returnPayroll = async (id: string, reason: string) => {
    const row = payroll.find((item) => item.id === id);
    try {
      await returnPayrollSlipByManager(row?.dbId ?? id, {
        reason,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Unable to return payroll.";
      const hasTechnicalDetails = /SQLSTATE|operator does not exist|database|pgsql|postgres|connection:|host:|line \d+/i.test(errorMessage);
      toast.error(hasTechnicalDetails
        ? "Unable to return this payroll right now. Please try again. If the problem continues, contact support."
        : errorMessage);
      throw error;
    }
    setPayroll((cur) => cur.map((r) => r.id === id ? { ...r, status: "Returned", returnReason: reason } : r));
    setAudit((cur) => [{ ts: now(), user: user.name, role: user.role, action: "Returned", module: "Payroll", description: `Returned payroll ${id} - ${reason}`, status: "Returned" }, ...cur]);
    toast.success(`${id} returned to Finance for re-review`);
  };
  const approveRestock = async (id: string) => {
    const row = restock.find((request) => request.id === id);
    try {
      const saved = await approveRestockRequest(row?.dbId ?? id, {
        user_id: Number(user.id) || undefined,
        user_name: user.name,
      });
      const updatedRow = mapRestockRow(saved);
      updatedRow.reviewedBy = user.name;
      setRestock((cur) => cur.map((r) => r.id === id ? updatedRow : r));
      setAudit((cur) => [{ ts: now(), user: user.name, role: user.role, action: "Approved", module: "Inventory", description: `Approved restock ${id}`, status: "Completed" }, ...cur]);
      toast.success(`${id} approved`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to approve restock request.");
      // Keep the confirmation open and let its handler know the save failed.
      throw error;
    }
  };
  const returnRestock = async (id: string, reason: string) => {
    const row = restock.find((request) => request.id === id);
    try {
      const saved = await returnRestockRequest(row?.dbId ?? id, {
        reason,
        user_id: Number(user.id) || undefined,
        user_name: user.name,
      });
      const updatedRow = mapRestockRow(saved);
      updatedRow.reviewedBy = user.name;
      setRestock((cur) => cur.map((r) => r.id === id ? updatedRow : r));
      setAudit((cur) => [{ ts: now(), user: user.name, role: user.role, action: "Returned", module: "Inventory", description: `Returned restock ${id} - ${reason}`, status: "Returned" }, ...cur]);
      toast.success(`${id} declined`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to decline restock request.");
    }
  };

  const openNotificationDestination = async (notification: AppNotification): Promise<boolean> => {
    const payrollApprovalNavigation = await navigateToPayrollApprovalSlip(notification, user.role, async (payrollSlipId) => {
      const latestData = await fetchAppData("manager_admin");
      const latestPayroll = (latestData.payrollSlips ?? []).map(mapPayrollRow);
      if (!latestPayroll.some((row) => row.dbId === payrollSlipId && row.status === "Validated")) {
        return false;
      }

      setPayroll(latestPayroll);
      setNotificationPayrollSlipId(payrollSlipId);
      setPayrollManagementTab("approvals");
      setActive("payroll");
      return true;
    });
    if (payrollApprovalNavigation) return true;

    if (notification.type.endsWith("InventoryItemUpdated")) {
      const auditId = getInventoryItemAuditId(notification.type, notification.data);
      if (auditId === null) return false;

      const latestData = await fetchAppData("manager_admin");
      const auditLogs = latestData.auditLogs ?? [];
      const matchingLog = auditLogs.find((log: any) => Number(log.id) === auditId && log.module === "Inventory" && log.action === "Updated");
      if (!matchingLog) {
        throw new Error("The inventory audit entry is no longer available.");
      }

      setAudit(auditLogs.map(mapAuditLog));
      setNotificationAuditId(String(auditId));
      setActive("audit");
      return true;
    }

    if (!notification.type.endsWith("RestockRequestSubmitted")) return false;

    const requestId = Number(notification.data.restock_request_id);
    if (!Number.isSafeInteger(requestId) || requestId <= 0) return false;

    const latestData = await fetchAppData("manager_admin");
    const latestRestock = latestData.restockRequests.map(mapRestockRow);
    if (!latestRestock.some((request) => request.dbId === requestId && request.status === "Pending Review")) return false;

    setRestock(latestRestock);
    setNotificationRequestId(requestId);
    setActive("restock");
    return true;
  };
  const clearNotificationAuditId = useCallback(() => setNotificationAuditId(null), []);
  const clearNotificationPayrollSlipId = useCallback(() => setNotificationPayrollSlipId(null), []);
  const selectedPayrollManagementTab = active === "payroll-history" ? "history" : payrollManagementTab;
  const changePayrollManagementTab = (value: string) => {
    if (value !== "approvals" && value !== "history" && value !== "box-rates") {
      return;
    }

    setPayrollManagementTab(value);
    setActive(value === "history" ? "payroll-history" : "payroll");
  };

  return (
    <DarbcoLayout user={user} onLogout={onLogout} navItems={NAV} active={getManagerSidebarActiveId(active)} onChange={setActive} onNotificationNavigate={openNotificationDestination}>
      {active === "dashboard" && <Dashboard goTo={setActive} payroll={payroll} restock={restock} audit={audit} inventoryItems={data?.inventoryItems || []} productionRecords={data?.productionRecords || []} userName={user.name} />}
      {(active === "payroll" || active === "payroll-history") && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2"><ClipboardCheck className="h-6 w-6 text-emerald-700" />Payroll Management</h1>
              <p className="text-muted-foreground">Review payroll approvals and history.</p>
            </div>
            <NotificationBellSlot />
          </div>
          <Tabs value={selectedPayrollManagementTab} onValueChange={changePayrollManagementTab}>
            <TabsList className="grid w-full grid-cols-3 items-stretch gap-2 rounded-none bg-transparent p-0">
              <TabsTrigger value="approvals" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
                <ClipboardCheck className="h-4 w-4" />Payroll Approvals
              </TabsTrigger>
              <TabsTrigger value="history" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
                <History className="h-4 w-4" />Payroll History
              </TabsTrigger>
              <TabsTrigger value="box-rates" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
                <CircleDollarSign className="h-4 w-4" />Box Rates
              </TabsTrigger>
            </TabsList>
            <TabsContent value="approvals">
              <PayrollApprovals payroll={payroll} audit={audit} onApprove={approvePayroll} onReturn={returnPayroll} sortBy={payrollApprovalsSort} onSortChange={setPayrollApprovalsSort} showPageHeader={false} openSlipId={notificationPayrollSlipId} onOpenSlipHandled={clearNotificationPayrollSlipId} allowProvisionalDemoApproval={data?.darbcoCapstoneDemoApprovalEnabled === true} />
            </TabsContent>
            <TabsContent value="history">
              <PayrollHistory payroll={payroll} audit={audit} sortBy={payrollHistorySort} onSortChange={setPayrollHistorySort} showPageHeader={false} />
            </TabsContent>
            <TabsContent value="box-rates">
              <BoxRateErrorBoundary>
                <BoxRateManagement />
              </BoxRateErrorBoundary>
            </TabsContent>
          </Tabs>
        </div>
      )}
      {(active === "restock" || active === "restock-history") && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2"><PackagePlus className="h-6 w-6 text-emerald-700" />Restock Management</h1>
              <p className="text-muted-foreground">Review replenishment requests and restock history.</p>
            </div>
            <NotificationBellSlot />
          </div>
          <Tabs value={getRestockManagementTab(active)} onValueChange={(value) => setActive(value === "history" ? "restock-history" : "restock")}>
            <TabsList className="grid w-full grid-cols-2 items-stretch gap-2 rounded-none bg-transparent p-0">
              <TabsTrigger value="requests" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
                <PackagePlus className="h-4 w-4" />Restock Requests
              </TabsTrigger>
              <TabsTrigger value="history" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
                <History className="h-4 w-4" />Restock History
              </TabsTrigger>
            </TabsList>
            <TabsContent value="requests">
              <RestockRequests restock={restock.filter((request) => request.status === "Pending Review")} onApprove={approveRestock} onReturn={returnRestock} openRequestId={notificationRequestId} onNotificationRequestOpened={() => setNotificationRequestId(null)} showPageHeader={false} />
            </TabsContent>
            <TabsContent value="history">
              <RestockHistory records={restock.map(toRestockHistoryRecord).filter((record): record is RestockHistoryRecord => record !== null)} showPageHeader={false} />
            </TabsContent>
          </Tabs>
        </div>
      )}
      {active === "reports" && <Reports user={user} payroll={payroll} restock={restock} users={users} audit={audit} inventoryItems={data?.inventoryItems || []} productionRecords={data?.productionRecords || []} />}
      {active === "audit" && <AuditHistory audit={audit} pendingAuditId={notificationAuditId} onAuditOpened={clearNotificationAuditId} />}
      {active === "users" && <UserManagement users={users} setUsers={setUsers} setAudit={setAudit} adminId={user.id} adminName={user.name} />}
      {active === "beneficiary-harvester" && <BeneficiaryHarvesterManagement beneficiaries={beneficiaries} setBeneficiaries={setBeneficiaries} setAudit={setAudit} adminId={user.id} adminName={user.name} />}
      {active === "database-cleanup" && <DatabaseCleanup adminId={user.id} adminName={user.name} adminEmail={user.email} setAudit={setAudit} />}
      {active === "settings" && <SettingsRoleAccess permissions={rolePermissions} setPermissions={setRolePermissions} adminId={user.id} adminName={user.name} />}
    </DarbcoLayout>
  );
}

function now() { return new Date().toISOString(); }

function formatDateLabel(value: string) {
  return formatSystemDate(value);
}

function parseAuditTimestamp(value: string) {
  if (!value) return null;
  const date = parseDatabaseTimestamp(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function auditDateParts(value: string) {
  const date = parseAuditTimestamp(value);
  if (!date) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: MANILA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function auditDateKey(value: string) {
  const parts = auditDateParts(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : value.slice(0, 10);
}

function formatAuditTimestamp(value: string) {
  const parts = auditDateParts(value);
  if (!parts) return value;
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
}

function normalizeRole(role: string): Role {
  return Object.prototype.hasOwnProperty.call(ROLE_LABELS, role) ? role as Role : "production_clerk";
}

function roleLabel(role?: string) {
  if (!role) return "";
  return ROLE_LABELS[normalizeRole(role)];
}

function normalizeAuditAction(action: string): AuditRow["action"] {
  if (action === "Validated" || action === "Submitted" || action === "Approved" || action === "Returned" || action === "Created" || action === "Updated" || action === "Activated" || action === "Deactivated" || action === "Deleted" || action === "Payroll Source Corrected") return action;
  return "Submitted";
}

function mapAuditLog(log: any): AuditRow {
  return {
    id: log.id === null || log.id === undefined ? "" : String(log.id),
    ts: log.created_at || "",
    user: log.user_name || "System",
    role: log.role ? normalizeRole(log.role) : "",
    action: normalizeAuditAction(log.action || ""),
    module: log.module || "System",
    affectedRecord: log.affected_record || "",
    description: log.details || log.description || `${log.action || "Updated"} ${log.module || "record"}`,
    remarks: log.remarks || "",
    status: log.action === "Returned" ? "Returned" : "Completed",
  };
}

function mapAccount(row: any): Account {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    username: row.username || "",
    role: normalizeRole(row.role),
    active: row.active === true || row.active === 1 || row.active === "1",
    lastLogin: row.last_login_at ? formatDatabaseDateTime(row.last_login_at) : "-",
    createdAt: row.created_at ? formatDatabaseDateTime(row.created_at) : "-",
    updatedAt: row.updated_at ? formatDatabaseDateTime(row.updated_at, { month: "short" }) : "",
    contact: row.contact_information || row.contact || "",
    remarks: row.remarks || "",
    firstName: row.first_name ? String(row.first_name) : "",
    middleName: row.middle_name ? String(row.middle_name) : "",
    lastName: row.last_name ? String(row.last_name) : "",
  };
}

function mapBeneficiary(row: any): MasterBeneficiary {
  return {
    id: String(row.id),
    name: String(row.name ?? row.full_name ?? row.beneficiary_name ?? ""),
    firstName: row.first_name ? String(row.first_name) : "",
    middleName: row.middle_name ? String(row.middle_name) : "",
    lastName: row.last_name ? String(row.last_name) : "",
    code: String(row.code ?? row.beneficiary_code ?? ""),
    contact: String(row.contact_number ?? row.contact ?? ""),
    address: String(row.address ?? ""),
    active: row.active === undefined || row.active === true || row.active === 1 || row.active === "1",
    createdAt: row.created_at ? formatDatabaseDateTime(row.created_at) : "-",
    updatedAt: row.updated_at ? formatDatabaseDateTime(row.updated_at, { month: "short" }) : "",
  };
}

function mapHarvesterMasterRecord(row: HarvesterMasterRecordData): HarvesterMasterRecord {
  return {
    id: String(row.id),
    name: String(row.full_name ?? ""),
    firstName: row.first_name ? String(row.first_name) : "",
    middleName: row.middle_name ? String(row.middle_name) : "",
    lastName: row.last_name ? String(row.last_name) : "",
    code: String(row.code ?? ""),
    contact: String(row.contact_number ?? ""),
    address: String(row.address ?? ""),
    active: row.is_active === true || row.is_active === 1 || row.is_active === "1",
    createdAt: row.created_at ? formatDatabaseDateTime(row.created_at) : "-",
    updatedAt: row.updated_at ? formatDatabaseDateTime(row.updated_at, { month: "short" }) : "",
  };
}

function displayRegisteredName(person: { name: string; firstName?: string; middleName?: string | null; lastName?: string }): string {
  return formatStructuredPersonName({
    name: person.name,
    first_name: person.firstName,
    middle_name: person.middleName,
    last_name: person.lastName,
  });
}

function isSavedFullMiddleName(value: unknown): boolean {
  const middleName = String(value ?? "").trim();
  return Boolean(middleName) && !isSingleMiddleInitial(middleName);
}

type EditableNameParts = {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
};

type NameEditErrors = Partial<Record<"firstName" | "middleName" | "lastName" | "confirmation", string>>;

function isLegacyNameRecord(person: EditableNameParts): boolean {
  return !String(person.firstName ?? "").trim() && !String(person.lastName ?? "").trim();
}

function areNamePartsUnchanged(current: EditableNameParts, saved: EditableNameParts): boolean {
  const comparableMiddleName = (value: unknown): string => {
    const middleName = String(value ?? "").trim();
    return isValidMiddleInitial(middleName) ? normalizeMiddleInitial(middleName) : middleName;
  };

  return String(current.firstName ?? "").trim() === String(saved.firstName ?? "").trim()
    && comparableMiddleName(current.middleName) === comparableMiddleName(saved.middleName)
    && String(current.lastName ?? "").trim() === String(saved.lastName ?? "").trim();
}

function mapRolePermission(row: any): RolePermission {
  return {
    role: normalizeRole(row.role),
    permission: String(row.permission ?? ""),
    allowed: row.allowed === true || row.allowed === 1 || row.allowed === "1",
  };
}

function managerPayrollStatus(row: any): PayrollRow["status"] {
  if (row.approval_status === "Approved") return "Approved";
  if (row.validation_status === "Returned for Correction") return "Returned";
  if (row.validation_status === "Validated" || row.approval_status === "Pending Manager Approval") return "Validated";
  if (row.validation_status === "Submitted for Validation") return "Submitted";
  return "Draft";
}

function productionClassA(row: any) {
  return Number(row.class_a_big_hands ?? 0) + Number(row.class_a_small_hands ?? 0) + Number(row.class_a_cps ?? 0);
}

function productionClassB(row: any) {
  return Number(row.class_b_big_hands ?? 0) + Number(row.class_b_small_hands ?? 0) + Number(row.class_b_cps ?? 0);
}

function productionSpecial(row: any) {
  return Number(row.special_total ?? row.special_product ?? 0);
}

function productionDate(row: any) {
  return String(row.packing_date ?? row.production_date ?? row.harvest_date ?? "").slice(0, 10);
}

function formatMonthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: SYSTEM_TIME_ZONE })
    .format(new Date(`${month}-01T12:00:00`));
}

function productionSummaries(records: any[]): ProductionSummaryRow[] {
  const grouped = new Map<string, ProductionSummaryRow>();

  records.forEach((record) => {
    const date = productionDate(record);
    if (!date) return;
    const classA = productionClassA(record);
    const classB = productionClassB(record);
    const special = productionSpecial(record);
    const existing = grouped.get(date) ?? { date, first: record.record_no ?? "-", last: record.record_no ?? "-", classA: 0, classB: 0, special: 0, total: 0 };
    existing.last = record.record_no ?? existing.last;
    existing.classA += classA;
    existing.classB += classB;
    existing.special += special;
    existing.total += classA + classB + special;
    grouped.set(date, existing);
  });

  return Array.from(grouped.values()).sort((a, b) => b.date.localeCompare(a.date));
}

function readManagerText(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return text || null;
}

function readManagerExactAmount(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value;
  return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

function mapManagerDeductionItems(value: unknown): ManagerPayrollSlipDetailsData["otherDeductionItems"] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const amount = readManagerExactAmount(row.amount);
    if (amount === null) return [];

    return [{
      type: readManagerText(row.deduction_type) ?? "Other Authorized Deduction",
      reference: readManagerText(row.reference_no),
      description: readManagerText(row.description),
      amount,
    }];
  });
}

function mapManagerCreditTransactions(value: unknown): ManagerPayrollSlipDetailsData["materialCredits"] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const credit = item as Record<string, unknown>;
    const id = Number(credit.id);
    if (!Number.isSafeInteger(id) || id <= 0) return [];

    return [{
      id,
      material: readManagerText(credit.material_name) ?? "Material credit",
      quantity: Number(credit.quantity) || 0,
      unit: readManagerText(credit.unit) ?? "",
      date: String(credit.credit_date ?? "").slice(0, 10),
      amount: readManagerExactAmount(credit.payroll_deduction_amount ?? credit.remaining_balance),
    }];
  });
}

function mapPayrollRow(row: any): PayrollRow {
  const status = managerPayrollStatus(row);
  const sortDateValue = row.approved_at ?? row.validated_at ?? row.submitted_at ?? row.created_at ?? null;
  const reconciliation = row.production_reconciliation ?? {};
  const financialReconciliation = reconciliation.financial ?? {};
  const validationResult = reconciliation.status === "matched" && financialReconciliation.status === "matched"
    ? "Matched"
    : reconciliation.status === "mismatch" || financialReconciliation.status === "mismatch"
      ? "Review required"
      : row.validation_status === "Validated"
        ? "Validated by Finance"
        : "Not validated";

  return {
    dbId: Number(row.id) || undefined,
    id: String(row.slip_no ?? row.id),
    name: row.beneficiary_name ?? "",
    date: formatDateLabel(databaseDateKey(sortDateValue)),
    sortDateValue: typeof sortDateValue === "string" ? sortDateValue : null,
    period: row.payroll_period ?? "",
    gross: Number(row.gross_amount ?? row.gross_income ?? 0),
    deductions: Number(row.total_deductions ?? 0),
    net: Number(row.net_amount ?? row.net_income ?? 0),
    beneficiaryId: String(row.beneficiary_code ?? ""),
    payrollDate: row.payroll_date ? formatDateLabel(databaseDateKey(String(row.payroll_date))) : row.created_at ? formatDateLabel(databaseDateKey(String(row.created_at))) : "",
    preparedBy: String(row.prepared_by_name ?? ""),
    validatedAt: row.validated_at ? formatDatabaseDateTime(String(row.validated_at)) : "",
    validationResult,
    approvalStatus: String(row.approval_status ?? ""),
    validationStatus: String(row.validation_status ?? ""),
    returnCategory: String(row.return_category ?? ""),
    returnRemarks: String(row.return_remarks ?? ""),
    returnedBy: String(row.returned_by_name ?? ""),
    returnedAt: row.returned_at ? formatDatabaseDateTime(String(row.returned_at)) : "",
    resubmissionCount: Number(row.resubmission_count ?? 0),
    categoryQuantities: Object.fromEntries([
      "class_a_big_hands", "class_a_small_hands", "class_a_cps",
      "class_b_big_hands", "class_b_small_hands", "class_b_cps",
    ].map((key) => [key, Number(row.production_reconciliation?.source_quantities?.[key] ?? 0)])),
    categoryRates: Object.fromEntries([
      "class_a_big_hands", "class_a_small_hands", "class_a_cps",
      "class_b_big_hands", "class_b_small_hands", "class_b_cps",
    ].map((key) => [key, row[`${key}_price`] == null ? null : Number(row[`${key}_price`])])),
    categoryRatesExact: Object.fromEntries([
      "class_a_big_hands", "class_a_small_hands", "class_a_cps",
      "class_b_big_hands", "class_b_small_hands", "class_b_cps",
    ].map((key) => [key, readManagerExactAmount(row[`${key}_price`])])),
    classABoxes: Number(row.class_a_boxes ?? 0),
    classBBoxes: Number(row.class_b_boxes ?? 0),
    specialBoxes: Number(row.special_boxes ?? row.special_product_boxes ?? 0),
    specialPrice: Number(row.special_price ?? 0),
    classARateExact: readManagerExactAmount(row.class_a_price),
    classBRateExact: readManagerExactAmount(row.class_b_price),
    specialRateExact: readManagerExactAmount(row.special_price),
    pricingCalculationRuleId: row.pricing_calculation_rule_id == null ? null : String(row.pricing_calculation_rule_id),
    exactGrossPhp: row.exact_gross_php == null ? null : String(row.exact_gross_php),
    grossRoundingAdjustmentPhp: row.gross_rounding_adjustment_php == null ? null : String(row.gross_rounding_adjustment_php),
    grossAmountExact: row.gross_amount == null && row.gross_income == null ? null : String(row.gross_amount ?? row.gross_income),
    totalDeductionsExact: row.total_deductions == null ? null : String(row.total_deductions),
    netAmountExact: row.net_amount == null && row.net_income == null ? null : String(row.net_amount ?? row.net_income),
    calculationApprovalOnly: row.calculation_approval_only === true,
    remainingOutstandingMaterialCreditBalanceExact: readManagerExactAmount(
      financialReconciliation.remaining_outstanding_credit_balance ?? row.remaining_outstanding_credit_balance,
    ),
    pricingSources: mapPayrollPricingSources(row.pricing_sources, row.production_reconciliation?.source_records),
    previousBalance: Number(row.previous_balance ?? 0),
    previousBalanceExact: readManagerExactAmount(row.previous_balance),
    laborCostExact: readManagerExactAmount(row.labor_cost),
    laborDescription: readManagerText(row.labor_cost_description ?? row.labor_description),
    laborRemarks: readManagerText(row.labor_cost_remarks ?? row.labor_remarks),
    materialCreditDeductionExact: readManagerExactAmount(row.credit_deduction ?? row.material_deduction),
    materialCredits: mapManagerCreditTransactions(financialReconciliation.credit_transactions),
    otherDeductionsExact: readManagerExactAmount(row.other_deductions),
    otherDeductionItems: mapManagerDeductionItems(row.deductions),
    validatedBy: String(row.validated_by_name ?? ""),
    status,
    returnReason: row.return_reason ?? row.remarks ?? "",
  };
}

function toManagerPayrollSlipDetailsData(slip: PayrollRow, audit: AuditRow[]): ManagerPayrollSlipDetailsData {
  const sourceReferences = slip.pricingSources.map((source) => source.sourceReference).filter((reference): reference is string => Boolean(reference));
  const relevantAudit = audit.filter((entry) => {
    if (entry.module.toLowerCase() === "payroll" && entry.description.toLowerCase().includes(slip.id.toLowerCase())) return true;
    return entry.module.toLowerCase() === "production"
      && entry.action === "Payroll Source Corrected"
      && sourceReferences.some((reference) => entry.description.includes(reference));
  });
  const correctionsResolved = slip.approvalStatus === "Approved"
    || (slip.validationStatus === "Validated" && slip.approvalStatus === "Pending Manager Approval");
  const correctionHistory = relevantAudit.map((entry) => {
    const sourceNote = entry.action === "Payroll Source Corrected"
      ? /;\s*reason:\s*([\s\S]*)$/i.exec(entry.description)?.[1]?.trim()
      : null;
    const details = sourceNote
      ? `Production Clerk note: ${sourceNote}`
      : entry.description;
    return {
      action: entry.action === "Payroll Source Corrected" ? "Production source corrected" : entry.action,
      actor: [entry.user, entry.role ? roleLabel(entry.role) : ""].filter(Boolean).join(" · "),
      date: entry.ts ? formatAuditTimestamp(entry.ts) : "Date unavailable",
      details,
    };
  });

  if (slip.returnReason && !relevantAudit.some((entry) => entry.module.toLowerCase() === "payroll" && entry.action === "Returned")) {
    correctionHistory.push({
      action: slip.returnCategory || "Return reason",
      actor: slip.returnedBy || "",
      date: slip.returnedAt || "Date unavailable",
      details: [slip.returnReason, slip.returnRemarks].filter(Boolean).join(" · "),
    });
  }

  let displayStatus: string = slip.status;
  if (slip.approvalStatus === "Approved") {
    displayStatus = "Approved";
  } else if (slip.validationStatus === "Validated" && slip.approvalStatus === "Pending Manager Approval") {
    displayStatus = "Awaiting Manager Approval";
  } else if (slip.validationStatus === "Returned for Correction") {
    displayStatus = "Returned for Correction";
  } else if (slip.validationStatus === "Submitted for Validation" && slip.returnCategory === "Manager Review") {
    displayStatus = "Returned to Finance";
  } else if (slip.validationStatus === "Submitted for Validation") {
    displayStatus = "For Finance Validation";
  }

  return {
    slipNumber: slip.id,
    beneficiaryName: slip.name,
    beneficiaryId: slip.beneficiaryId,
    payrollDate: slip.payrollDate,
    payrollPeriod: slip.period,
    preparedBy: slip.preparedBy,
    validatedBy: slip.validatedBy,
    validatedAt: slip.validatedAt,
    validationResult: slip.validationResult,
    status: displayStatus,
    correctionsResolved,
    correctionHistory,
    pricingRuleId: slip.pricingCalculationRuleId,
    pricingSources: slip.pricingSources,
    exactGross: slip.exactGrossPhp,
    roundingAdjustment: slip.grossRoundingAdjustmentPhp,
    savedGross: slip.grossAmountExact,
    savedDeductions: slip.totalDeductionsExact,
    savedNet: slip.netAmountExact,
    calculationApprovalOnly: slip.calculationApprovalOnly,
    remainingOutstandingMaterialCreditBalance: slip.remainingOutstandingMaterialCreditBalanceExact,
    categoryQuantities: slip.categoryQuantities,
    categoryRates: slip.categoryRatesExact,
    classABoxes: slip.classABoxes,
    classBBoxes: slip.classBBoxes,
    specialBoxes: slip.specialBoxes,
    classARate: slip.classARateExact,
    classBRate: slip.classBRateExact,
    specialRate: slip.specialRateExact,
    laborCost: slip.laborCostExact,
    laborDescription: slip.laborDescription,
    laborRemarks: slip.laborRemarks,
    materialCreditDeduction: slip.materialCreditDeductionExact,
    materialCredits: slip.materialCredits,
    previousBalance: slip.previousBalanceExact,
    otherDeductions: slip.otherDeductionsExact,
    otherDeductionItems: slip.otherDeductionItems,
  };
}

function mapRestockRow(row: any): RestockRow {
  const liveCurrentStock = row.inventory_current_quantity == null ? null : Number(row.inventory_current_quantity);

  return {
    dbId: Number(row.id) || undefined,
    id: String(row.request_no ?? row.id),
    item: row.material_name ?? row.inventory_item_name ?? "",
    category: row.category ?? row.inventory_category ?? "Not specified",
    currentStock: liveCurrentStock ?? 0,
    liveCurrentStock,
    reorder: Number(row.minimum_stock ?? 0),
    currentStockAtRequest: row.current_quantity_at_request == null ? null : Number(row.current_quantity_at_request),
    minimumStockAtRequest: row.minimum_stock_at_request == null ? null : Number(row.minimum_stock_at_request),
    qty: Number(row.requested_quantity ?? row.quantity ?? 0),
    requestedBy: row.requested_by_name ?? "Inventory Bookkeeper",
    date: formatDateLabel(databaseDateKey(row.requested_at ?? row.created_at ?? todaySystemDate())),
    status: row.status === "Pending" ? "Pending Review" : row.status === "Completed" ? "Completed" : row.status === "Rejected" ? "Returned" : row.status === "Returned" ? "Returned" : row.status === "Cancelled" ? "Cancelled" : "Approved",
    workflowStatus: String(row.status ?? "Pending"),
    returnReason: row.review_notes ?? "",
    reviewedBy: row.reviewed_by_name ?? "",
    reviewedAt: row.reviewed_at ?? "",
    deliveryAt: row.delivery_at ?? "",
    finalizedAt: row.delivery_at ?? row.reviewed_at ?? row.updated_at ?? "",
    actualQuantityReceived: row.quantity_received === null || row.quantity_received === undefined ? null : Number(row.quantity_received),
    deliveryReference: row.delivery_reference ?? "",
    deliveryNotes: row.delivery_notes ?? "",
    notes: row.notes ?? "",
    reason: row.reason ?? "",
    priority: String(row.priority ?? "normal").toLowerCase() === "urgent" ? "Urgent" : "Normal",
  };
}

function toRestockHistoryRecord(request: RestockRow): RestockHistoryRecord | null {
  const finalStatus = getRestockHistoryStatus(request.workflowStatus);
  if (!finalStatus) {
    return null;
  }

  return {
    id: request.id,
    materialName: request.item || "N/A",
    category: request.category || "N/A",
    requestedQuantity: request.qty,
    currentQuantityAtRequest: request.currentStockAtRequest,
    minimumStockAtRequest: request.minimumStockAtRequest,
    priority: request.priority,
    actualQuantityReceived: request.actualQuantityReceived,
    requestedBy: request.requestedBy || "N/A",
    reviewedBy: request.reviewedBy || "N/A",
    dateRequested: request.date || "N/A",
    dateFinalized: request.finalizedAt ? formatDateLabel(databaseDateKey(request.finalizedAt)) : "N/A",
    decisionDate: request.reviewedAt ? formatDatabaseDateTime(request.reviewedAt) : undefined,
    deliveryDate: request.deliveryAt ? formatDatabaseDateTime(request.deliveryAt) : undefined,
    finalStatus,
    reason: request.reason ?? "N/A",
    notes: request.notes || "N/A",
    decisionNotes: request.returnReason || "N/A",
    deliveryReference: request.deliveryReference || "N/A",
    deliveryNotes: request.deliveryNotes || "N/A",
  };
}

function numericValue(record: any, keys: string[]) {
  for (const key of keys) {
    const value = Number(record?.[key]);
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function inventoryStatusCounts(inventoryItems: any[], restock: RestockRow[]) {
  if (inventoryItems.length > 0) {
    return inventoryItems.reduce((counts, item) => {
      const stock = String(item.status || item.stock_status || "").toLowerCase();
      const quantity = numericValue(item, ["onHand", "on_hand", "current_quantity", "quantity", "qty"]);
      const minimum = numericValue(item, ["minimumStock", "minimum_stock", "reorder", "reorder_point"]);

      if (stock.includes("out") || quantity <= 0) {
        counts.outOfStock += 1;
      } else if (stock.includes("low") || (minimum > 0 && quantity <= minimum)) {
        counts.lowStock += 1;
      }
      return counts;
    }, { lowStock: 0, outOfStock: 0 });
  }

  return restock.reduce((counts, item) => {
    if (item.currentStock <= 0) counts.outOfStock += 1;
    else if (item.currentStock <= item.reorder) counts.lowStock += 1;
    return counts;
  }, { lowStock: 0, outOfStock: 0 });
}

function inventoryAttentionItems(inventoryItems: any[]) {
  return inventoryItems.map((item) => {
    const quantity = numericValue(item, ["onHand", "on_hand", "current_quantity", "quantity", "qty"]);
    const minimum = numericValue(item, ["minimumStock", "minimum_stock", "reorder", "reorder_point"]);
    const stock = String(item.status || item.stock_status || "").toLowerCase();
    const status = stock.includes("out") || quantity <= 0 ? "Out of stock" : stock.includes("low") || (minimum > 0 && quantity <= minimum) ? "Low stock" : null;

    return { name: String(item.name ?? item.item_name ?? "Inventory item"), quantity, minimum, unit: String(item.unit ?? ""), status };
  }).filter((item) => item.status !== null)
    .sort((left, right) => (left.status === "Out of stock" ? 0 : 1) - (right.status === "Out of stock" ? 0 : 1) || left.quantity - right.quantity);
}

function Dashboard({ goTo, payroll, restock, audit, inventoryItems, productionRecords, userName }: {
  goTo: (id: string) => void;
  payroll: PayrollRow[]; restock: RestockRow[]; audit: AuditRow[]; inventoryItems: any[]; productionRecords: any[]; userName: string;
}) {
  const pendingPay = payroll.filter((row) => row.status === "Validated");
  const calculationOnlyApprovalCount = payroll.filter((row) => row.calculationApprovalOnly).length;
  const pendingRestock = restock.filter((row) => row.status === "Pending Review");
  const inventoryCounts = inventoryStatusCounts(inventoryItems, restock);
  const inventoryAlerts = inventoryAttentionItems(inventoryItems).slice(0, 5);
  const todayKey = todaySystemDate();
  const currentMonth = todayKey.slice(0, 7);
  const productionRows = productionSummaries(productionRecords);
  const todayProduction = productionRows.find((row) => row.date === todayKey) ?? { date: todayKey, first: "", last: "", classA: 0, classB: 0, special: 0, total: 0 };
  const productionMix = [
    { name: "Class A", value: todayProduction.classA, color: "#059669" },
    { name: "Class B", value: todayProduction.classB, color: "#d97706" },
    { name: "Special Product", value: todayProduction.special, color: "#7c3aed" },
  ];
  const productionMixTotal = productionMix.reduce((sum, item) => sum + item.value, 0);
  const monthlyProduction = productionRows.filter((row) => row.date.startsWith(currentMonth)).slice().reverse();
  const monthlyTotal = monthlyProduction.reduce((sum, row) => sum + row.total, 0);
  const donutData = [
    { name: "Approved", value: payroll.filter((row) => row.status === "Approved").length, color: "#10b981" },
    { name: "Pending", value: pendingPay.length, color: "#f59e0b" },
    { name: "Returned", value: payroll.filter((row) => row.status === "Returned").length, color: "#ef4444" },
  ];
  const donutTotal = donutData.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><LayoutDashboard className="h-6 w-6 text-emerald-700" />Dashboard</h1>
          <p className="text-muted-foreground">Welcome back, {userName}. Here is an overview of today's operations and approvals.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi color="emerald" icon={<TrendingUp className="h-4 w-4" />} value={todayProduction.total.toLocaleString()} label="Total Production" sub="Boxes produced today" onClick={() => goTo("reports")} />
        <Kpi color="amber" icon={<Wallet className="h-4 w-4" />} value={String(pendingPay.length)} label="Pending Payroll" sub="Awaiting Manager/Admin approval" onClick={() => goTo("payroll")} />
        <Kpi color="amber" icon={<PackagePlus className="h-4 w-4" />} value={String(pendingRestock.length)} label="Pending Restock Requests" sub="Awaiting review" onClick={() => goTo("restock")} />
        <Kpi color={inventoryCounts.outOfStock > 0 || inventoryCounts.lowStock > 0 ? "red" : "emerald"} icon={<AlertTriangle className="h-4 w-4" />} value={String(inventoryCounts.lowStock + inventoryCounts.outOfStock)} label="Low-Stock Items" sub={inventoryCounts.outOfStock + " out of stock | " + inventoryCounts.lowStock + " low"} onClick={() => goTo("reports")} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2"><div><CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-4 w-4 text-emerald-700" />Production Overview</CardTitle><p className="mt-1 text-xs text-muted-foreground">Today's box mix by classification</p></div><Badge className="bg-emerald-100 text-emerald-800">{todayProduction.total.toLocaleString()} total boxes</Badge></CardHeader>
          <CardContent className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="relative h-48 min-w-0">
              {productionMixTotal > 0 ? <><ResponsiveContainer><PieChart><Pie data={productionMix} dataKey="value" nameKey="name" innerRadius={52} outerRadius={78} paddingAngle={2}>{productionMix.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie><Tooltip formatter={(value, name) => [Number(value).toLocaleString() + " boxes", name]} /></PieChart></ResponsiveContainer><div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-2xl font-semibold text-slate-900">{todayProduction.total.toLocaleString()}</span><span className="text-xs text-muted-foreground">Total boxes</span></div></> : <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-muted-foreground">No production recorded today.</div>}
            </div>
            <div className="space-y-3">{productionMix.map((item) => { const percentage = productionMixTotal ? Math.round((item.value / productionMixTotal) * 100) : 0; return <div key={item.name} className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2.5"><div className="flex min-w-0 items-center gap-2.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} /><span className="truncate text-sm">{item.name}</span></div><div className="shrink-0 text-right"><span className="font-semibold">{item.value.toLocaleString()}</span><span className="ml-2 text-xs text-muted-foreground">{percentage}%</span></div></div>; })}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Payroll Overview</CardTitle><p className="mt-1 text-xs text-muted-foreground">Draft slips are excluded from pending approvals.{calculationOnlyApprovalCount > 0 ? ` ${calculationOnlyApprovalCount} calculation-only approval${calculationOnlyApprovalCount === 1 ? " is not a financial settlement." : "s are not financial settlements."}` : ""}</p></CardHeader>
          <CardContent className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="relative h-48 min-w-0">
              {donutTotal > 0 ? <><ResponsiveContainer><PieChart><Pie data={donutData} dataKey="value" nameKey="name" innerRadius={52} outerRadius={78} paddingAngle={2}>{donutData.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer><div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-2xl font-semibold text-slate-900">{donutTotal}</span><span className="text-xs text-muted-foreground">Payrolls</span></div></> : <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-muted-foreground">No payroll records yet.</div>}
            </div>
            <div className="space-y-3">{donutData.map((item) => <div key={item.name} className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2.5"><div className="flex items-center gap-2.5"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} /><span className="text-sm">{item.name}</span></div><span className="font-semibold">{item.value}</span></div>)}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between pb-2"><div><CardTitle className="flex items-center gap-2 text-base"><TrendingUp className="h-4 w-4 text-emerald-700" />Monthly Production</CardTitle><p className="mt-1 text-xs text-muted-foreground">Daily box totals for {formatMonthLabel(currentMonth)}</p></div><Badge className="bg-emerald-100 text-emerald-800">{monthlyTotal.toLocaleString()} boxes</Badge></CardHeader>
          <CardContent className="h-64">{monthlyProduction.length > 0 ? <ResponsiveContainer><BarChart data={monthlyProduction}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" tickFormatter={(date) => String(date).slice(5)} /><YAxis allowDecimals={false} /><Tooltip labelFormatter={(date) => formatSystemDate(String(date))} formatter={(value) => [Number(value).toLocaleString() + " boxes", "Production"]} /><Bar dataKey="total" name="Production" fill="#047857" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer> : <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-sm text-muted-foreground">No production records this month.</div>}</CardContent>
        </Card>

        <Card className="h-fit self-start">
          <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-amber-600" />Inventory Attention</CardTitle><p className="mt-1 text-xs text-muted-foreground">Items to monitor and active restock requests.</p></CardHeader>
          <CardContent className="space-y-2">
            <div className="grid grid-cols-3 gap-2 text-center"><div className="rounded-lg border bg-amber-50 px-2 py-1.5"><div className="text-lg font-semibold text-amber-800">{inventoryCounts.lowStock}</div><div className="text-xs text-muted-foreground">Low stock</div></div><div className="rounded-lg border bg-red-50 px-2 py-1.5"><div className="text-lg font-semibold text-red-700">{inventoryCounts.outOfStock}</div><div className="text-xs text-muted-foreground">Out of stock</div></div><div className="rounded-lg border bg-emerald-50 px-2 py-1.5"><div className="text-lg font-semibold text-emerald-800">{pendingRestock.length}</div><div className="text-xs text-muted-foreground">Awaiting review</div></div></div>
            {inventoryAlerts.length > 0 ? <ul className="divide-y rounded-lg border">{inventoryAlerts.map((item) => <li key={item.name} className="flex items-center justify-between gap-3 px-3 py-2"><span className="min-w-0 truncate text-sm font-medium">{item.name}</span><span className="shrink-0 text-right text-xs text-muted-foreground">{item.quantity.toLocaleString()} {item.unit}<Badge className={item.status === "Out of stock" ? "ml-2 bg-red-100 text-red-800" : "ml-2 bg-amber-100 text-amber-800"}>{item.status}</Badge></span></li>)}</ul> : <div className="rounded-lg border bg-slate-50 px-3 py-4 text-center text-sm text-muted-foreground">No inventory items need attention.</div>}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between pb-2"><CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4 text-emerald-700" />Recent Activity</CardTitle></CardHeader>
        <CardContent>
          {audit.length > 0 ? <ul className="space-y-2.5">{audit.slice(0, 5).map((item, index) => <li key={item.ts + "-" + (item.affectedRecord || item.description) + "-" + index} className="flex gap-3"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" /><div className="flex-1"><div className="text-sm">{item.description}</div><div className="text-xs text-muted-foreground">{formatAuditTimestamp(item.ts) || "Time unavailable"} - {item.user} - {item.module}</div></div></li>)}</ul> : <div className="rounded-lg border bg-slate-50 px-3 py-4 text-center text-sm text-muted-foreground">No recent activity recorded.</div>}
          <div className="mt-3 flex justify-end"><Button variant="link" className="text-emerald-700" onClick={() => goTo("audit")}>View full Audit History</Button></div>
        </CardContent>
      </Card>
    </div>
  );
}

function Kpi({ color, icon, value, label, sub, onClick }: { color: "emerald" | "amber" | "red" | "sky" | "violet"; icon: React.ReactNode; value: string; label: string; sub: string; onClick?: () => void }) {
  const map = {
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    red: "bg-red-100 text-red-700",
    sky: "bg-sky-100 text-sky-700",
    violet: "bg-violet-100 text-violet-700",
  };
  return (
    <Card onClick={onClick} className={onClick ? "cursor-pointer hover:border-emerald-400 hover:shadow transition" : ""}>
      <CardContent className="p-4">
        <div className={`inline-flex h-9 w-9 rounded-full items-center justify-center ${map[color]}`}>{icon}</div>
        <div className={`mt-2 text-xl ${getNegativeNumericTextClass(value)}`}>{value}</div>
        <div className="text-muted-foreground text-xs">{label}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}

function RestockBadge({ s }: { s: RestockRow["status"] }) {
  const map = {
    "Pending Review": "bg-amber-100 text-amber-800",
    "Approved": "bg-emerald-100 text-emerald-800",
    "Completed": "bg-sky-100 text-sky-800",
    "Returned": "bg-red-100 text-red-800",
    "Cancelled": "bg-slate-100 text-slate-700",
  };
  return <Badge className={map[s]}>{getRestockStatusDisplayLabel(s)}</Badge>;
}

function PayrollApprovals({ payroll, audit, onApprove, onReturn, sortBy, onSortChange, showPageHeader = true, openSlipId = null, onOpenSlipHandled = () => {}, allowProvisionalDemoApproval = false }: { payroll: PayrollRow[]; audit: AuditRow[]; onApprove: (id: string) => void | Promise<void>; onReturn: (id: string, reason: string) => void | Promise<void>; sortBy: PayrollSortKey; onSortChange: (sortBy: PayrollSortKey) => void; showPageHeader?: boolean; openSlipId?: number | null; onOpenSlipHandled?: () => void; allowProvisionalDemoApproval?: boolean }) {
  const [view, setView] = useState<PayrollRow | null>(null);
  const [returning, setReturning] = useState<PayrollRow | null>(null);
  const [confirmingNegativeApproval, setConfirmingNegativeApproval] = useState<PayrollRow | null>(null);
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const viewDetails = view ? toManagerPayrollSlipDetailsData(view, audit) : null;

  useEffect(() => {
    if (openSlipId === null) return;

    const payrollSlip = payroll.find((row) => row.dbId === openSlipId && row.status === "Validated");
    if (!payrollSlip) return;

    setView(payrollSlip);
    onOpenSlipHandled();
  }, [onOpenSlipHandled, openSlipId, payroll]);

  const filteredPayroll = sortPayrollRows(payroll
    .filter((row) => row.status === "Validated")
    .filter((row) => {
      const query = search.toLowerCase();
      if (query && !`${row.id} ${row.name} ${row.period} ${row.validatedBy}`.toLowerCase().includes(query)) return false;
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      return true;
    }), sortBy);

  const handleApprove = async (row: PayrollRow, confirmedCalculationReview = false) => {
    if (row.status !== "Validated") {
      toast.message(row.status === "Returned" ? `${row.id} must be corrected and validated by Finance again before Manager approval.` : `${row.id} is already ${row.status.toLowerCase()}.`);
      return;
    }
    const approvalBlockReason = getManagerPayrollApprovalBlockReason(toManagerPayrollSlipDetailsData(row, audit), allowProvisionalDemoApproval);
    if (approvalBlockReason) {
      toast.message(approvalBlockReason);
      return;
    }
    if (row.net < 0 && !confirmedCalculationReview) {
      setConfirmingNegativeApproval(row);
      return;
    }
    setApprovingId(row.id);
    try {
      await onApprove(row.id);
    } finally {
      setApprovingId(null);
    }
  };

  const confirmNegativeCalculationApproval = async () => {
    if (!confirmingNegativeApproval) return;

    try {
      await handleApprove(confirmingNegativeApproval, true);
      setConfirmingNegativeApproval(null);
    } catch {
      // Keep the warning open so the Manager can review or retry after an API failure.
    }
  };

  const handleReturn = (row: PayrollRow) => {
    if (row.status !== "Validated") {
      toast.message(row.status === "Returned" ? `${row.id} is waiting for Finance revalidation after correction.` : `${row.id} is already ${row.status.toLowerCase()}.`);
      return;
    }
    setReturning(row);
  };

  return (
    <div className={showPageHeader ? "space-y-4" : ""}>
      {showPageHeader && (
        <div className="flex items-start justify-between gap-4">
          <div>
          <h1 className="flex items-center gap-2"><ClipboardCheck className="h-6 w-6 text-emerald-700" />Payroll Approvals</h1>
          <p className="text-muted-foreground">Validated by Finance Officer. Awaiting Manager approval.</p>
          </div>
          <NotificationBellSlot />
        </div>
      )}

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className={PAYROLL_FILTER_TOOLBAR_CLASS}>
            <Input placeholder="Search payroll slip, beneficiary, period..." className={PAYROLL_FILTER_INPUT_CLASS} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className={PAYROLL_FILTER_SELECT_TRIGGER_CLASS}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="Validated">Validated</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
                <SelectItem value="Returned">Returned</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sortBy} onValueChange={(value) => onSortChange(value as PayrollSortKey)}>
              <SelectTrigger className={PAYROLL_FILTER_SELECT_TRIGGER_CLASS}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="date-desc">Newest Date</SelectItem>
                <SelectItem value="date-asc">Oldest Date</SelectItem>
                <SelectItem value="name">Beneficiary A-Z</SelectItem>
                <SelectItem value="net-desc">Highest Net Pay</SelectItem>
                <SelectItem value="net-asc">Lowest Net Pay</SelectItem>
                <SelectItem value="period-desc">Latest Payroll Period</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Table className="w-full min-w-[1080px] table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[15.5%] px-2.5 align-middle 2xl:w-[17%]">Beneficiary</TableHead>
                <TableHead className="w-[13%] px-2.5 align-middle">Date</TableHead>
                <TableHead className="w-[14.5%] px-2.5 align-middle 2xl:w-[16%]">Payroll Period</TableHead>
                <TableHead className="w-[8.5%] px-2.5 align-middle text-right 2xl:w-[9%]">Gross Pay</TableHead>
                <TableHead className="w-[9%] px-2.5 align-middle text-right 2xl:w-[10%]">Deductions</TableHead>
                <TableHead className="w-[8.5%] px-2.5 align-middle text-right 2xl:w-[9%]">Net Pay</TableHead>
                <TableHead className="w-[9.5%] px-2.5 align-middle text-center 2xl:w-[10%]">Validation</TableHead>
                <TableHead className="w-[21.5%] px-2.5 align-middle text-right 2xl:w-[16%]">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredPayroll.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground">No payroll approvals match the selected filters.</TableCell>
                </TableRow>
              ) : (
                filteredPayroll.map((r) => {
                  const approvalBlockReason = getManagerPayrollApprovalBlockReason(toManagerPayrollSlipDetailsData(r, audit), allowProvisionalDemoApproval);
                  const approvalBlocked = approvalBlockReason !== null;
                  const approveAction = (
                    <Button size="sm" className="h-8 shrink-0 whitespace-nowrap bg-emerald-600 px-1 text-xs gap-0.5 has-[>svg]:px-1 hover:bg-emerald-700" disabled={r.status !== "Validated" || approvalBlocked || approvingId === r.id || returningId === r.id} onClick={() => handleApprove(r)}>
                      {approvingId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}Approve
                    </Button>
                  );

                  return (
                  <TableRow key={r.id}>
                    <TableCell className="px-2.5 py-2.5 align-middle">{r.name}</TableCell>
                    <TableCell className="whitespace-nowrap px-2.5 py-2.5 align-middle">{r.date}</TableCell>
                    <TableCell className="px-2.5 py-2.5 align-middle text-xs">{r.period}</TableCell>
                    <TableCell className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle tabular-nums">{formatPayrollCurrencyAmount(r.gross, "PHP")}</TableCell>
                    <TableCell className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-red-600 tabular-nums">−{formatPayrollCurrencyAmount(r.deductions, "PHP")}</TableCell>
                    <TableCell className={`whitespace-nowrap px-2.5 py-2.5 text-right align-middle tabular-nums ${getNegativeNumericTextClass(r.netAmountExact ?? r.net)}`}><strong>{formatPayrollCurrencyAmount(r.net, "PHP")}</strong></TableCell>
                    <TableCell className="px-2.5 py-2.5 align-middle text-center">
                      <div className="flex flex-col items-center gap-1 text-center">
                        <Badge className={r.status === "Approved" ? "bg-emerald-100 text-emerald-800" : r.status === "Returned" ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"}>
                          {r.status === "Returned" ? "Awaiting Finance Revalidation" : r.status}
                        </Badge>
                        {r.status === "Returned" && <div className="text-xs text-muted-foreground">Correction must pass Finance again.</div>}
                      </div>
                    </TableCell>
                    <TableCell className="px-2.5 py-2.5 align-middle text-right">
                      <div className="flex items-center justify-end gap-0.5 whitespace-nowrap">
                        <Button size="sm" variant="outline" className="h-8 shrink-0 whitespace-nowrap gap-0.5 px-1 text-xs has-[>svg]:px-1" onClick={() => setView(r)}>
                          <Eye className="h-3.5 w-3.5" />View Slip
                        </Button>
                        <Button size="sm" variant="outline" className="h-8 shrink-0 whitespace-nowrap gap-0.5 border-amber-400 px-1 text-xs text-amber-700 has-[>svg]:px-1 hover:bg-amber-50" disabled={r.status !== "Validated" || approvingId === r.id || returningId === r.id} onClick={() => handleReturn(r)}>
                          {returningId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}Return
                        </Button>
                        {approvalBlocked ? (
                          <UiTooltip>
                            <TooltipTrigger asChild>
                              <span tabIndex={0} className="inline-flex" aria-label={approvalBlockReason ?? "Manager approval is unavailable."}>
                                {approveAction}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="top">{approvalBlockReason}</TooltipContent>
                          </UiTooltip>
                        ) : approveAction}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent className="flex h-[calc(100dvh-2rem)] max-h-[900px] min-h-0 w-[calc(100vw-2rem)] flex-col overflow-hidden p-0 !max-w-[calc(100vw-2rem)] xl:!max-w-[1200px]">
          {view && viewDetails && (
            <>
              <DialogHeader className="shrink-0 border-b border-slate-100 px-5 py-3 pr-12 sm:px-6">
                <ManagerPayrollSlipDetailsHeader slip={viewDetails} />
              </DialogHeader>
              <ManagerPayrollSlipDetails slip={viewDetails} />
              <div className="shrink-0 border-t border-slate-100 px-4 py-3 sm:px-6">
                <div className="flex justify-end">
                  <Button variant="outline" onClick={() => setView(null)}>Close</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!returning} onOpenChange={(o) => { if (!o) { setReturning(null); setReason(""); } }}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[560px]">
          {returning && (
            <>
              <DialogHeader><DialogTitle>Return Payroll — {returning.id}</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Reason for Return <span className="text-red-500">*</span></Label>
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain why this payroll is being returned for correction." />
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                  <Button variant="outline" disabled={!!returningId} onClick={() => { setReturning(null); setReason(""); }}>Cancel</Button>
                  <Button className="bg-red-600 hover:bg-red-700" disabled={!!returningId} onClick={async () => {
                    if (!reason.trim()) { toast.error("Reason is required"); return; }
                    setReturningId(returning.id);
                    try {
                      await onReturn(returning.id, reason);
                      setReturning(null);
                      setReason("");
                    } finally {
                      setReturningId(null);
                    }
                  }}>{returningId ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Confirm Return</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!confirmingNegativeApproval}
        onOpenChange={(open) => {
          if (!open && !approvingId) setConfirmingNegativeApproval(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader className="gap-3 text-left">
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>Approve Negative Payroll?</span>
            </AlertDialogTitle>
            {confirmingNegativeApproval && (
              <div className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 sm:grid-cols-2 sm:gap-4">
                <div className="min-w-0">
                  <p className="text-xs text-slate-500">Payroll Slip No.</p>
                  <p className="break-words text-sm font-medium text-slate-900">{confirmingNegativeApproval.id}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-slate-500">Beneficiary Name</p>
                  <p className="break-words text-sm font-medium text-slate-900">{confirmingNegativeApproval.name}</p>
                </div>
              </div>
            )}
            {confirmingNegativeApproval && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-red-100 bg-red-50 px-3 py-2.5">
                <span className="text-sm font-medium text-red-800">Net Pay</span>
                <span className="font-bold tabular-nums text-red-700">{formatPayrollCurrencyAmount(confirmingNegativeApproval.net, "PHP")}</span>
              </div>
            )}
            <AlertDialogDescription>
              Total deductions exceed gross income. Approval records the payroll calculation without settling outstanding credit balances.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="border-t border-slate-200 pt-4">
            <AlertDialogCancel disabled={!!approvingId}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!!approvingId}
              className="bg-emerald-700 text-white hover:bg-emerald-800"
              onClick={(event) => {
                event.preventDefault();
                void confirmNegativeCalculationApproval();
              }}
            >
              {approvingId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
              Approve for Review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PayrollHistory({ payroll, audit, sortBy, onSortChange, showPageHeader = true }: { payroll: PayrollRow[]; audit: AuditRow[]; sortBy: PayrollSortKey; onSortChange: (sortBy: PayrollSortKey) => void; showPageHeader?: boolean }) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [view, setView] = useState<PayrollRow | null>(null);
  const viewDetails = view ? toManagerPayrollSlipDetailsData(view, audit) : null;

  const filteredPayroll = sortPayrollRows(payroll
    .filter((row) => {
      const query = search.toLowerCase();
      if (query && !`${row.id} ${row.name} ${row.period} ${row.validatedBy} ${row.status}`.toLowerCase().includes(query)) return false;
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      return true;
    }), sortBy);

  return (
    <div className="space-y-4">
      {showPageHeader && (
        <div className="flex items-start justify-between gap-4">
          <div>
          <h1 className="flex items-center gap-2"><History className="h-6 w-6 text-emerald-700" />Payroll History</h1>
          <p className="text-muted-foreground">View all beneficiary payroll records and their current status.</p>
          </div>
          <NotificationBellSlot />
        </div>
      )}

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className={PAYROLL_FILTER_TOOLBAR_CLASS}>
            <Input placeholder="Search payroll slip, beneficiary, period..." className={PAYROLL_FILTER_INPUT_CLASS} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className={PAYROLL_FILTER_SELECT_TRIGGER_CLASS}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="Draft">Draft</SelectItem>
                <SelectItem value="Submitted">Submitted</SelectItem>
                <SelectItem value="Validated">Validated</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
                <SelectItem value="Returned">Returned</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sortBy} onValueChange={(value) => onSortChange(value as PayrollSortKey)}>
              <SelectTrigger className={PAYROLL_FILTER_SELECT_TRIGGER_CLASS}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="date-desc">Newest Date</SelectItem>
                <SelectItem value="date-asc">Oldest Date</SelectItem>
                <SelectItem value="name">Beneficiary A-Z</SelectItem>
                <SelectItem value="net-desc">Highest Net Pay</SelectItem>
                <SelectItem value="net-asc">Lowest Net Pay</SelectItem>
                <SelectItem value="period-desc">Latest Payroll Period</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payroll Slip No.</TableHead>
                <TableHead>Payroll Period</TableHead>
                <TableHead>Beneficiary</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Gross Pay</TableHead>
                <TableHead className="text-right">Deductions</TableHead>
                <TableHead className="text-right">Net Pay</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredPayroll.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center text-muted-foreground">No payroll records match the selected filters.</TableCell>
                </TableRow>
              ) : (
                filteredPayroll.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.id}</TableCell>
                    <TableCell className="text-xs">{row.period}</TableCell>
                    <TableCell>{row.name}</TableCell>
                    <TableCell>{row.date}</TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(row.gross, "PHP")}</TableCell>
                    <TableCell className="text-right text-red-600">−{formatPayrollCurrencyAmount(row.deductions, "PHP")}</TableCell>
                    <TableCell className={`text-right ${getNegativeNumericTextClass(row.netAmountExact ?? row.net)}`}><strong>{formatPayrollCurrencyAmount(row.net, "PHP")}</strong></TableCell>
                    <TableCell><PayrollHistoryBadge status={row.status} calculationReviewOnly={row.calculationApprovalOnly} /></TableCell>
                    <TableCell>
                      <Button size="sm" variant="outline" className="h-8" onClick={() => setView(row)}>
                        <Eye className="h-3.5 w-3.5 mr-1" />View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!view} onOpenChange={(open) => !open && setView(null)}>
        <DialogContent className="flex h-[calc(100dvh-2rem)] max-h-[900px] min-h-0 w-[calc(100vw-2rem)] flex-col overflow-hidden p-0 !max-w-[calc(100vw-2rem)] xl:!max-w-[1200px]">
          {view && viewDetails && (
            <>
              <DialogHeader className="shrink-0 border-b border-slate-100 px-5 py-3 pr-12 sm:px-6">
                <ManagerPayrollSlipDetailsHeader slip={viewDetails} />
              </DialogHeader>
              <ManagerPayrollSlipDetails slip={viewDetails} />
              <div className="shrink-0 border-t border-slate-100 px-4 py-3 sm:px-6">
                <div className="flex justify-end">
                  <Button variant="outline" onClick={() => setView(null)}>Close</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PayrollHistoryBadge({ status, calculationReviewOnly = false }: { status: PayrollRow["status"]; calculationReviewOnly?: boolean }) {
  const map = {
    Draft: "bg-slate-100 text-slate-700",
    Submitted: "bg-violet-100 text-violet-800",
    Validated: "bg-sky-100 text-sky-800",
    Approved: "bg-emerald-100 text-emerald-800",
    Returned: "bg-red-100 text-red-800",
  };
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge className={map[status]}>{status}</Badge>
      {calculationReviewOnly && <Badge className="bg-amber-100 text-amber-900">Calculation only · not settled</Badge>}
    </span>
  );
}

function RestockRequests({ restock, onApprove, onReturn, openRequestId, onNotificationRequestOpened, showPageHeader = true }: { restock: RestockRow[]; onApprove: (id: string) => void | Promise<void>; onReturn: (id: string, reason: string) => void | Promise<void>; openRequestId?: number | null; onNotificationRequestOpened?: () => void; showPageHeader?: boolean }) {
  const [view, setView] = useState<RestockRow | null>(null);
  const [confirmingApproval, setConfirmingApproval] = useState<RestockRow | null>(null);
  const [returning, setReturning] = useState<RestockRow | null>(null);
  const [reason, setReason] = useState("");
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const approvalStockComparison = confirmingApproval
    ? getRestockApprovalStockComparisonLabel(confirmingApproval.currentStockAtRequest, confirmingApproval.liveCurrentStock)
    : null;

  useEffect(() => {
    if (openRequestId == null) return;
    const request = restock.find((item) => item.dbId === openRequestId);
    if (!request) return;
    setView(request);
    onNotificationRequestOpened?.();
  }, [openRequestId, onNotificationRequestOpened, restock]);

  const openApproveConfirmation = (row: RestockRow) => {
    if (row.status !== "Pending Review") {
      toast.message(`${row.id} is already ${row.status.toLowerCase()}.`);
      return;
    }
    setConfirmingApproval(row);
  };

  const handleApprove = async () => {
    if (!confirmingApproval) return;
    const row = confirmingApproval;
    setApprovingId(row.id);
    try {
      await onApprove(row.id);
      setConfirmingApproval(null);
    } catch {
      // The dashboard displays the API error. Leave the dialog open so the
      // user can retry or cancel without losing the request context.
    } finally {
      setApprovingId(null);
    }
  };

  const handleReturn = (row: RestockRow) => {
    if (row.status !== "Pending Review") {
      toast.message(`${row.id} is already ${row.status.toLowerCase()}.`);
      return;
    }
    setReturning(row);
  };

  return (
    <div className="space-y-5">
      {showPageHeader && (
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><PackagePlus className="h-6 w-6 text-emerald-700" />Restock Requests</h1>
          <p className="text-sm text-muted-foreground">Review inventory replenishment requests submitted by the Bookkeeper.</p>
          </div>
          <NotificationBellSlot />
        </div>
      )}

      <Card className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <CardContent className="p-0">
          <Table className="table-fixed min-w-[882px]">
            <colgroup>
              <col className="w-[265px]" />
              <col className="w-[150px]" />
              <col className="w-[110px]" />
              <col className="w-[105px]" />
              <col className="w-[120px]" />
              <col className="w-[132px]" />
            </colgroup>
            <TableHeader>
              <TableRow className="bg-slate-50/80 hover:bg-slate-50/80">
                <TableHead className="h-12 px-4 font-semibold text-slate-700">Requested Material</TableHead>
                <TableHead className="h-12 px-4 font-semibold text-slate-700">Date</TableHead>
                <TableHead className="h-12 px-4 text-right font-semibold text-slate-700">Initial Stock</TableHead>
                <TableHead className="h-12 px-4 text-right font-semibold text-slate-700">Requested Quantity</TableHead>
                <TableHead className="h-12 px-4 text-center font-semibold text-slate-700">Status</TableHead>
                <TableHead className="h-12 px-2 text-center font-semibold text-slate-700">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {restock.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-sm text-muted-foreground">No active restock requests.</TableCell>
                </TableRow>
              ) : restock.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-normal px-4 py-3">
                    <div className="break-words font-medium text-slate-900">{r.item}</div>
                    <div className="break-all text-xs text-muted-foreground">{r.id}</div>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-sm text-slate-600">{r.date}</TableCell>
                  <TableCell className="px-4 py-3 text-right tabular-nums">{r.currentStockAtRequest ?? "N/A"}</TableCell>
                  <TableCell className="px-4 py-3 text-right font-medium tabular-nums">{r.qty.toLocaleString()}</TableCell>
                  <TableCell className="px-4 py-3 text-center"><RestockBadge s={r.status} /></TableCell>
                  <TableCell className="px-2 py-3">
                    <div className="flex items-center justify-center gap-2">
                      <button type="button" title="View" aria-label={`View ${r.id}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-slate-100 text-slate-700 transition-colors hover:bg-slate-200" onClick={() => setView(r)}>
                        <Eye className="h-4 w-4" />
                      </button>
                      <button type="button" title="Approve" aria-label={`Approve ${r.id}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-700 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60" disabled={r.status !== "Pending Review" || approvingId === r.id || returningId === r.id} onClick={() => openApproveConfirmation(r)}>
                        {approvingId === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      </button>
                      <button type="button" title="Decline Request" aria-label={`Decline Request ${r.id}`} className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-red-50 text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60" disabled={r.status !== "Pending Review" || approvingId === r.id || returningId === r.id} onClick={() => handleReturn(r)}>
                        {returningId === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CircleX className="h-4 w-4" />}
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        {view && <RestockDetailsModal
          title="Restock Request Details"
          record={{
            requestId: view.id,
            materialName: view.item,
            category: view.category,
            status: view.status,
            requestedQuantity: view.qty,
            actualQuantityReceived: view.actualQuantityReceived,
            initialStock: view.currentStockAtRequest,
            minimumStock: view.minimumStockAtRequest,
            requestedBy: view.requestedBy,
            dateRequested: view.date,
            priority: view.priority,
            reason: view.reason,
            additionalNotes: view.notes,
            reviewedBy: view.reviewedBy,
            decisionDate: view.reviewedAt ? formatDatabaseDateTime(view.reviewedAt) : view.status === "Completed" ? undefined : view.finalizedAt ? formatDatabaseDateTime(view.finalizedAt) : undefined,
            decisionDateLabel: view.status === "Returned" ? "Date Declined" : view.status === "Cancelled" ? "Date Cancelled" : "Date Approved",
            decisionNotes: view.returnReason,
            deliveryReference: view.deliveryReference,
            deliveryDate: view.deliveryAt ? formatDatabaseDateTime(view.deliveryAt) : undefined,
            deliveryNotes: view.deliveryNotes,
          }}
          onClose={() => setView(null)}
        />}
      </Dialog>

      <Dialog open={!!confirmingApproval} onOpenChange={(open) => !open && !approvingId && setConfirmingApproval(null)}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[560px]">
          {confirmingApproval && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-emerald-800">
                  <CheckCircle2 className="h-5 w-5" />Approve Restock Request
                </DialogTitle>
                <DialogDescription>
                  This confirms manager approval only. Inventory stock will update after the Bookkeeper confirms delivery.
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-md border bg-slate-50 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Request ID" value={confirmingApproval.id} />
                  <Field label="Item" value={confirmingApproval.item} />
                  <div className="grid grid-cols-1 gap-3 rounded-md border border-emerald-100 bg-white p-3 sm:col-span-2 sm:grid-cols-2">
                    <Field label="Current Stock" value={confirmingApproval.liveCurrentStock == null ? "N/A" : confirmingApproval.liveCurrentStock.toLocaleString()} />
                    <Field label="Requested Quantity" value={confirmingApproval.qty.toLocaleString()} />
                  </div>
                  {approvalStockComparison && (
                    <p className="text-xs text-muted-foreground sm:col-span-2">{approvalStockComparison}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button type="button" variant="outline" disabled={approvingId === confirmingApproval.id} onClick={() => setConfirmingApproval(null)}>Cancel</Button>
                <Button type="button" className="bg-emerald-600 hover:bg-emerald-700" disabled={approvingId === confirmingApproval.id} onClick={handleApprove}>
                  {approvingId === confirmingApproval.id && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  {approvingId === confirmingApproval.id ? "Approving..." : "Confirm Approval"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!returning} onOpenChange={(o) => { if (!o) { setReturning(null); setReason(""); } }}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[560px]">
          {returning && (
            <>
              <DialogHeader><DialogTitle className="text-red-700">Decline Restock Request — {returning.id}</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Reason for Decline <span className="text-red-500">*</span></Label>
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain why this request is being declined." />
                </div>
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                  <Button variant="outline" disabled={!!returningId} onClick={() => { setReturning(null); setReason(""); }}>Cancel</Button>
                  <Button className="bg-red-600 hover:bg-red-700" disabled={!!returningId} onClick={async () => {
                    if (!reason.trim()) { toast.error("Reason is required"); return; }
                    setReturningId(returning.id);
                    try {
                      await onReturn(returning.id, reason);
                      setReturning(null);
                      setReason("");
                    } finally {
                      setReturningId(null);
                    }
                  }}>{returningId ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}Decline Request</Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OperationsMonitor() {
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><Activity className="h-6 w-6 text-emerald-700" />Operations Monitor</h1>
          <p className="text-muted-foreground">Quick summary of production, inventory, and payroll operations.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="inline-flex h-10 w-10 rounded-full items-center justify-center bg-emerald-100 text-emerald-700"><TrendingUp className="h-5 w-5" /></div>
            <div className="mt-2 text-2xl">14</div>
            <div className="text-muted-foreground">Boxes Reported</div>
            <div className="text-xs text-emerald-700">↑ 18% vs yesterday</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="inline-flex h-10 w-10 rounded-full items-center justify-center bg-amber-100 text-amber-700"><AlertTriangle className="h-5 w-5" /></div>
            <div className="mt-2 text-2xl">5</div>
            <div className="text-muted-foreground">Low Stock Items</div>
            <div className="text-xs text-amber-700">Needs restock</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="inline-flex h-10 w-10 rounded-full items-center justify-center bg-emerald-100 text-emerald-700"><Wallet className="h-5 w-5" /></div>
            <div className="mt-2 text-2xl">12</div>
            <div className="text-muted-foreground">Pending Approvals</div>
            <div className="text-xs text-emerald-700">₱48,560.00</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Daily Harvest Trend (Last 7 Days)</CardTitle></CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer>
              <BarChart data={HARVEST_7}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="day" /><YAxis /><Tooltip />
                <Bar dataKey="boxes" fill="#10b981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Top Workers (This Month)</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow><TableHead>Rank</TableHead><TableHead>Worker</TableHead><TableHead className="text-right">Output</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {TOP_WORKERS.map((w) => (
                  <TableRow key={w.rank}>
                    <TableCell>{w.rank}</TableCell>
                    <TableCell>{w.name}</TableCell>
                    <TableCell className="text-right">{w.output} boxes</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
              <Button variant="link" className="text-emerald-700">View Full Monitor →</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function canGenerateReports(role: Role) {
  return role === "manager_admin" || role === "finance_officer";
}

function Reports({ user, payroll, restock, users, audit, inventoryItems, productionRecords }: { user: User; payroll: PayrollRow[]; restock: RestockRow[]; users: Account[]; audit: AuditRow[]; inventoryItems: any[]; productionRecords: any[] }) {
  const [selected, setSelected] = useState<{ title: string; desc: string } | null>(null);
  const allowReportGeneration = canGenerateReports(user.role);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [reportTypeFilter, setReportTypeFilter] = useState("all");
  const [reportSort, setReportSort] = useState("newest");
  const approvedPayroll = payroll.filter((row) => row.status === "Approved");
  const approvedPayrollTotal = approvedPayroll.reduce((sum, row) => sum + row.net, 0);
  const activeUsers = users.filter((user) => user.active).length;
  const inactiveUsers = users.length - activeUsers;
  const inventoryCounts = inventoryStatusCounts(inventoryItems, restock);
  const validationRecords = audit.filter((row) => row.module === "Payroll" && row.action === "Validated");
  const approvalRecords = audit.filter((row) => row.action === "Approved");
  const materialCreditRecords: { id: string; type: string; beneficiary: string; date: string; amount: number; status: string }[] = [];
  const selectedReport = selected ? buildManagerReport(selected.title, selected.desc, { payroll, restock, users, audit, inventoryItems, productionRecords, materialCreditRecords }) : null;
  const reportOptions = [
    { title: "Production Report", type: "Production", date: latestDateFrom(productionRecords, ["packing_date", "production_date", "harvest_date", "created_at"]), records: productionRecords.length, status: productionRecords.length ? "Available" : "No Records", desc: "Harvest totals, box counts, and production classifications." },
    { title: "Inventory Report", type: "Inventory", date: latestDateFrom(inventoryItems, ["updated_at", "stock_date", "created_at"]), records: inventoryItems.length, status: inventoryCounts.outOfStock > 0 || inventoryCounts.lowStock > 0 ? "Needs Attention" : "Available", desc: "Stock levels, movements, low-stock, and out-of-stock items." },
    { title: "Payroll Report", type: "Payroll", date: latestDateFrom(payroll, ["date"]), records: payroll.length, status: approvedPayroll.length ? "Available" : "No Approved Payroll", desc: "Payroll totals, deductions, net pay, and approval trends." },
    { title: "Credits / Restock Report", type: "Restock", date: latestDateFrom(restock, ["date"]), records: restock.length, status: restock.some((row) => row.status === "Pending Review") ? "Needs Attention" : "Available", desc: "Material credits, restock requests, and replenishment status." },
    { title: "Validation / Approval Report", type: "Validation", date: latestDateFrom(audit, ["ts"]), records: validationRecords.length + approvalRecords.length, status: validationRecords.length + approvalRecords.length ? "Available" : "No Records", desc: "Finance validation records and manager approval activity." },
    { title: "Financial Summary", type: "Financial", date: latestDateFrom(payroll, ["date"]), records: payroll.length, status: approvedPayrollTotal > 0 ? "Available" : "No Amounts", desc: "Income, expenses, deductions, and operational totals." },
    { title: "Administrative Report", type: "Administrative", date: latestDateFrom([...users, ...audit], ["lastLogin", "createdAt", "ts"]), records: users.length + audit.length, status: activeUsers || inactiveUsers ? "Available" : "No Records", desc: "Users, roles, account status, login activity, and audit records." },
  ];
  const reportTypes = Array.from(new Set(reportOptions.map((report) => report.type)));
  const filteredReports = reportOptions
    .filter((report) => reportTypeFilter === "all" || report.type === reportTypeFilter)
    .filter((report) => !dateFrom || !report.date || report.date >= dateFrom)
    .filter((report) => !dateTo || !report.date || report.date <= dateTo)
    .sort((a, b) => sortReports(a, b, reportSort));

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><FileBarChart2 className="h-6 w-6 text-emerald-700" />Reports</h1>
          <p className="text-muted-foreground">Filter reports by type and date range before previewing or downloading.</p>
        </div>
        <NotificationBellSlot />
      </div>

      {!allowReportGeneration && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="flex items-start gap-3 p-4 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>Only Manager/Admin and Finance Officer accounts can generate reports.</div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Report Filters</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <div className="space-y-1">
            <Label>Date From</Label>
            <DateInput value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Date To</Label>
            <DateInput value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Report Type</Label>
            <Select value={reportTypeFilter} onValueChange={setReportTypeFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Report Types</SelectItem>
                {reportTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Sort By</Label>
            <Select value={reportSort} onValueChange={setReportSort}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest Date</SelectItem>
                <SelectItem value="oldest">Oldest Date</SelectItem>
                <SelectItem value="name">Report Name</SelectItem>
                <SelectItem value="type">Report Type</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button variant="outline" className="w-full" onClick={() => {
              setDateFrom("");
              setDateTo("");
              setReportTypeFilter("all");
              setReportSort("newest");
            }}>Reset Filters</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Available Reports</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Report</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Report Date</TableHead>
                <TableHead className="text-right">Records</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredReports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">No reports match the selected filters.</TableCell>
                </TableRow>
              ) : (
                filteredReports.map((report) => (
                  <TableRow key={`${report.title}-${report.type}`}>
                    <TableCell>
                      <div className="font-medium">{report.title}</div>
                      <div className="text-xs text-muted-foreground">{report.desc}</div>
                    </TableCell>
                    <TableCell><Badge variant="outline">{report.type}</Badge></TableCell>
                    <TableCell>{formatReportDate(report.date)}</TableCell>
                    <TableCell className="text-right">{report.records}</TableCell>
                    <TableCell>
                      <Badge className={report.status === "Needs Attention" ? "bg-amber-100 text-amber-800" : report.status === "Available" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{report.status}</Badge>
                    </TableCell>
                    <TableCell>
                      <Button size="sm" variant="outline" disabled={!allowReportGeneration} onClick={() => allowReportGeneration && setSelected({ title: report.title, desc: report.desc })}>
                        View Report
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="!h-[100dvh] !max-h-[100dvh] !w-screen !max-w-none overflow-hidden rounded-none p-0 sm:!max-w-none">
          {selected && selectedReport && (
            <>
              <DialogHeader className="border-b px-4 py-3 sm:px-6 sm:py-4">
                <DialogTitle className="flex items-center gap-2">
                  <FileBarChart2 className="h-5 w-5 text-emerald-700" />{selectedReport.title}
                </DialogTitle>
              </DialogHeader>
              <div className="flex h-[calc(100dvh-73px)] flex-col overflow-hidden px-4 py-4 sm:px-6">
                <div className="flex min-h-0 flex-1 flex-col space-y-4">
                  <p className="text-sm text-muted-foreground">{selectedReport.desc}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <ReportMetric label="Generated At" value={currentSystemDateTime()} />
                    <ReportMetric label="Records" value={String(selectedReport.rows.length)} />
                    <ReportMetric label={selectedReport.metricLabel} value={selectedReport.metricValue} />
                  </div>
                  <ManagerReportPdfPreview report={selectedReport} />
                  <div className="-mx-4 flex flex-col-reverse gap-2 border-t bg-white px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6 [&>button]:w-full sm:[&>button]:w-auto">
                    <Button variant="outline" onClick={() => setSelected(null)}>Close</Button>
                    <Button variant="outline" disabled={!allowReportGeneration} onClick={() => allowReportGeneration && printManagerReport(selectedReport)}>Print</Button>
                    <Button variant="outline" disabled={!allowReportGeneration} onClick={() => allowReportGeneration && exportReportCsv(selectedReport)}>Export CSV</Button>
                    <Button className="bg-emerald-600 hover:bg-emerald-700" disabled={!allowReportGeneration} onClick={() => allowReportGeneration && exportReportPdf(selectedReport)}>Download PDF</Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ReportMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-slate-50 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`font-semibold text-slate-900 ${getNegativeNumericTextClass(value)}`}>{value}</div>
    </div>
  );
}

function latestDateFrom(records: any[], keys: string[]) {
  const dates = records
    .flatMap((record) => keys.map((key) => String(record?.[key] ?? "").slice(0, 10)))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  return dates.at(-1) ?? "";
}

function sortReports<T extends { title: string; type: string; date: string }>(a: T, b: T, sort: string) {
  if (sort === "oldest") return (a.date || "9999-12-31").localeCompare(b.date || "9999-12-31");
  if (sort === "name") return a.title.localeCompare(b.title);
  if (sort === "type") return a.type.localeCompare(b.type) || a.title.localeCompare(b.title);
  return (b.date || "0000-00-00").localeCompare(a.date || "0000-00-00");
}

function formatReportDate(date: string) {
  return date ? formatSystemDate(date) : "-";
}

function ManagerReportPdfPreview({ report }: { report: ManagerReport }) {
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    const doc = buildManagerReportPdf(report);
    const url = URL.createObjectURL(doc.output("blob"));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [report]);

  return (
    <div className="min-h-0 flex-1 overflow-hidden rounded-md border bg-slate-100">
      {previewUrl ? (
        <iframe
          title={`${report.title} PDF Preview`}
          src={`${previewUrl}#toolbar=1&navpanes=0&zoom=page-width`}
          className="h-full w-full bg-white"
        />
      ) : (
        <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">Preparing PDF preview...</div>
      )}
    </div>
  );
}

interface ManagerReport {
  title: string;
  desc: string;
  metricLabel: string;
  metricValue: string;
  columns: string[];
  rows: string[][];
}

function buildManagerReport(
  title: string,
  desc: string,
  data: { payroll: PayrollRow[]; restock: RestockRow[]; users: Account[]; audit: AuditRow[]; inventoryItems: any[]; productionRecords: any[]; materialCreditRecords: { id: string; type: string; beneficiary: string; date: string; amount: number; status: string }[] },
): ManagerReport {
  if (title === "Production Report") {
    const rows = data.productionRecords.map((record: any) => [
      String(record.record_no ?? record.id ?? "-"),
      String(record.beneficiary_name ?? record.beneficiary ?? "-"),
      String(record.packing_date ?? record.production_date ?? record.harvest_date ?? "-").slice(0, 10),
      String(Number(record.class_a_big_hands ?? 0) + Number(record.class_a_small_hands ?? 0) + Number(record.class_a_cps ?? 0)),
      String(Number(record.class_b_big_hands ?? 0) + Number(record.class_b_small_hands ?? 0) + Number(record.class_b_cps ?? 0)),
      String(Number(record.special_total ?? record.special_product ?? 0)),
    ]);
    return { title, desc, metricLabel: "Production Records", metricValue: String(rows.length), columns: ["Record No.", "Beneficiary", "Date", "Class A", "Class B", "Special"], rows };
  }

  if (title === "Inventory Report") {
    const rows = data.inventoryItems.map((item: any) => [
      String(item.code ?? item.material_id ?? item.item_code ?? item.id ?? "-"),
      String(item.name ?? item.item_name ?? "-"),
      String(item.category ?? "Not specified"),
      `${Number(item.on_hand ?? 0).toLocaleString()} ${item.unit ?? ""}`.trim(),
      String(item.active === false || item.active === 0 ? "Inactive" : Number(item.on_hand ?? 0) <= 0 ? "Out of Stock" : "Available"),
    ]);
    return { title, desc, metricLabel: "Inventory Items", metricValue: String(rows.length), columns: ["Item Code", "Item", "Category", "On Hand", "Status"], rows };
  }

  if (title === "Payroll Report") {
    const calculationOnlyCount = data.payroll.filter((row) => row.calculationApprovalOnly).length;
    const reportDescription = calculationOnlyCount > 0
      ? calculationOnlyCount === 1
        ? `${desc} Includes one calculation-only approval; it records a reviewed calculation, not a financial settlement.`
        : `${desc} Includes ${calculationOnlyCount} calculation-only approvals; they record reviewed calculations, not financial settlements.`
      : desc;
    const rows = data.payroll.map((row) => [row.id, row.name, row.period, managerMoney(row.gross), managerMoney(row.deductions), managerMoney(row.net), row.calculationApprovalOnly ? "Approved — Calculation review only (not settled)" : row.status]);
    return { title, desc: reportDescription, metricLabel: "Net Pay Total", metricValue: managerMoney(data.payroll.reduce((sum, row) => sum + row.net, 0)), columns: ["Slip No.", "Beneficiary", "Period", "Gross", "Deductions", "Net", "Status"], rows };
  }

  if (title === "Credits / Restock Report") {
    const rows = data.restock.map((row) => [row.id, row.item, row.category, String(row.currentStock), String(row.reorder), String(row.qty), row.status]);
    return { title, desc, metricLabel: "Restock Requests", metricValue: String(rows.length), columns: ["Request ID", "Item", "Category", "Current Stock", "Reorder Point", "Requested Qty", "Status"], rows };
  }

  if (title === "Validation / Approval Report") {
    const rows = data.audit
      .filter((row) => row.module === "Payroll" || row.action === "Approved" || row.action === "Returned")
      .map((row) => [formatAuditTimestamp(row.ts), row.user, roleLabel(row.role), row.action, row.module, row.description]);
    return { title, desc, metricLabel: "Activities", metricValue: String(rows.length), columns: ["Timestamp", "User", "Role", "Action", "Module", "Details"], rows };
  }

  if (title === "Financial Summary") {
    const gross = data.payroll.reduce((sum, row) => sum + row.gross, 0);
    const deductions = data.payroll.reduce((sum, row) => sum + row.deductions, 0);
    const net = data.payroll.reduce((sum, row) => sum + row.net, 0);
    const calculationOnlyCount = data.payroll.filter((row) => row.calculationApprovalOnly).length;
    const reportDescription = calculationOnlyCount > 0
      ? calculationOnlyCount === 1
        ? `${desc} Includes one calculation-only approval; the net total is a payroll calculation, not a financial settlement.`
        : `${desc} Includes ${calculationOnlyCount} calculation-only approvals; the net total is a payroll calculation total, not a settlement total.`
      : desc;
    return {
      title,
      desc: reportDescription,
      metricLabel: "Net Total",
      metricValue: managerMoney(net),
      columns: ["Section", "Amount", "Notes"],
      rows: [["Gross Payroll", managerMoney(gross), "Total gross income"], ["Deductions", managerMoney(deductions), "Credits and authorized deductions"], ["Net Payroll", managerMoney(net), "Amount after deductions"]],
    };
  }

  const rows = [
    ["User Accounts", "Names, roles, contacts, account status, and remarks", String(data.users.length), "Available"],
    ["Role Distribution", Object.values(ROLE_LABELS).join(", "), String(Object.keys(ROLE_LABELS).length), "Synced"],
    ["Login History", "Most recent login timestamp per account", String(data.users.filter((user) => user.lastLogin && user.lastLogin !== "-" && user.lastLogin !== "—").length), "Available"],
    ["Audit Records", "Admin account changes and operational activities", String(data.audit.length), "Available"],
  ];
  return { title, desc, metricLabel: "Active / Inactive", metricValue: `${data.users.filter((user) => user.active).length} / ${data.users.filter((user) => !user.active).length}`, columns: ["Report Section", "Coverage", "Records", "Status"], rows };
}

function exportReportCsv(report: ManagerReport) {
  const csvRows = [
    [report.title],
    [report.desc],
    ["Generated At", currentSystemDateTime()],
    [report.metricLabel, report.metricValue],
    [],
    report.columns,
    ...report.rows,
  ];
  const csv = csvRows.map((row) => row.map(csvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function buildManagerReportPdf(report: ManagerReport) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 36;
  const generatedAt = currentSystemDateTime();

  doc.setTextColor(4, 120, 87);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(report.title, margin, 42);

  doc.setDrawColor(5, 150, 105);
  doc.setLineWidth(1.5);
  doc.line(margin, 56, pageWidth - margin, 56);

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  const descLines = doc.splitTextToSize(report.desc, pageWidth - (margin * 2));
  doc.text(descLines, margin, 76);

  const metaTop = 98;
  const boxGap = 10;
  const boxWidth = (pageWidth - (margin * 2) - (boxGap * 2)) / 3;
  drawPdfMetaBox(doc, margin, metaTop, boxWidth, "Generated At", generatedAt);
  drawPdfMetaBox(doc, margin + boxWidth + boxGap, metaTop, boxWidth, report.metricLabel, report.metricValue);
  drawPdfMetaBox(doc, margin + (boxWidth + boxGap) * 2, metaTop, boxWidth, "Records", String(report.rows.length));

  autoTable(doc, {
    startY: metaTop + 58,
    head: [report.columns],
    body: report.rows.length ? report.rows : [["No records are available for this report.", ...Array(Math.max(0, report.columns.length - 1)).fill("")]],
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 6,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.4,
      valign: "top",
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: "bold",
      lineColor: [226, 232, 240],
    },
    alternateRowStyles: {
      fillColor: [252, 253, 255],
    },
    margin: { left: margin, right: margin },
    didParseCell: ({ section, cell }) => {
      if (section === "body" && getNumericValueTone(String(cell.raw ?? "")) === "negative") {
        cell.styles.textColor = [185, 28, 28];
      }
    },
    didDrawPage: () => {
      const pageNumber = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(`DARBCO Agri Workflow - ${report.title}`, margin, doc.internal.pageSize.getHeight() - 18);
      doc.text(`Page ${pageNumber}`, pageWidth - margin - 32, doc.internal.pageSize.getHeight() - 18);
    },
  });

  return doc;
}

function exportReportPdf(report: ManagerReport) {
  buildManagerReportPdf(report).save(`${reportFileName(report)}.pdf`);
}

function printManagerReport(report: ManagerReport) {
  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) return;
  const headers = report.columns.map((column) => `<th>${htmlCell(column)}</th>`).join("");
  const rows = report.rows.length
    ? report.rows.map((row) => `<tr>${row.map((cell) => `<td${getNumericValueTone(cell) === "negative" ? ' class="negative-value"' : ""}>${htmlCell(cell)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${report.columns.length}" class="empty">No records are available for this report.</td></tr>`;

  printWindow.document.write(`<!doctype html><html><head><title>${htmlCell(report.title)}</title><style>
    body{font-family:Arial,sans-serif;color:#0f172a;margin:28px}
    h1{color:#047857;font-size:22px;margin:0 0 6px}
    .header{border-bottom:2px solid #059669;margin-bottom:18px;padding-bottom:12px}
    .desc{color:#475569;margin:0}.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0}
    .box{border:1px solid #dbe4ee;border-radius:6px;padding:10px}.label{color:#64748b;font-size:11px;text-transform:uppercase}
    table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px solid #e2e8f0;padding:8px;text-align:left;vertical-align:top}.negative-value{color:#b91c1c}
    th{background:#f8fafc}.empty{text-align:center;color:#64748b;padding:24px}@page{margin:18mm}
  </style></head><body><div class="header"><h1>${htmlCell(report.title)}</h1><p class="desc">${htmlCell(report.desc)}</p></div>
  <div class="meta"><div class="box"><div class="label">Generated At</div><div>${htmlCell(currentSystemDateTime())}</div></div><div class="box"><div class="label">${htmlCell(report.metricLabel)}</div><div class="${getNumericValueTone(report.metricValue) === "negative" ? "negative-value" : ""}">${htmlCell(report.metricValue)}</div></div><div class="box"><div class="label">Records</div><div>${report.rows.length}</div></div></div>
  <table><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
  printWindow.close();
}

function managerMoney(value: number) {
  return formatPayrollCurrencyAmount(value, "PHP");
}

function drawPdfMetaBox(doc: jsPDF, x: number, y: number, width: number, label: string, value: string) {
  doc.setDrawColor(219, 228, 238);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(x, y, width, 42, 5, 5, "FD");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(label.toUpperCase(), x + 10, y + 15);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  if (getNumericValueTone(value) === "negative") {
    doc.setTextColor(185, 28, 28);
  } else {
    doc.setTextColor(15, 23, 42);
  }
  doc.text(doc.splitTextToSize(value, width - 20), x + 10, y + 30);
}

function csvCell(value: string) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function htmlCell(value: string) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function reportFileName(report: ManagerReport) {
  return report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function AuditHistory({ audit, pendingAuditId, onAuditOpened }: {
  audit: AuditRow[];
  pendingAuditId: string | null;
  onAuditOpened: () => void;
}) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [viewing, setViewing] = useState<{ row: AuditRow; activityId: string } | null>(null);

  useEffect(() => {
    if (!pendingAuditId) return;

    const row = audit.find((entry) => entry.id === pendingAuditId && entry.module === "Inventory" && entry.action === "Updated");
    if (!row) return;

    setViewing({ row, activityId: row.id || pendingAuditId });
    onAuditOpened();
  }, [audit, pendingAuditId, onAuditOpened]);

  const filtered = useMemo(() => audit.filter((a) => {
    const query = search.toLowerCase();
    if (query && !`${a.user} ${roleLabel(a.role)} ${a.affectedRecord || ""} ${a.description} ${a.remarks || ""}`.toLowerCase().includes(query)) return false;
    if (roleFilter !== "all" && (a.role || "") !== roleFilter) return false;
    if (moduleFilter !== "all" && a.module !== moduleFilter) return false;
    if (actionFilter !== "all" && a.action !== actionFilter) return false;
    const date = auditDateKey(a.ts);
    if (fromDate && date < fromDate) return false;
    if (toDate && date > toDate) return false;
    return true;
  }), [audit, search, roleFilter, moduleFilter, actionFilter, fromDate, toDate]);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="flex items-center gap-2"><History className="h-6 w-6 text-emerald-700" />Audit History</h1>
          <p className="text-muted-foreground">Important user actions across the system.</p>
        </div>
        <div className="grid w-full gap-2 sm:grid-cols-2 lg:w-auto lg:grid-cols-none lg:flex lg:flex-wrap">
          <Input placeholder="Search audit records..." className="h-9 w-full lg:w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select value={roleFilter} onValueChange={setRoleFilter}>
            <SelectTrigger className="h-9 w-full lg:w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Roles</SelectItem>
              {Object.entries(ROLE_LABELS).map(([role, label]) => (
                <SelectItem key={role} value={role}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={moduleFilter} onValueChange={setModuleFilter}>
            <SelectTrigger className="h-9 w-full lg:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Modules</SelectItem>
              <SelectItem value="Payroll">Payroll</SelectItem>
              <SelectItem value="Inventory">Inventory</SelectItem>
              <SelectItem value="Production">Production</SelectItem>
              <SelectItem value="Users">Users</SelectItem>
            </SelectContent>
          </Select>
          <Select value={actionFilter} onValueChange={setActionFilter}>
            <SelectTrigger className="h-9 w-full lg:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Actions</SelectItem>
              <SelectItem value="Submitted">Submitted</SelectItem>
              <SelectItem value="Validated">Validated</SelectItem>
              <SelectItem value="Approved">Approved</SelectItem>
              <SelectItem value="Returned">Returned</SelectItem>
              <SelectItem value="Created">Created</SelectItem>
              <SelectItem value="Updated">Updated</SelectItem>
              <SelectItem value="Activated">Activated</SelectItem>
              <SelectItem value="Deactivated">Deactivated</SelectItem>
              <SelectItem value="Deleted">Deleted</SelectItem>
            </SelectContent>
          </Select>
          <div className="relative w-full lg:w-40">
            <Label className="absolute -top-5 left-0 text-xs text-muted-foreground">From Date</Label>
            <DateInput className="w-full" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div className="relative w-full lg:w-40">
            <Label className="absolute -top-5 left-0 text-xs text-muted-foreground">To Date</Label>
            <DateInput className="w-full" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
        </div>
        <NotificationBellSlot />
      </div>

      <Card>
        <CardContent className="p-4">
          <Table className="!min-w-0 table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[82px]">Activity ID</TableHead><TableHead className="w-[126px]">Timestamp</TableHead><TableHead className="w-[112px]">User</TableHead>
                <TableHead className="w-[120px]">Role</TableHead><TableHead className="w-[92px]">Action</TableHead><TableHead className="w-[90px]">Module</TableHead>
                <TableHead className="w-[190px]">Affected Record</TableHead><TableHead>Remarks</TableHead><TableHead className="w-[96px]">Status</TableHead><TableHead className="w-[76px] text-center">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((a, i) => (
                <TableRow key={i}>
                  <TableCell className="overflow-hidden text-xs">{a.id || `AUD-${i + 1}`}</TableCell>
                  <TableCell className="overflow-hidden text-xs">{formatAuditTimestamp(a.ts)}</TableCell>
                  <TableCell className="overflow-hidden">
                    <div className="truncate" title={a.user}>{a.user}</div>
                  </TableCell>
                  <TableCell className="overflow-hidden text-xs">
                    <div className="truncate" title={roleLabel(a.role) || "-"}>{roleLabel(a.role) || "-"}</div>
                  </TableCell>
                  <TableCell className="overflow-hidden"><Badge variant="outline">{a.action}</Badge></TableCell>
                  <TableCell className="overflow-hidden">
                    <div className="truncate" title={a.module}>{a.module}</div>
                  </TableCell>
                  <TableCell className="overflow-hidden text-xs">
                    <div className="truncate" title={a.affectedRecord || a.description}>{a.affectedRecord || a.description}</div>
                  </TableCell>
                  <TableCell className="overflow-hidden">
                    <div className="truncate" title={a.remarks || a.description}>{a.remarks || a.description}</div>
                  </TableCell>
                  <TableCell className="overflow-hidden"><Badge className={a.status === "Completed" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}>{a.status}</Badge></TableCell>
                  <TableCell className="overflow-hidden text-center">
                    <Button variant="outline" size="icon" className="h-8 w-8" title="View full details" aria-label="View full details" onClick={() => setViewing({ row: a, activityId: a.id || `AUD-${i + 1}` })}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] overflow-hidden p-0 sm:!max-w-[900px]">
          {viewing && (
            <div className="max-h-[88vh] overflow-y-auto bg-slate-50">
              <div className="border-b bg-gradient-to-r from-emerald-700 via-emerald-600 to-teal-600 px-6 py-5 text-white">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-xl text-white">
                    <Eye className="h-5 w-5" /> Full Audit Details
                  </DialogTitle>
                </DialogHeader>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge className="bg-white/95 text-emerald-800 hover:bg-white">{viewing.activityId}</Badge>
                  <Badge className="bg-white/15 text-white ring-1 ring-white/30 hover:bg-white/15">{viewing.row.action}</Badge>
                  <Badge className="bg-white/15 text-white ring-1 ring-white/30 hover:bg-white/15">{viewing.row.module}</Badge>
                  <Badge className={viewing.row.status === "Completed" ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-100" : "bg-red-100 text-red-800 hover:bg-red-100"}>
                    {viewing.row.status}
                  </Badge>
                </div>
              </div>

              <div className="space-y-5 p-6 text-sm">
                <div className="rounded-lg border bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-3 border-b pb-3">
                    <div>
                      <div className="text-base font-semibold text-slate-900">Audit Summary</div>
                      <div className="text-xs text-muted-foreground">Recorded system activity and responsible user.</div>
                    </div>
                    <div className="text-right text-xs text-muted-foreground">{formatAuditTimestamp(viewing.row.ts)}</div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <AuditDetail label="Activity ID" value={viewing.activityId} />
                    <AuditDetail label="Timestamp" value={formatAuditTimestamp(viewing.row.ts)} />
                    <AuditDetail label="User" value={viewing.row.user || "-"} />
                    <AuditDetail label="Role" value={roleLabel(viewing.row.role) || "-"} />
                    <AuditDetail label="Action" value={viewing.row.action} />
                    <AuditDetail label="Module" value={viewing.row.module} />
                    <AuditDetail label="Status" value={viewing.row.status} />
                  </div>
                </div>

                <AuditSection title="Affected Record" subtitle="Complete record or field changes captured by the system.">
                  <AuditLongDetail value={viewing.row.affectedRecord || viewing.row.description || "-"} />
                </AuditSection>

                <AuditSection title="Remarks" subtitle="Notes saved together with this audit event.">
                  <AuditLongDetail value={viewing.row.remarks || viewing.row.description || "-"} />
                </AuditSection>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AuditDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-slate-50 px-3 py-2">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 break-words font-medium">{value}</div>
    </div>
  );
}

function AuditSection({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border bg-white shadow-sm">
      <div className="border-b bg-white px-4 py-3">
        <div className="font-semibold text-emerald-700">{title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function AuditLongDetail({ value }: { value: string }) {
  const inventoryAudit = parseInventoryItemAudit(value);
  const productionAudit = parseProductionAudit(value);

  if (inventoryAudit) {
    return (
      <div className="space-y-3">
        <p className="font-medium text-slate-900">Updated inventory item {inventoryAudit.itemName}.</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <AuditFieldGroup title="Previous Item Details" values={inventoryAudit.previous} />
          <AuditFieldGroup title="Updated Item Details" values={inventoryAudit.updated} />
        </div>
        <AuditReason value={inventoryAudit.reason} />
      </div>
    );
  }

  if (productionAudit) {
    return (
      <div className="space-y-3">
        <AuditDetail label="Production Record ID" value={productionAudit.recordId} />
        {productionAudit.changes.length > 0 ? (
          <div className="rounded-md border bg-white p-3">
            <div className="mb-2 font-medium text-emerald-700">Changed Production Fields</div>
            <div className="overflow-hidden rounded-md border">
              <div className="grid grid-cols-[1.4fr_1fr_1fr] bg-slate-50 text-xs font-medium text-muted-foreground">
                <div className="px-3 py-2">Field Changed</div>
                <div className="px-3 py-2">Previous Value</div>
                <div className="px-3 py-2">Updated Value</div>
              </div>
              {productionAudit.changes.map((change, index) => (
                <div key={`${change.field}-${index}`} className="grid grid-cols-[1.4fr_1fr_1fr] border-t text-sm">
                  <div className="break-words px-3 py-2 font-medium">{change.field}</div>
                  <div className="break-words px-3 py-2">{change.previous}</div>
                  <div className="break-words px-3 py-2">{change.updated}</div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <AuditDetail label="Changed Production Fields" value="No field value changed" />
        )}
        <AuditReason value={productionAudit.reason} />
      </div>
    );
  }

  return <p className="whitespace-pre-wrap break-words leading-relaxed">{value}</p>;
}

function AuditReason({ value }: { value: string }) {
  return (
    <div className="rounded-md border bg-white px-3 py-2">
      <div className="text-xs font-medium text-muted-foreground">Reason for Editing</div>
      <div className="mt-1 break-words">{value || "-"}</div>
    </div>
  );
}

function AuditFieldGroup({ title, values }: { title: string; values: Record<string, unknown> }) {
  const fields = [
    ["material_id", "Material ID"],
    ["name", "Item Name"],
    ["category", "Category"],
    ["unit", "Unit"],
    ["on_hand", "On-Hand Stock"],
    ["minimum_stock", "Minimum Stock"],
    ["unit_cost", "Unit Cost"],
    ["supplier", "Supplier"],
    ["stock_date", "Stock Date"],
    ["expiry_date", "Expiration Date"],
  ];

  return (
    <div className="rounded-md border bg-white p-3">
      <div className="mb-2 font-medium text-emerald-700">{title}</div>
      <div className="space-y-2">
        {fields.map(([key, label]) => (
          <div key={key} className="grid grid-cols-[128px_1fr] gap-2 border-b pb-2 last:border-b-0 last:pb-0">
            <div className="text-xs font-medium text-muted-foreground">{label}</div>
            <div className="break-words text-sm">{formatAuditFieldValue(values[key])}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function parseInventoryItemAudit(value: string): { itemName: string; previous: Record<string, unknown>; updated: Record<string, unknown>; reason: string } | null {
  const match = value.match(/^Updated inventory item (.*?)\. Previous item details: (\{.*?\})\. Updated item details: (\{.*?\})\. Reason for editing: (.*)$/s);
  if (!match) return null;

  try {
    return {
      itemName: match[1] || "-",
      previous: JSON.parse(match[2]),
      updated: JSON.parse(match[3]),
      reason: match[4] || "-",
    };
  } catch {
    return null;
  }
}

function parseProductionAudit(value: string): { recordId: string; changes: Array<{ field: string; previous: string; updated: string }>; reason: string } | null {
  const match = value.match(/^Production record #([^;]+); (.*?); Reason for editing: (.*)$/s);
  if (!match) return null;

  const details = match[2] || "";
  const changes = details === "No field value changed"
    ? []
    : details.split(" | ").map((entry) => {
      const change = entry.match(/^Field changed: (.*?); Previous value: (.*?); Updated value: (.*)$/s);
      return change ? { field: change[1] || "-", previous: change[2] || "-", updated: change[3] || "-" } : null;
    }).filter((entry): entry is { field: string; previous: string; updated: string } => Boolean(entry));

  return {
    recordId: `#${match[1]}`,
    changes,
    reason: match[3] || "-",
  };
}

function formatAuditFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

function UserManagement({ users, setUsers, setAudit, adminId, adminName }: {
  users: Account[];
  setUsers: React.Dispatch<React.SetStateAction<Account[]>>;
  setAudit: React.Dispatch<React.SetStateAction<AuditRow[]>>;
  adminId: string;
  adminName: string;
}) {
  const emptyForm = { name: "", email: "", username: "", password: "", role: "production_clerk" as Role, contact: "", remarks: "", active: true };
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<Account | null>(null);
  const [saving, setSaving] = useState(false);

  const filteredUsers = users.filter((account) => {
    const query = search.toLowerCase();
    if (query && !`${account.name} ${account.email} ${account.username} ${roleLabel(account.role)} ${account.contact || ""}`.toLowerCase().includes(query)) return false;
    if (roleFilter !== "all" && account.role !== roleFilter) return false;
    if (statusFilter !== "all" && String(account.active) !== statusFilter) return false;
    return true;
  });

  const recordUserAudit = (action: AuditRow["action"], account: Account, remarks: string) => {
    setAudit((current) => [{
      id: `AUD-${Date.now()}`,
      ts: now(),
      user: adminName,
      role: "manager_admin",
      action,
      module: "Users",
      affectedRecord: account.id,
      description: `${action} user account ${account.name}`,
      remarks,
      status: "Completed",
    }, ...current]);
  };

  const submitNewUser = async () => {
    if (!form.name.trim() || !form.email.trim() || !form.username.trim() || !form.password.trim()) {
      toast.error("Name, email, username, and temporary password are required.");
      return;
    }
    if (saving) return;
    setSaving(true);

    try {
      const saved = mapAccount(await createUserAccount({
        name: form.name.trim(),
        email: form.email.trim(),
        username: form.username.trim(),
        password: form.password,
        role: form.role,
        active: form.active,
        contact: form.contact.trim(),
        remarks: form.remarks.trim(),
        admin_id: Number(adminId) || undefined,
        admin_name: adminName,
      }));
      setUsers((current) => [saved, ...current]);
      recordUserAudit("Created", saved, form.remarks || "New account created.");
      setForm(emptyForm);
      toast.success("User account created");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to create user account.");
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    if (!editing?.name.trim() || !editing.email.trim() || !editing.username.trim()) {
      toast.error("Name, email, and username are required.");
      return;
    }
    if (saving || !editing) return;
    setSaving(true);

    try {
      const saved = mapAccount(await updateUserAccount(editing.id, {
        name: editing.name.trim(),
        email: editing.email.trim(),
        username: editing.username.trim(),
        role: editing.role,
        active: editing.active,
        contact: editing.contact?.trim() || "",
        remarks: editing.remarks?.trim() || "Account details updated.",
        admin_id: Number(adminId) || undefined,
        admin_name: adminName,
      }));
      setUsers((current) => current.map((account) => account.id === saved.id ? saved : account));
      recordUserAudit("Updated", saved, editing.remarks || "Account details updated.");
      setEditing(null);
      toast.success("User account updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update user account.");
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (account: Account) => {
    if (saving) return;
    const next = !account.active;
    setSaving(true);

    try {
      const saved = mapAccount(await updateUserAccountStatus(account.id, {
        active: next,
        admin_id: Number(adminId) || undefined,
        admin_name: adminName,
        remarks: next ? "Account activated." : "Account deactivated.",
      }));
      setUsers((current) => current.map((item) => item.id === saved.id ? saved : item));
      recordUserAudit(next ? "Activated" : "Deactivated", saved, next ? "Account activated." : "Account deactivated.");
      toast.success(`Account ${next ? "activated" : "deactivated"}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update account status.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><Users className="h-6 w-6 text-emerald-700" />User Management</h1>
          <p className="text-muted-foreground">Create and maintain system user accounts.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><Plus className="h-4 w-4 text-emerald-700" />Add User Account</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1"><Label>Full Name</Label><Input autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1"><Label>Email Address</Label><Input type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="space-y-1"><Label>Username</Label><Input autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
            <div className="space-y-1"><Label>Temporary Password</Label><Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
            <div className="space-y-1">
              <Label>Role</Label>
              <Select value={form.role} onValueChange={(value) => setForm({ ...form, role: normalizeRole(value) })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(ROLE_LABELS).map(([role, label]) => <SelectItem key={role} value={role}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Contact Number</Label><Input autoComplete="tel" value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></div>
            <div className="space-y-1">
              <Label>Status</Label>
              <Select value={form.active ? "active" : "inactive"} onValueChange={(value) => setForm({ ...form, active: value === "active" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Remarks</Label><Input autoComplete="off" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            <div className="md:col-span-2 xl:col-span-4 flex justify-end">
              <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={submitNewUser} disabled={saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Save User
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_180px_150px]">
            <Input placeholder="Search users..." value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select value={roleFilter} onValueChange={setRoleFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Roles</SelectItem>
                {Object.entries(ROLE_LABELS).map(([role, label]) => <SelectItem key={role} value={role}>{label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All Status</SelectItem><SelectItem value="true">Active</SelectItem><SelectItem value="false">Inactive</SelectItem></SelectContent>
            </Select>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead><TableHead>Username</TableHead><TableHead>Role</TableHead>
                <TableHead>Contact</TableHead><TableHead>Status</TableHead><TableHead>Last Login</TableHead><TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.map((account) => (
                <TableRow key={account.id}>
                  <TableCell><div className="font-medium">{account.name}</div><div className="text-xs text-muted-foreground">{account.email}</div></TableCell>
                  <TableCell>{account.username || "-"}</TableCell>
                  <TableCell>{roleLabel(account.role)}</TableCell>
                  <TableCell>{account.contact || "-"}</TableCell>
                  <TableCell><Badge className={account.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{account.active ? "Active" : "Inactive"}</Badge></TableCell>
                  <TableCell className="text-xs">{account.lastLogin || "-"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="outline" size="icon" className="h-8 w-8" onClick={() => setEditing(account)} title="Edit"><Edit className="h-3.5 w-3.5" /></Button>
                      <Button variant="outline" size="icon" className={`h-8 w-8 ${account.active ? "border-red-200 text-red-700 hover:bg-red-50" : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"}`} onClick={() => toggleStatus(account)} title={account.active ? "Deactivate" : "Activate"}>
                        <Power className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {filteredUsers.length === 0 && <div className="rounded-md border bg-slate-50 p-4 text-center text-sm text-muted-foreground">No user accounts found.</div>}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[640px]">
          {editing && (
            <div className="space-y-4">
              <DialogHeader><DialogTitle className="flex items-center gap-2 text-emerald-700"><Edit className="h-5 w-5" />Edit User Account</DialogTitle></DialogHeader>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1"><Label>Full Name</Label><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></div>
                <div className="space-y-1"><Label>Email Address</Label><Input type="email" value={editing.email} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></div>
                <div className="space-y-1"><Label>Username</Label><Input value={editing.username} onChange={(e) => setEditing({ ...editing, username: e.target.value })} /></div>
                <div className="space-y-1">
                  <Label>Role</Label>
                  <Select value={editing.role} onValueChange={(value) => setEditing({ ...editing, role: normalizeRole(value) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(ROLE_LABELS).map(([role, label]) => <SelectItem key={role} value={role}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1"><Label>Contact Number</Label><Input value={editing.contact || ""} onChange={(e) => setEditing({ ...editing, contact: e.target.value })} /></div>
                <div className="space-y-1">
                  <Label>Status</Label>
                  <Select value={editing.active ? "active" : "inactive"} onValueChange={(value) => setEditing({ ...editing, active: value === "active" })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 md:col-span-2"><Label>Remarks</Label><Textarea value={editing.remarks || ""} onChange={(e) => setEditing({ ...editing, remarks: e.target.value })} /></div>
              </div>
              <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end">
                <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveEdit} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save Changes
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function newMasterRecordRegistrationEntry(): MasterRecordRegistrationEntry {
  return createRegistrationEntry(`registration-${Date.now()}-${Math.random().toString(36).slice(2)}`);
}

function BeneficiaryHarvesterManagement({ beneficiaries, setBeneficiaries, setAudit, adminId, adminName }: {
  beneficiaries: MasterBeneficiary[];
  setBeneficiaries: React.Dispatch<React.SetStateAction<MasterBeneficiary[]>>;
  setAudit: React.Dispatch<React.SetStateAction<AuditRow[]>>;
  adminId: string;
  adminName: string;
}) {
  const [tab, setTab] = useState<"beneficiaries" | "harvesters">("beneficiaries");
  const [search, setSearch] = useState("");
  const [entriesPerPage, setEntriesPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [harvesterRecords, setHarvesterRecords] = useState<HarvesterMasterRecord[]>([]);
  const [harvesterRecordsLoading, setHarvesterRecordsLoading] = useState(true);
  const [harvesterRecordsError, setHarvesterRecordsError] = useState("");
  const [editingBeneficiary, setEditingBeneficiary] = useState<MasterBeneficiary | null>(null);
  const [beneficiaryEditBaseline, setBeneficiaryEditBaseline] = useState<MasterBeneficiary | null>(null);
  const [beneficiaryNameEditOpen, setBeneficiaryNameEditOpen] = useState(false);
  const [replaceBeneficiaryFullMiddleName, setReplaceBeneficiaryFullMiddleName] = useState(false);
  const [beneficiaryEditNameErrors, setBeneficiaryEditNameErrors] = useState<NameEditErrors>({});
  const [editingHarvester, setEditingHarvester] = useState<HarvesterMasterRecord | null>(null);
  const [harvesterNameEditOpen, setHarvesterNameEditOpen] = useState(false);
  const [harvesterEditNameErrors, setHarvesterEditNameErrors] = useState<NameEditErrors>({});
  const [statusTarget, setStatusTarget] = useState<MasterBeneficiary | null>(null);
  const [registrationKind, setRegistrationKind] = useState<MasterRecordRegistrationKind | null>(null);
  const [registrationEntries, setRegistrationEntries] = useState<MasterRecordRegistrationEntry[]>([]);
  const [registrationErrors, setRegistrationErrors] = useState<MasterRecordRegistrationErrors>({});
  const [registrationGeneralError, setRegistrationGeneralError] = useState("");
  const [registrationSaving, setRegistrationSaving] = useState(false);
  const [harvesterEditForm, setHarvesterEditForm] = useState({ code: "", firstName: "", middleName: "", lastName: "", manualNameReviewConfirmed: false, replaceFullMiddleName: false, contact: "", address: "", active: true });
  const [harvesterEditCodeError, setHarvesterEditCodeError] = useState("");
  const isLegacyBeneficiary = Boolean(beneficiaryEditBaseline && isLegacyNameRecord(beneficiaryEditBaseline));
  const isLegacyBeneficiaryConversion = Boolean(beneficiaryNameEditOpen && editingBeneficiary && beneficiaryEditBaseline && isLegacyBeneficiary
    && !areNamePartsUnchanged(editingBeneficiary, beneficiaryEditBaseline));
  const isLegacyHarvester = Boolean(editingHarvester && isLegacyNameRecord(editingHarvester));
  const isLegacyHarvesterConversion = Boolean(harvesterNameEditOpen && editingHarvester && isLegacyHarvester
    && !areNamePartsUnchanged(harvesterEditForm, editingHarvester));
  const masterRecordFieldClass = "focus-visible:border-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-700/30";

  useEffect(() => {
    let isMounted = true;
    setHarvesterRecordsLoading(true);
    fetchHarvesterMasterRecords()
      .then((records) => {
        if (isMounted) {
          setHarvesterRecords(records.map(mapHarvesterMasterRecord));
          setHarvesterRecordsError("");
        }
      })
      .catch((error: unknown) => {
        if (isMounted) {
          setHarvesterRecordsError(error instanceof Error ? error.message : "Unable to load Harvester master records.");
        }
      })
      .finally(() => {
        if (isMounted) {
          setHarvesterRecordsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  const updateBeneficiaryNamePart = (field: "firstName" | "middleName" | "lastName", value: string) => {
    if (!editingBeneficiary) return;

    setEditingBeneficiary({
      ...editingBeneficiary,
      [field]: value,
      ...(isLegacyBeneficiary ? { manualNameReviewConfirmed: false } : {}),
    });
    setBeneficiaryEditNameErrors({});
  };

  const updateHarvesterNamePart = (field: "firstName" | "middleName" | "lastName", value: string) => {
    setHarvesterEditForm((current) => ({
      ...current,
      [field]: value,
      ...(isLegacyHarvester ? { manualNameReviewConfirmed: false } : {}),
    }));
    setHarvesterEditNameErrors({});
  };

  const recordManagementAudit = (action: AuditRow["action"], module: string, affectedRecord: string, description: string, remarks?: string) => {
    setAudit((current) => [{
      id: `AUD-${Date.now()}`,
      ts: now(),
      user: adminName,
      role: "manager_admin",
      action,
      module,
      affectedRecord,
      description,
      remarks,
      status: "Completed",
    }, ...current]);
  };

  const filteredBeneficiaries = beneficiaries.filter((beneficiary) => {
    const query = search.toLowerCase();
    return !query || `${beneficiary.code} ${beneficiary.name} ${displayRegisteredName(beneficiary)} ${beneficiary.contact} ${beneficiary.address}`.toLowerCase().includes(query);
  });

  const filteredHarvesters = harvesterRecords.filter((harvester) => {
    const query = search.toLowerCase();
    return !query || `${harvester.code} ${harvester.name} ${displayRegisteredName(harvester)} ${harvester.contact} ${harvester.address}`.toLowerCase().includes(query);
  });

  const filteredEntryCount = tab === "beneficiaries" ? filteredBeneficiaries.length : filteredHarvesters.length;
  const totalEntryCount = tab === "beneficiaries" ? beneficiaries.length : harvesterRecords.length;
  const pageCount = Math.max(1, Math.ceil(filteredEntryCount / entriesPerPage));
  const visiblePage = Math.min(currentPage, pageCount);
  const firstVisibleIndex = filteredEntryCount === 0 ? 0 : (visiblePage - 1) * entriesPerPage;
  const lastVisibleIndex = Math.min(firstVisibleIndex + entriesPerPage, filteredEntryCount);
  const paginatedBeneficiaries = filteredBeneficiaries.slice(firstVisibleIndex, lastVisibleIndex);
  const paginatedHarvesters = filteredHarvesters.slice(firstVisibleIndex, lastVisibleIndex);

  useEffect(() => {
    if (currentPage > pageCount) {
      setCurrentPage(pageCount);
    }
  }, [currentPage, pageCount]);

  const openBeneficiaryEdit = (beneficiary: MasterBeneficiary) => {
    setEditingBeneficiary({ ...beneficiary, manualNameReviewConfirmed: false });
    setBeneficiaryEditBaseline(beneficiary);
    setBeneficiaryNameEditOpen(false);
    setReplaceBeneficiaryFullMiddleName(false);
    setBeneficiaryEditNameErrors({});
  };

  const cancelBeneficiaryNameEdit = () => {
    if (beneficiaryEditBaseline) {
      setEditingBeneficiary((current) => current ? {
        ...current,
        firstName: beneficiaryEditBaseline.firstName,
        middleName: beneficiaryEditBaseline.middleName ?? null,
        lastName: beneficiaryEditBaseline.lastName,
        manualNameReviewConfirmed: false,
      } : current);
    }
    setBeneficiaryNameEditOpen(false);
    setReplaceBeneficiaryFullMiddleName(false);
    setBeneficiaryEditNameErrors({});
  };

  const openRegistrationModal = (kind: MasterRecordRegistrationKind) => {
    setRegistrationKind(kind);
    setRegistrationEntries([newMasterRecordRegistrationEntry()]);
    setRegistrationErrors({});
    setRegistrationGeneralError("");
  };

  const registrationHasUnsavedChanges = hasMasterRecordRegistrationChanges(registrationEntries);

  const closeRegistrationModal = (force = false) => {
    if (registrationSaving && !force) return;
    if (!force && registrationHasUnsavedChanges && !window.confirm("Discard the unsaved registration entries?")) return;

    setRegistrationKind(null);
    setRegistrationEntries([]);
    setRegistrationErrors({});
    setRegistrationGeneralError("");
  };

  const updateRegistrationEntry = (entryKey: string, field: keyof Omit<MasterRecordRegistrationEntry, "key">, value: string | boolean) => {
    setRegistrationEntries((current) => current.map((entry) => entry.key === entryKey ? { ...entry, [field]: value } : entry));
    setRegistrationErrors({});
    setRegistrationGeneralError("");
  };

  const validateRegistrationEntries = () => validateMasterRecordRegistrationEntries(
    registrationEntries,
    (registrationKind === "beneficiaries" ? beneficiaries : harvesterRecords).map((record) => record.code),
  );

  const mapRegistrationApiErrors = (error: BatchRegistrationApiError) => {
    const mapped = mapMasterRecordBatchValidationErrors(error.validationErrors, registrationEntries, error.message);
    setRegistrationErrors(mapped.errors);
    setRegistrationGeneralError(mapped.generalError);
  };

  const submitRegistrationBatch = async () => {
    if (!registrationKind || registrationSaving) return;

    const validationErrors = validateRegistrationEntries();
    if (Object.keys(validationErrors).length > 0) {
      setRegistrationErrors(validationErrors);
      setRegistrationGeneralError("Please correct the highlighted fields before registering.");
      return;
    }

    const entries = toMasterRecordBatchEntryInputs(registrationEntries);

    setRegistrationSaving(true);
    setRegistrationErrors({});
    setRegistrationGeneralError("");

    try {
      if (registrationKind === "beneficiaries") {
        const result = await createBeneficiaryBatch(entries);
        const savedRecords = result.records.map((record: BeneficiaryBatchRecordData) => mapBeneficiary(record));
        const savedIds = new Set(savedRecords.map((record) => record.id));
        setBeneficiaries((current) => [...savedRecords, ...current.filter((record) => !savedIds.has(record.id))]);
        savedRecords.forEach((record) => recordManagementAudit("Created", "Beneficiaries", record.id, `Created beneficiary ${record.name}`, "New beneficiary added."));
        setCurrentPage(1);
        toast.success(`${result.created_count} ${result.created_count === 1 ? "beneficiary" : "beneficiaries"} registered successfully.`);
      } else {
        const result = await createHarvesterMasterRecordBatch(entries);
        const savedRecords = result.records.map(mapHarvesterMasterRecord);
        const savedIds = new Set(savedRecords.map((record) => record.id));
        setHarvesterRecords((current) => [...savedRecords, ...current.filter((record) => !savedIds.has(record.id))]);
        savedRecords.forEach((record) => recordManagementAudit("Created", "Harvesters", record.id, `Created Harvester master record ${record.code}.`));
        setCurrentPage(1);
        toast.success(`${result.created_count} ${result.created_count === 1 ? "harvester" : "harvesters"} registered successfully.`);
      }

      closeRegistrationModal(true);
    } catch (error) {
      if (error instanceof BatchRegistrationApiError) {
        mapRegistrationApiErrors(error);
      } else {
        setRegistrationGeneralError(error instanceof Error ? error.message : "Unable to register these records.");
      }
    } finally {
      setRegistrationSaving(false);
    }
  };

  const saveBeneficiaryEdit = async () => {
    if (!editingBeneficiary) return;
    const firstName = (editingBeneficiary.firstName ?? "").trim();
    const rawMiddleName = String(editingBeneficiary.middleName ?? "");
    const lastName = (editingBeneficiary.lastName ?? "").trim();
    const hasNameChanges = beneficiaryEditBaseline !== null
      && !areNamePartsUnchanged(editingBeneficiary, beneficiaryEditBaseline);
    const isLegacyNameConversion = Boolean(beneficiaryEditBaseline && isLegacyNameRecord(beneficiaryEditBaseline) && hasNameChanges);
    const preservesSavedFullMiddleName = isSavedFullMiddleName(beneficiaryEditBaseline?.middleName)
      && !replaceBeneficiaryFullMiddleName;
    const nameErrors: NameEditErrors = {};

    if (hasNameChanges) {
      if (!firstName) nameErrors.firstName = "Enter a first name.";
      if (!lastName) nameErrors.lastName = "Enter a last name.";
      if (!preservesSavedFullMiddleName && !isValidMiddleInitial(rawMiddleName)) {
        nameErrors.middleName = "Enter one alphabetic letter, optionally followed by a period.";
      }
      if (isLegacyNameConversion && !editingBeneficiary.manualNameReviewConfirmed) {
        nameErrors.confirmation = "Confirm this manual name conversion to continue.";
      }
    }

    if (Object.keys(nameErrors).length > 0) {
      setBeneficiaryEditNameErrors(nameErrors);
      return;
    }

    setBeneficiaryEditNameErrors({});
    if (saving || !editingBeneficiary) return;
    setSaving(true);

    try {
      const middleName = preservesSavedFullMiddleName
        ? String(beneficiaryEditBaseline?.middleName ?? "")
        : normalizeMiddleInitial(rawMiddleName);
      const saved = mapBeneficiary(await updateBeneficiary(editingBeneficiary.id, {
        code: editingBeneficiary.code.trim(),
        name: hasNameChanges
          ? composeCanonicalFullName(firstName, middleName, lastName)
          : editingBeneficiary.name,
        ...(hasNameChanges ? {
          first_name: firstName,
          middle_name: middleName || null,
          last_name: lastName,
          ...(isLegacyNameConversion ? { name_review_confirmed: editingBeneficiary.manualNameReviewConfirmed } : {}),
        } : {}),
        contact_number: editingBeneficiary.contact.trim(),
        address: editingBeneficiary.address.trim(),
        active: editingBeneficiary.active,
        remarks: "Beneficiary master record updated.",
        admin_id: Number(adminId) || undefined,
        admin_name: adminName,
      }));
      setBeneficiaries((current) => current.map((beneficiary) => beneficiary.id === saved.id ? saved : beneficiary));
      recordManagementAudit("Updated", "Beneficiaries", saved.id, `Updated beneficiary ${saved.name}`, "Beneficiary master record updated.");
      setEditingBeneficiary(null);
      setBeneficiaryEditBaseline(null);
      setBeneficiaryNameEditOpen(false);
      setReplaceBeneficiaryFullMiddleName(false);
      setBeneficiaryEditNameErrors({});
      toast.success("Beneficiary updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update beneficiary.");
    } finally {
      setSaving(false);
    }
  };

  const confirmBeneficiaryStatus = async () => {
    if (!statusTarget || saving) return;
    const next = !statusTarget.active;
    setSaving(true);

    try {
      const saved = mapBeneficiary(await updateBeneficiaryStatus(statusTarget.id, {
        active: next,
        admin_id: Number(adminId) || undefined,
        admin_name: adminName,
        remarks: next ? "Beneficiary restored for selection." : "Beneficiary hidden from new transaction selection.",
      }));
      setBeneficiaries((current) => current.map((beneficiary) => beneficiary.id === saved.id ? saved : beneficiary));
      recordManagementAudit(next ? "Activated" : "Deactivated", "Beneficiaries", saved.id, `${next ? "Activated" : "Deactivated"} beneficiary ${saved.name}`);
      setStatusTarget(null);
      toast.success(`Beneficiary ${next ? "activated" : "deactivated"}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update beneficiary status.");
    } finally {
      setSaving(false);
    }
  };

  const openHarvesterEdit = (harvester: HarvesterMasterRecord) => {
    setEditingHarvester(harvester);
    setHarvesterNameEditOpen(false);
    setHarvesterEditCodeError("");
    setHarvesterEditNameErrors({});
    setHarvesterEditForm({
      code: harvester.code ?? "",
      firstName: harvester.firstName ?? "",
      middleName: harvester.middleName ?? "",
      lastName: harvester.lastName ?? "",
      manualNameReviewConfirmed: false,
      replaceFullMiddleName: false,
      contact: harvester.contact ?? "",
      address: harvester.address ?? "",
      active: harvester.active,
    });
  };

  const cancelHarvesterNameEdit = () => {
    if (editingHarvester) {
      setHarvesterEditForm((current) => ({
        ...current,
        firstName: editingHarvester.firstName ?? "",
        middleName: editingHarvester.middleName ?? "",
        lastName: editingHarvester.lastName ?? "",
        manualNameReviewConfirmed: false,
        replaceFullMiddleName: false,
      }));
    }
    setHarvesterNameEditOpen(false);
    setHarvesterEditNameErrors({});
  };

  const saveHarvesterEdit = async () => {
    if (!editingHarvester || saving) return;
    const code = harvesterEditForm.code.trim();
    if (!code) {
      setHarvesterEditCodeError("Harvester Code is required.");
      return;
    }

    const duplicateCode = harvesterRecords.find((record) => record.id !== editingHarvester.id
      && record.code.trim().toLowerCase() === code.toLowerCase());
    if (duplicateCode) {
      setHarvesterEditCodeError("This Harvester Code is already assigned to another harvester.");
      return;
    }

    setHarvesterEditCodeError("");
    const firstName = harvesterEditForm.firstName.trim();
    const rawMiddleName = harvesterEditForm.middleName;
    const lastName = harvesterEditForm.lastName.trim();
    const hasNameChanges = !areNamePartsUnchanged(harvesterEditForm, editingHarvester);
    const isLegacyNameConversion = isLegacyHarvester && hasNameChanges;
    const preservesSavedFullMiddleName = isSavedFullMiddleName(editingHarvester.middleName)
      && !harvesterEditForm.replaceFullMiddleName;
    const nameErrors: NameEditErrors = {};

    if (hasNameChanges) {
      if (!firstName) nameErrors.firstName = "Enter a first name.";
      if (!lastName) nameErrors.lastName = "Enter a last name.";
      if (!preservesSavedFullMiddleName && !isValidMiddleInitial(rawMiddleName)) {
        nameErrors.middleName = "Enter one alphabetic letter, optionally followed by a period.";
      }
      if (isLegacyNameConversion && !harvesterEditForm.manualNameReviewConfirmed) {
        nameErrors.confirmation = "Confirm this manual name conversion to continue.";
      }
    }

    if (Object.keys(nameErrors).length > 0) {
      setHarvesterEditNameErrors(nameErrors);
      return;
    }

    setHarvesterEditNameErrors({});
    setSaving(true);
    try {
      const middleName = preservesSavedFullMiddleName
        ? String(editingHarvester.middleName ?? "")
        : normalizeMiddleInitial(rawMiddleName);
      const updated = mapHarvesterMasterRecord(await updateHarvesterMasterRecord(editingHarvester.id, {
        code,
        name: hasNameChanges
          ? composeCanonicalFullName(firstName, middleName, lastName)
          : editingHarvester.name,
        ...(hasNameChanges ? {
          first_name: firstName,
          middle_name: middleName || null,
          last_name: lastName,
          ...(isLegacyNameConversion ? { name_review_confirmed: harvesterEditForm.manualNameReviewConfirmed } : {}),
        } : {}),
        contact: harvesterEditForm.contact.trim(),
        address: harvesterEditForm.address.trim(),
        active: harvesterEditForm.active,
      }));
      setHarvesterRecords((current) => current.map((record) => record.id === updated.id ? updated : record));
      recordManagementAudit("Updated", "Harvesters", updated.id, `Updated harvester ${updated.name}`, "Harvester master information updated.");
      setEditingHarvester(null);
      setHarvesterNameEditOpen(false);
      setHarvesterEditNameErrors({});
      toast.success("Harvester information updated");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to update harvester.";
      if (/code.*already been taken/i.test(message)) {
        setHarvesterEditCodeError("This Harvester Code is already assigned to another harvester.");
      }
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2"><UserPlus className="h-6 w-6 text-emerald-700" />Beneficiary / Harvester Management</h1>
            <p className="text-muted-foreground">Maintain selectable beneficiary and harvester master records.</p>
          </div>
          <NotificationBellSlot />
        </div>
        <div className="grid w-full grid-cols-2 gap-2">
          <Button type="button" variant="outline" className={`h-10 w-full min-w-0 gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-center transition-colors ${tab === "beneficiaries" ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700" : "border-slate-200 bg-white text-slate-900 hover:bg-slate-50"}`} onClick={() => {
            setTab("beneficiaries");
            setCurrentPage(1);
          }}><Users className="h-4 w-4 shrink-0" />Beneficiaries</Button>
          <Button type="button" variant="outline" className={`h-10 w-full min-w-0 gap-2 whitespace-nowrap rounded-xl border px-3 py-2 text-center transition-colors ${tab === "harvesters" ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700" : "border-slate-200 bg-white text-slate-900 hover:bg-slate-50"}`} onClick={() => {
            setTab("harvesters");
            setCurrentPage(1);
          }}><UserPlus className="h-4 w-4 shrink-0" />Harvesters</Button>
        </div>
      </div>

      <Card>
        <CardHeader className="gap-2 px-4 pb-2 pt-4 sm:px-5 sm:pt-5">
          <div className="flex w-full flex-col gap-3">
            <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">{tab === "beneficiaries" ? "Beneficiary Master List" : "Harvester Master List"}</CardTitle>
              <Button type="button" className="w-full bg-emerald-600 hover:bg-emerald-700 sm:w-auto sm:shrink-0" onClick={() => openRegistrationModal(tab)}>
                <Plus className="mr-2 h-4 w-4" />Register {tab === "beneficiaries" ? "Beneficiaries" : "Harvesters"}
              </Button>
            </div>
            <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
                <span>Show</span>
                <Select value={String(entriesPerPage)} onValueChange={(value) => {
                  setEntriesPerPage(Number(value));
                  setCurrentPage(1);
                }}>
                  <SelectTrigger className="h-9 w-[76px]" aria-label="Entries per page"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="25">25</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                  </SelectContent>
                </Select>
                <span>entries</span>
              </div>
              <Input className="w-full sm:ml-auto sm:w-80" placeholder={`Search ${tab === "beneficiaries" ? "beneficiaries" : "harvesters"}...`} value={search} onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }} />
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-4 pb-4 pt-0 sm:px-5 sm:pb-5">
          {tab === "beneficiaries" ? (
            <Table className="min-w-[900px] table-fixed">
              <TableHeader>
                <TableRow className="bg-slate-50">
                  <TableHead className="w-[15%] px-3 py-3 font-semibold text-slate-600">Code</TableHead>
                  <TableHead className="w-[27%] px-3 py-3 font-semibold text-slate-600">Name</TableHead>
                  <TableHead className="w-[18%] px-3 py-3 font-semibold text-slate-600">Contact</TableHead>
                  <TableHead className="w-[12%] px-3 py-3 font-semibold text-slate-600">Status</TableHead>
                  <TableHead className="w-[20%] px-3 py-3 font-semibold text-slate-600">Last Updated</TableHead>
                  <TableHead className="w-[8%] px-3 py-3 text-center font-semibold text-slate-600">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedBeneficiaries.map((beneficiary) => (
                  <TableRow key={beneficiary.id}>
                    <TableCell className="whitespace-normal break-all px-3 py-3 align-middle font-mono text-xs">{beneficiary.code || "—"}</TableCell>
                    <TableCell className="whitespace-normal break-words px-3 py-3 align-middle">
                      <div className="break-words text-sm font-medium leading-5">{displayRegisteredName(beneficiary)}</div>
                      <div className="mt-0.5 break-words text-xs leading-4 text-muted-foreground">{beneficiary.address || "—"}</div>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words px-3 py-3 align-middle">{beneficiary.contact || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 align-middle"><Badge className={beneficiary.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{beneficiary.active ? "Active" : "Inactive"}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 align-middle text-xs">{beneficiary.updatedAt || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 text-center align-middle">
                      <div className="inline-flex items-center justify-center">
                        <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-sky-100 text-sky-700 hover:bg-sky-200" onClick={() => openBeneficiaryEdit(beneficiary)} title="Edit Beneficiary" aria-label="Edit Beneficiary"><Edit className="h-3.5 w-3.5" /></button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {paginatedBeneficiaries.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="h-20 text-center text-sm text-muted-foreground">{search ? "No beneficiaries match your search." : "No beneficiaries available."}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          ) : (
            <Table className="min-w-[900px] table-fixed">
              <TableHeader>
                <TableRow className="bg-slate-50">
                  <TableHead className="w-[15%] px-3 py-3 font-semibold text-slate-600">Code</TableHead>
                  <TableHead className="w-[27%] px-3 py-3 font-semibold text-slate-600">Name</TableHead>
                  <TableHead className="w-[18%] px-3 py-3 font-semibold text-slate-600">Contact</TableHead>
                  <TableHead className="w-[12%] px-3 py-3 font-semibold text-slate-600">Status</TableHead>
                  <TableHead className="w-[20%] px-3 py-3 font-semibold text-slate-600">Last Updated</TableHead>
                  <TableHead className="w-[8%] px-3 py-3 text-center font-semibold text-slate-600">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedHarvesters.map((harvester) => (
                  <TableRow key={harvester.id}>
                    <TableCell className="whitespace-normal break-all px-3 py-3 align-middle font-mono text-xs">{harvester.code || "—"}</TableCell>
                    <TableCell className="whitespace-normal break-words px-3 py-3 align-middle">
                      <div className="break-words text-sm font-medium leading-5">{displayRegisteredName(harvester)}</div>
                      <div className="mt-0.5 break-words text-xs leading-4 text-muted-foreground">{harvester.address || "—"}</div>
                    </TableCell>
                    <TableCell className="whitespace-normal break-words px-3 py-3 align-middle">{harvester.contact || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 align-middle"><Badge className={harvester.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-700"}>{harvester.active ? "Active" : "Inactive"}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 align-middle text-xs">{harvester.updatedAt || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3 text-center align-middle">
                      <div className="inline-flex items-center justify-center">
                        <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-sky-100 text-sky-700 hover:bg-sky-200" onClick={() => openHarvesterEdit(harvester)} title="Edit Harvester" aria-label="Edit Harvester">
                          <Edit className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {paginatedHarvesters.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="h-20 text-center text-sm text-muted-foreground" role={harvesterRecordsError ? "alert" : undefined}>{harvesterRecordsLoading ? "Loading Harvester master records..." : harvesterRecordsError || (search ? "No harvesters match your search." : "No harvesters available.")}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          )}
          <div className="mt-4 flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">
              Showing {filteredEntryCount === 0 ? 0 : firstVisibleIndex + 1} to {lastVisibleIndex} of {filteredEntryCount} entries
              {search.length > 0 && ` (filtered from ${totalEntryCount} total entries)`}
            </span>
            <div className="flex items-center justify-between gap-2 sm:justify-end">
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1 px-2" onClick={() => setCurrentPage(visiblePage - 1)} disabled={visiblePage <= 1} aria-label="Previous page">
                <ChevronLeft className="h-4 w-4" /><span>Previous</span>
              </Button>
              <span className="min-w-[5rem] text-center text-sm text-muted-foreground" aria-live="polite">Page {visiblePage} of {pageCount}</span>
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1 px-2" onClick={() => setCurrentPage(visiblePage + 1)} disabled={visiblePage >= pageCount} aria-label="Next page">
                <span>Next</span><ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog open={registrationKind !== null} onOpenChange={(open) => {
        if (!open) closeRegistrationModal();
      }}>
        <DialogContent className="max-h-[90dvh] w-[calc(100vw-1rem)] overflow-y-auto sm:!max-w-[820px]">
          {registrationKind && (
            <div className="space-y-4">
              <DialogHeader className="border-b pb-3">
                <DialogTitle className="flex items-center gap-2 text-emerald-700">
                  {registrationKind === "beneficiaries" ? <Users className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
                  Register {registrationKind === "beneficiaries" ? "Beneficiaries" : "Harvesters"}
                </DialogTitle>
                <DialogDescription>
                  {registrationKind === "beneficiaries"
                    ? "Enter the information of each beneficiary."
                    : "Enter the information of each harvester."}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                {registrationGeneralError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{registrationGeneralError}</p>}
                {registrationEntries.map((entry, index) => {
                  const errors = registrationErrors[entry.key] ?? {};
                  const inputPrefix = `${registrationKind}-${entry.key}`;

                  return (
                    <section key={entry.key} className="space-y-4 border-b border-slate-200 pb-5 last:border-b-0 last:pb-0">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold">{registrationKind === "beneficiaries" ? "Beneficiary" : "Harvester"} {index + 1}</h3>
                        </div>
                        {registrationEntries.length > 1 && (
                          <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1 text-red-700 hover:bg-red-50 hover:text-red-800" onClick={() => {
                            setRegistrationEntries((current) => removeMasterRecordRegistrationEntry(current, entry.key));
                            setRegistrationErrors({});
                            setRegistrationGeneralError("");
                          }} disabled={registrationSaving} aria-label={`Remove ${registrationKind === "beneficiaries" ? "beneficiary" : "harvester"} ${index + 1}`}>
                            <Trash2 className="h-4 w-4" /><span>Remove</span>
                          </Button>
                        )}
                      </div>

                      {errors.row && <p className="text-xs text-red-700" role="alert">{errors.row}</p>}

                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Personal Information</h4>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(7rem,0.42fr)_minmax(0,1fr)]">
                        <div className="space-y-1">
                          <Label htmlFor={`${inputPrefix}-first-name`}>First Name <span className="text-red-600">*</span></Label>
                          <Input className={masterRecordFieldClass} id={`${inputPrefix}-first-name`} autoComplete="given-name" maxLength={120} required value={entry.firstName} aria-invalid={Boolean(errors.first_name)} aria-describedby={errors.first_name ? `${inputPrefix}-first-name-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "firstName", event.target.value)} disabled={registrationSaving} />
                          {errors.first_name && <p id={`${inputPrefix}-first-name-error`} className="text-xs text-red-700" role="alert">{errors.first_name}</p>}
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`${inputPrefix}-middle-name`}>M.I. <span className="text-muted-foreground">(Optional)</span></Label>
                          <Input className={masterRecordFieldClass} id={`${inputPrefix}-middle-name`} autoComplete="additional-name" maxLength={120} value={entry.middleName} aria-invalid={Boolean(errors.middle_name)} aria-describedby={errors.middle_name ? `${inputPrefix}-middle-name-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "middleName", event.target.value)} onBlur={() => updateRegistrationEntry(entry.key, "middleName", normalizeMiddleInitial(entry.middleName))} disabled={registrationSaving} />
                          {errors.middle_name && <p id={`${inputPrefix}-middle-name-error`} className="text-xs text-red-700" role="alert">{errors.middle_name}</p>}
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`${inputPrefix}-last-name`}>Last Name <span className="text-red-600">*</span></Label>
                          <Input className={masterRecordFieldClass} id={`${inputPrefix}-last-name`} autoComplete="family-name" maxLength={120} required value={entry.lastName} aria-invalid={Boolean(errors.last_name)} aria-describedby={errors.last_name ? `${inputPrefix}-last-name-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "lastName", event.target.value)} disabled={registrationSaving} />
                          {errors.last_name && <p id={`${inputPrefix}-last-name-error`} className="text-xs text-red-700" role="alert">{errors.last_name}</p>}
                        </div>
                      </div>
                      </div>

                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Contact Information</h4>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`${inputPrefix}-contact`}>Contact Number</Label>
                          <Input className={masterRecordFieldClass} id={`${inputPrefix}-contact`} autoComplete="tel" inputMode="tel" maxLength={255} value={entry.contactNumber} aria-invalid={Boolean(errors.contact_number)} aria-describedby={errors.contact_number ? `${inputPrefix}-contact-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "contactNumber", event.target.value)} disabled={registrationSaving} />
                          {errors.contact_number && <p id={`${inputPrefix}-contact-error`} className="text-xs text-red-700" role="alert">{errors.contact_number}</p>}
                        </div>
                        <div className="space-y-1 sm:col-span-2">
                          <Label htmlFor={`${inputPrefix}-address`}>Address</Label>
                          <Input className={masterRecordFieldClass} id={`${inputPrefix}-address`} autoComplete="street-address" value={entry.address} aria-invalid={Boolean(errors.address)} aria-describedby={errors.address ? `${inputPrefix}-address-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "address", event.target.value)} disabled={registrationSaving} />
                          {errors.address && <p id={`${inputPrefix}-address-error`} className="text-xs text-red-700" role="alert">{errors.address}</p>}
                        </div>
                      </div>
                      </div>

                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">{registrationKind === "beneficiaries" ? "Beneficiary Information" : "Harvester Information"}</h4>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label htmlFor={`${inputPrefix}-code`}>{registrationKind === "beneficiaries" ? "Beneficiary Code" : "Harvester Code"} <span className="text-red-600">*</span></Label>
                            <Input className={masterRecordFieldClass} id={`${inputPrefix}-code`} autoComplete="off" maxLength={255} required value={entry.code} aria-invalid={Boolean(errors.code)} aria-describedby={errors.code ? `${inputPrefix}-code-error` : undefined} onChange={(event) => updateRegistrationEntry(entry.key, "code", event.target.value)} disabled={registrationSaving} placeholder="Enter assigned code" />
                            {errors.code && <p id={`${inputPrefix}-code-error`} className="text-xs text-red-700" role="alert">{errors.code}</p>}
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor={`${inputPrefix}-status`}>Status</Label>
                            <Select value={entry.active ? "active" : "inactive"} onValueChange={(value) => updateRegistrationEntry(entry.key, "active", value === "active")} disabled={registrationSaving}>
                              <SelectTrigger className={masterRecordFieldClass} id={`${inputPrefix}-status`} aria-label={`Status for ${registrationKind === "beneficiaries" ? "beneficiary" : "harvester"} ${index + 1}`}><SelectValue /></SelectTrigger>
                              <SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
                            </Select>
                            {errors.active && <p className="text-xs text-red-700" role="alert">{errors.active}</p>}
                          </div>
                        </div>
                      </div>
                    </section>
                  );
                })}

                <Button type="button" variant="outline" className="w-full justify-center sm:w-auto" onClick={() => {
                  setRegistrationEntries((current) => [...current, newMasterRecordRegistrationEntry()]);
                  setRegistrationErrors({});
                  setRegistrationGeneralError("");
                }} disabled={registrationSaving}>
                  <Plus className="mr-2 h-4 w-4" />Add Another {registrationKind === "beneficiaries" ? "Beneficiary" : "Harvester"}
                </Button>
              </div>

              <div className="sticky bottom-0 -mx-1 flex flex-col-reverse gap-2 border-t border-slate-200 bg-white/95 px-1 pt-3 pb-1 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button type="button" variant="outline" onClick={() => closeRegistrationModal()} disabled={registrationSaving}>Cancel</Button>
                <Button type="button" className="bg-emerald-600 hover:bg-emerald-700" onClick={submitRegistrationBatch} disabled={registrationSaving}>
                  {registrationSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                  {registrationSaving
                    ? "Registering..."
                    : registrationEntries.length === 1
                      ? `Register ${registrationKind === "beneficiaries" ? "Beneficiary" : "Harvester"}`
                      : `Register All (${registrationEntries.length})`}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingBeneficiary} onOpenChange={(open) => {
        if (!open && !saving) {
          setEditingBeneficiary(null);
          setBeneficiaryEditBaseline(null);
          setBeneficiaryNameEditOpen(false);
          setReplaceBeneficiaryFullMiddleName(false);
          setBeneficiaryEditNameErrors({});
        }
      }}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-1rem)] overflow-y-auto sm:!max-w-[760px]">
          {editingBeneficiary && (
            <div className="space-y-4">
              <DialogHeader className="border-b pb-3">
                <DialogTitle className="flex items-center gap-2 text-emerald-700"><Edit className="h-5 w-5" />Edit Beneficiary</DialogTitle>
              </DialogHeader>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Personal Information</h3>
                <div className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{isLegacyBeneficiary ? "Saved Full Name" : "Current Full Name"}</p>
                    <p className="break-words text-sm font-medium">{isLegacyBeneficiary ? (beneficiaryEditBaseline?.name || "N/A") : displayRegisteredName(editingBeneficiary)}</p>
                  </div>
                  {!beneficiaryNameEditOpen && <Button type="button" size="sm" variant="outline" className="h-8 shrink-0" onClick={() => {
                    setBeneficiaryNameEditOpen(true);
                    setBeneficiaryEditNameErrors({});
                  }} disabled={saving}>Edit Name</Button>}
                </div>

                {beneficiaryNameEditOpen && (
                  <div className="space-y-3">
                    {isLegacyBeneficiary && (
                      <div className={`space-y-2 rounded-md border p-3 text-sm ${isLegacyBeneficiaryConversion ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
                        <p className="text-xs text-muted-foreground">Enter the name components from your manual review. DARBCO will not split the saved name automatically.</p>
                        {isLegacyBeneficiaryConversion && (
                          <div className="space-y-2 border-t border-amber-200 pt-2">
                            <label className="flex items-start gap-2">
                              <input type="checkbox" className="mt-1" checked={Boolean(editingBeneficiary.manualNameReviewConfirmed)} onChange={(event) => {
                                setEditingBeneficiary({ ...editingBeneficiary, manualNameReviewConfirmed: event.target.checked });
                                setBeneficiaryEditNameErrors((current) => ({ ...current, confirmation: undefined }));
                              }} />
                              <span>I reviewed the saved name and confirm these components.</span>
                            </label>
                            {beneficiaryEditNameErrors.confirmation && <p className="text-xs text-red-700" role="alert">{beneficiaryEditNameErrors.confirmation}</p>}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(7rem,0.42fr)_minmax(0,1fr)]">
                      <div className="space-y-1">
                        <Label htmlFor="edit_beneficiary_first_name">First Name</Label>
                        <Input className={masterRecordFieldClass} id="edit_beneficiary_first_name" name="edit_beneficiary_first_name" autoComplete="given-name" aria-invalid={Boolean(beneficiaryEditNameErrors.firstName)} aria-describedby={beneficiaryEditNameErrors.firstName ? "edit_beneficiary_first_name_error" : undefined} value={editingBeneficiary.firstName ?? ""} onChange={(event) => updateBeneficiaryNamePart("firstName", event.target.value)} />
                        {beneficiaryEditNameErrors.firstName && <p id="edit_beneficiary_first_name_error" className="text-xs text-red-700" role="alert">{beneficiaryEditNameErrors.firstName}</p>}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit_beneficiary_middle_name">M.I. <span className="text-muted-foreground">(Optional)</span></Label>
                        <Input className={masterRecordFieldClass} id="edit_beneficiary_middle_name" name="edit_beneficiary_middle_name" autoComplete="additional-name" aria-invalid={Boolean(beneficiaryEditNameErrors.middleName)} aria-describedby={beneficiaryEditNameErrors.middleName ? "edit_beneficiary_middle_name_error" : undefined} readOnly={isSavedFullMiddleName(beneficiaryEditBaseline?.middleName) && !replaceBeneficiaryFullMiddleName} value={editingBeneficiary.middleName ?? ""} onChange={(event) => updateBeneficiaryNamePart("middleName", event.target.value)} onBlur={() => {
                          if (!isSavedFullMiddleName(beneficiaryEditBaseline?.middleName) || replaceBeneficiaryFullMiddleName) {
                            setEditingBeneficiary((current) => current ? { ...current, middleName: normalizeMiddleInitial(current.middleName) } : current);
                          }
                        }} />
                        {beneficiaryEditNameErrors.middleName && <p id="edit_beneficiary_middle_name_error" className="text-xs text-red-700" role="alert">{beneficiaryEditNameErrors.middleName}</p>}
                        {isSavedFullMiddleName(beneficiaryEditBaseline?.middleName) && !replaceBeneficiaryFullMiddleName && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>Saved full middle name is preserved as-is.</span>
                            <button type="button" className="font-medium text-emerald-700 underline" onClick={() => {
                              setReplaceBeneficiaryFullMiddleName(true);
                              updateBeneficiaryNamePart("middleName", "");
                            }}>Replace with Initial</button>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit_beneficiary_last_name">Last Name</Label>
                        <Input className={masterRecordFieldClass} id="edit_beneficiary_last_name" name="edit_beneficiary_last_name" autoComplete="family-name" aria-invalid={Boolean(beneficiaryEditNameErrors.lastName)} aria-describedby={beneficiaryEditNameErrors.lastName ? "edit_beneficiary_last_name_error" : undefined} value={editingBeneficiary.lastName ?? ""} onChange={(event) => updateBeneficiaryNamePart("lastName", event.target.value)} />
                        {beneficiaryEditNameErrors.lastName && <p id="edit_beneficiary_last_name_error" className="text-xs text-red-700" role="alert">{beneficiaryEditNameErrors.lastName}</p>}
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button type="button" variant="outline" size="sm" onClick={cancelBeneficiaryNameEdit} disabled={saving}>Cancel Name Edit</Button>
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Contact Information</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label htmlFor="edit_beneficiary_contact_number">Contact Number</Label><Input className={masterRecordFieldClass} id="edit_beneficiary_contact_number" name="edit_beneficiary_contact_number" autoComplete="tel" inputMode="tel" value={editingBeneficiary.contact} onChange={(event) => setEditingBeneficiary({ ...editingBeneficiary, contact: event.target.value })} /></div>
                  <div className="space-y-1 sm:col-span-2"><Label htmlFor="edit_beneficiary_address">Address</Label><Textarea className={masterRecordFieldClass} id="edit_beneficiary_address" name="edit_beneficiary_address" autoComplete="street-address" rows={2} value={editingBeneficiary.address} onChange={(event) => setEditingBeneficiary({ ...editingBeneficiary, address: event.target.value })} /></div>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Beneficiary Information</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label htmlFor="edit_beneficiary_code">Beneficiary Code</Label><Input className={masterRecordFieldClass} id="edit_beneficiary_code" name="edit_beneficiary_code" autoComplete="off" value={editingBeneficiary.code} onChange={(event) => setEditingBeneficiary({ ...editingBeneficiary, code: event.target.value })} /></div>
                  <div className="space-y-1">
                    <Label>Status</Label>
                    <Select value={editingBeneficiary.active ? "active" : "inactive"} onValueChange={(value) => setEditingBeneficiary({ ...editingBeneficiary, active: value === "active" })}>
                      <SelectTrigger className={masterRecordFieldClass}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
              </section>

              <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" onClick={() => setEditingBeneficiary(null)} disabled={saving}>Cancel</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveBeneficiaryEdit} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save Changes
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!editingHarvester} onOpenChange={(open) => {
        if (!open && !saving) {
          setEditingHarvester(null);
          setHarvesterNameEditOpen(false);
          setHarvesterEditCodeError("");
          setHarvesterEditNameErrors({});
        }
      }}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-1rem)] overflow-y-auto sm:!max-w-[760px]">
          {editingHarvester && (
            <div className="space-y-4">
              <DialogHeader className="border-b pb-3">
                <DialogTitle className="flex items-center gap-2 text-emerald-700"><Edit className="h-5 w-5" />Edit Harvester</DialogTitle>
              </DialogHeader>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Personal Information</h3>
                <div className="flex flex-col gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{isLegacyHarvester ? "Saved Full Name" : "Current Full Name"}</p>
                    <p className="break-words text-sm font-medium">{isLegacyHarvester ? editingHarvester.name || "N/A" : displayRegisteredName(editingHarvester)}</p>
                  </div>
                  {!harvesterNameEditOpen && <Button type="button" size="sm" variant="outline" className="h-8 shrink-0" onClick={() => {
                    setHarvesterNameEditOpen(true);
                    setHarvesterEditNameErrors({});
                  }} disabled={saving}>Edit Name</Button>}
                </div>

                {harvesterNameEditOpen && (
                  <div className="space-y-3">
                    {isLegacyHarvester && (
                      <div className={`space-y-2 rounded-md border p-3 text-sm ${isLegacyHarvesterConversion ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
                        <p className="text-xs text-muted-foreground">Enter the name components from your manual review. DARBCO will not split the saved name automatically.</p>
                        {isLegacyHarvesterConversion && (
                          <div className="space-y-2 border-t border-amber-200 pt-2">
                            <label className="flex items-start gap-2">
                              <input type="checkbox" className="mt-1" checked={harvesterEditForm.manualNameReviewConfirmed} onChange={(event) => {
                                setHarvesterEditForm({ ...harvesterEditForm, manualNameReviewConfirmed: event.target.checked });
                                setHarvesterEditNameErrors((current) => ({ ...current, confirmation: undefined }));
                              }} />
                              <span>I reviewed the saved name and confirm these components.</span>
                            </label>
                            {harvesterEditNameErrors.confirmation && <p className="text-xs text-red-700" role="alert">{harvesterEditNameErrors.confirmation}</p>}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(7rem,0.42fr)_minmax(0,1fr)]">
                      <div className="space-y-1">
                        <Label htmlFor="edit_harvester_first_name">First Name</Label>
                        <Input className={masterRecordFieldClass} id="edit_harvester_first_name" autoComplete="given-name" aria-invalid={Boolean(harvesterEditNameErrors.firstName)} aria-describedby={harvesterEditNameErrors.firstName ? "edit_harvester_first_name_error" : undefined} value={harvesterEditForm.firstName} onChange={(event) => updateHarvesterNamePart("firstName", event.target.value)} />
                        {harvesterEditNameErrors.firstName && <p id="edit_harvester_first_name_error" className="text-xs text-red-700" role="alert">{harvesterEditNameErrors.firstName}</p>}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit_harvester_middle_name">M.I. <span className="text-muted-foreground">(Optional)</span></Label>
                        <Input className={masterRecordFieldClass} id="edit_harvester_middle_name" autoComplete="additional-name" aria-invalid={Boolean(harvesterEditNameErrors.middleName)} aria-describedby={harvesterEditNameErrors.middleName ? "edit_harvester_middle_name_error" : undefined} readOnly={isSavedFullMiddleName(editingHarvester.middleName) && !harvesterEditForm.replaceFullMiddleName} value={harvesterEditForm.middleName} onChange={(event) => updateHarvesterNamePart("middleName", event.target.value)} onBlur={() => {
                          if (!isSavedFullMiddleName(editingHarvester.middleName) || harvesterEditForm.replaceFullMiddleName) {
                            setHarvesterEditForm((current) => ({ ...current, middleName: normalizeMiddleInitial(current.middleName) }));
                          }
                        }} />
                        {harvesterEditNameErrors.middleName && <p id="edit_harvester_middle_name_error" className="text-xs text-red-700" role="alert">{harvesterEditNameErrors.middleName}</p>}
                        {isSavedFullMiddleName(editingHarvester.middleName) && !harvesterEditForm.replaceFullMiddleName && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>Saved full middle name is preserved as-is.</span>
                            <button type="button" className="font-medium text-emerald-700 underline" onClick={() => {
                              setHarvesterEditForm((current) => ({ ...current, middleName: "", replaceFullMiddleName: true, ...(isLegacyHarvester ? { manualNameReviewConfirmed: false } : {}) }));
                              setHarvesterEditNameErrors({});
                            }}>Replace with Initial</button>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit_harvester_last_name">Last Name</Label>
                        <Input className={masterRecordFieldClass} id="edit_harvester_last_name" autoComplete="family-name" aria-invalid={Boolean(harvesterEditNameErrors.lastName)} aria-describedby={harvesterEditNameErrors.lastName ? "edit_harvester_last_name_error" : undefined} value={harvesterEditForm.lastName} onChange={(event) => updateHarvesterNamePart("lastName", event.target.value)} />
                        {harvesterEditNameErrors.lastName && <p id="edit_harvester_last_name_error" className="text-xs text-red-700" role="alert">{harvesterEditNameErrors.lastName}</p>}
                      </div>
                    </div>
                    <div className="flex justify-end">
                      <Button type="button" variant="outline" size="sm" onClick={cancelHarvesterNameEdit} disabled={saving}>Cancel Name Edit</Button>
                    </div>
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Contact Information</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label htmlFor="edit_harvester_contact">Contact Number</Label><Input className={masterRecordFieldClass} id="edit_harvester_contact" autoComplete="tel" inputMode="tel" value={harvesterEditForm.contact} onChange={(event) => setHarvesterEditForm({ ...harvesterEditForm, contact: event.target.value })} /></div>
                  <div className="space-y-1 sm:col-span-2"><Label htmlFor="edit_harvester_address">Address</Label><Textarea className={masterRecordFieldClass} id="edit_harvester_address" autoComplete="street-address" rows={2} value={harvesterEditForm.address} onChange={(event) => setHarvesterEditForm({ ...harvesterEditForm, address: event.target.value })} /></div>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Harvester Information</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="edit_harvester_code">Harvester Code</Label>
                    <Input className={masterRecordFieldClass} id="edit_harvester_code" name="edit_harvester_code" autoComplete="off" maxLength={255} required aria-invalid={Boolean(harvesterEditCodeError)} aria-describedby={harvesterEditCodeError ? "edit_harvester_code_error" : undefined} value={harvesterEditForm.code} onChange={(event) => {
                      setHarvesterEditForm({ ...harvesterEditForm, code: event.target.value });
                      setHarvesterEditCodeError("");
                    }} />
                    {harvesterEditCodeError && <p id="edit_harvester_code_error" className="text-xs text-red-700" role="alert">{harvesterEditCodeError}</p>}
                  </div>
                  <div className="space-y-1">
                    <Label>Status</Label>
                    <Select value={harvesterEditForm.active ? "active" : "inactive"} onValueChange={(value) => setHarvesterEditForm({ ...harvesterEditForm, active: value === "active" })}>
                      <SelectTrigger className={masterRecordFieldClass}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
              </section>

              <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" onClick={() => setEditingHarvester(null)} disabled={saving}>Cancel</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={saveHarvesterEdit} disabled={saving}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save Changes
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!statusTarget} onOpenChange={(open) => !open && !saving && setStatusTarget(null)}>
        <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[480px]">
          {statusTarget && (
            <>
              <DialogHeader><DialogTitle>{statusTarget.active ? "Deactivate" : "Activate"} Beneficiary</DialogTitle></DialogHeader>
              <p className="text-sm">Are you sure you want to <strong>{statusTarget.active ? "deactivate" : "activate"}</strong> <strong>{statusTarget.name}</strong>?</p>
              <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" onClick={() => setStatusTarget(null)} disabled={saving}>Cancel</Button>
                <Button className={statusTarget.active ? "bg-red-600 hover:bg-red-700 text-white" : "bg-emerald-600 hover:bg-emerald-700"} onClick={confirmBeneficiaryStatus} disabled={saving}>
                  {statusTarget.active ? "Deactivate" : "Activate"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DatabaseCleanup({ adminId, adminName, adminEmail, setAudit }: {
  adminId: string;
  adminName: string;
  adminEmail: string;
  setAudit: React.Dispatch<React.SetStateAction<AuditRow[]>>;
}) {
  const [tables, setTables] = useState<MaintenanceTable[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [loadingTables, setLoadingTables] = useState(false);

  const loadTables = async () => {
    setLoadingTables(true);
    try {
      const payload = await fetchMaintenanceTables();
      setTables(payload.tables);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load database tables.");
    } finally {
      setLoadingTables(false);
    }
  };

  const unlockModule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim() || unlocking) return;

    setUnlocking(true);
    try {
      await verifyAdminPassword(adminId, adminEmail, password);
      setUnlocked(true);
      setPassword("");
      toast.success("Database Cleanup unlocked");
      void loadTables();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Admin password verification failed.");
    } finally {
      setUnlocking(false);
    }
  };

  const deleteAll = async () => {
    const required = "DELETE ALL DATABASE DATA";
    if (deleting) return;
    if (confirmation !== required) {
      toast.error("Type the exact confirmation text before deleting.");
      return;
    }

    setDeleting(true);
    try {
      const result = await deleteAllMaintenanceTables({
        confirmation,
        user_id: Number(adminId) || undefined,
        user_name: adminName,
      });
      setTables(result.tables);
      setAudit((current) => [{
        ts: now(),
        user: adminName,
        role: "manager_admin",
        action: "Deleted",
        module: "Database Maintenance",
        affectedRecord: "All cleanup tables",
        description: `Deleted all database cleanup data. Estimated deleted records: ${result.deleted}`,
        remarks: "Core system accounts were preserved.",
        status: "Completed",
      }, ...current]);
      toast.success(`Deleted database data across all cleanup tables`);
      setBulkOpen(false);
      setConfirmation("");
      await loadTables();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to delete all database records.");
    } finally {
      setDeleting(false);
    }
  };

  const availableDeletes = tables.reduce((sum, table) => sum + table.deletable_records, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2"><Database className="h-6 w-6 text-emerald-700" />Database Cleanup</h1>
            <p className="text-muted-foreground">Clear system data while keeping the five core accounts active.</p>
          </div>
          <NotificationBellSlot />
        </div>
      </div>

      <div className="relative min-h-[280px]">
        <div className={unlocked ? "space-y-4" : "pointer-events-none select-none space-y-4 blur-sm"}>
          <Card>
            <CardContent className="p-5">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-3">
                <div>
                  <h2 className="text-lg font-semibold">Delete All Database Data</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {loadingTables ? "Loading cleanup details..." : "This removes all eligible records in one operation."}
                  </p>
                </div>
                  <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Permanent action. The five core accounts and role access are preserved.</span>
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row lg:flex-col">
                  <Button className="h-11 bg-red-600 px-5 text-white hover:bg-red-700" onClick={() => { setBulkOpen(true); setConfirmation(""); }}>
                    <Trash2 className="mr-2 h-4 w-4" />Delete All Data
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Dialog open={bulkOpen} onOpenChange={(open) => { if (!open && !deleting) { setBulkOpen(false); setConfirmation(""); } }}>
            <DialogContent className="w-[calc(100vw-1rem)] sm:!max-w-[600px]">
              <div className="space-y-4">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-red-700"><Trash2 className="h-5 w-5" />Delete All Database Data</DialogTitle>
                </DialogHeader>
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
                  This permanently deletes all eligible data. Core accounts and role access remain protected.
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <AuditDetail label="Tables Included" value={String(tables.filter((table) => table.name !== "users").length)} />
                  <AuditDetail label="Deletable Records" value={availableDeletes.toLocaleString()} />
                  <AuditDetail label="Protected Users" value="5 accounts" />
                </div>
                <div className="space-y-2">
                  <Label>Type this confirmation text</Label>
                  <code className="block rounded bg-slate-100 px-3 py-2 text-sm">DELETE ALL DATABASE DATA</code>
                  <Input value={confirmation} onChange={(e) => setConfirmation(e.target.value)} placeholder="DELETE ALL DATABASE DATA" />
                </div>
                <div className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-end">
                  <Button variant="outline" onClick={() => { setBulkOpen(false); setConfirmation(""); }} disabled={deleting}>Cancel</Button>
                  <Button className="bg-red-600 text-white hover:bg-red-700" onClick={deleteAll} disabled={deleting || confirmation !== "DELETE ALL DATABASE DATA"}>
                    {deleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}Delete All Data
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        {!unlocked && (
          <div className="absolute inset-0 z-10 flex items-start justify-center pt-4 sm:pt-8">
            <Card className="w-full max-w-md border-emerald-200 bg-white/95 shadow-lg backdrop-blur">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base text-emerald-800">
                  <LockKeyhole className="h-5 w-5" />Admin Password Required
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form className="space-y-4" onSubmit={unlockModule}>
                  <div className="space-y-1.5">
                    <Label htmlFor="database-cleanup-password">Password</Label>
                    <Input
                      id="database-cleanup-password"
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="current-password"
                      placeholder="Enter admin password"
                    />
                  </div>
                  <Button type="submit" className="w-full bg-emerald-600 hover:bg-emerald-700" disabled={unlocking || !password.trim()}>
                    {unlocking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LockKeyhole className="mr-2 h-4 w-4" />}
                    Unlock Module
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}

const ROLE_DESCRIPTIONS: Record<Role, { description: string; permissions: string[] }> = {
  manager_admin: {
    description: "Full oversight and approval access across all entities.",
    permissions: [
      "Review and approve payroll", "Approve or return restock requests",
      "Generate reports and view monitoring dashboards", "Manage users and role access",
      "View audit logs and system activity",
    ],
  },
  finance_officer: {
    description: "Validates beneficiary payroll slips and audits financial records.",
    permissions: ["Validate payroll", "Return payroll for correction", "View payroll history", "Generate validation reports"],
  },
  payroll_personnel: {
    description: "Prepares beneficiary payroll using production and inventory data.",
    permissions: ["Create beneficiary payroll", "Enter labor cost", "Submit payroll for validation", "View payroll history"],
  },
  inventory_bookkeeper: {
    description: "Maintains inventory items, releases, and credit transactions.",
    permissions: ["Add inventory items", "Record stock-in", "Release materials", "Submit restock requests"],
  },
  production_clerk: {
    description: "Encodes daily production data from harvested boxes.",
    permissions: ["Encode harvest logs", "Encode boxes per group", "Encode harvest parameters", "View production records"],
  },
  harvester: {
    description: "Listed harvester account used for accurate production encoding.",
    permissions: ["Available for harvest record selection"],
  },
};

const PERMISSION_MATRIX = [
  "Dashboard (View)", "Payroll (Approve)", "Restock (Approve)", "Production (View)",
  "Inventory (View)", "Reports (Generate)", "Audit Logs (View)", "User Management",
  "Role Access", "System Settings",
];

function SettingsRoleAccess({ permissions, setPermissions, adminId, adminName }: {
  permissions: RolePermission[];
  setPermissions: (permissions: RolePermission[]) => void;
  adminId: string;
  adminName: string;
}) {
  const [role, setRole] = useState<Role>("manager_admin");
  const [saving, setSaving] = useState(false);
  const desc = ROLE_DESCRIPTIONS[role];
  const rolePermissions = PERMISSION_MATRIX.map((permission) => {
    const found = permissions.find((item) => item.role === role && item.permission === permission);
    const reportGenerateRestricted = permission === "Reports (Generate)" && !canGenerateReports(role);
    return {
      role,
      permission,
      allowed: reportGenerateRestricted ? false : found?.allowed ?? (desc.permissions.includes(permission) || role === "manager_admin"),
      locked: reportGenerateRestricted,
    };
  });

  const togglePermission = (permission: string) => {
    if (permission === "Reports (Generate)" && !canGenerateReports(role)) {
      toast.error("Only Manager/Admin and Finance Officer roles can generate reports.");
      return;
    }
    setPermissions([
      ...permissions.filter((item) => !(item.role === role && item.permission === permission)),
      {
        role,
        permission,
        allowed: !rolePermissions.find((item) => item.permission === permission)?.allowed,
      },
    ]);
  };

  const savePermissions = async () => {
    try {
      setSaving(true);
      const saved = await updateRolePermissions({
        role,
        permissions: rolePermissions.map(({ permission, allowed }) => ({ permission, allowed })),
        user_id: Number(adminId) || undefined,
        user_name: adminName,
      });
      setPermissions(saved.map(mapRolePermission));
      toast.success("Role access saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save role access.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2"><Settings className="h-6 w-6 text-emerald-700" />Settings / Role Access</h1>
          <p className="text-muted-foreground">Review and update system permissions for each role.</p>
        </div>
        <NotificationBellSlot />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Role</CardTitle></CardHeader>
          <CardContent>
            <Select value={role} onValueChange={(v) => setRole(v as Role)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(ROLE_LABELS).map(([r, l]) => <SelectItem key={r} value={r}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">Role Description</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <div>{desc.description}</div>
            <ul className="space-y-1.5">
              {desc.permissions.map((p) => (
                <li key={p} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-600" /><span>{p}</span></li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Permission Matrix</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {rolePermissions.map((p) => (
              <div key={p.permission} className={`p-3 border rounded-md ${p.allowed ? "bg-emerald-50/50 border-emerald-200" : "bg-slate-50 border-slate-200"}`}>
                <div className="text-sm">{p.permission}</div>
                <div className="flex items-center gap-2 mt-1.5">
                  <input
                    type="checkbox"
                    checked={p.allowed}
                    disabled={p.locked}
                    onChange={() => togglePermission(p.permission)}
                    className="h-4 w-4 accent-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <span className={`text-xs ${p.allowed ? "text-emerald-700" : "text-muted-foreground"}`}>{p.locked ? "Restricted" : p.allowed ? "Allowed" : "Disabled"}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={savePermissions} disabled={saving}>
              {saving ? "Saving..." : "Save Role Access"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-1">
          <CardTitle className="text-base">Operational Roles Overview</CardTitle>
          <p className="text-xs text-muted-foreground">Operational roles encode and validate data. Manager / Admin reviews and approves.</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { name: "Production Clerk", role: "Encode Production", icon: <ClipboardCheck className="h-4 w-4" /> },
              { name: "Payroll Personnel", role: "Encode Payroll", icon: <Wallet className="h-4 w-4" /> },
              { name: "Finance Officer", role: "Validate Payroll", icon: <CheckCircle2 className="h-4 w-4" /> },
              { name: "Bookkeeper", role: "Financial Records", icon: <FileBarChart2 className="h-4 w-4" /> },
            ].map((r) => (
              <Card key={r.name} className="border-emerald-200">
                <CardContent className="p-4">
                  <div className="inline-flex h-9 w-9 rounded-full items-center justify-center bg-emerald-100 text-emerald-700">{r.icon}</div>
                  <div className="mt-2">{r.name}</div>
                  <div className="text-xs text-muted-foreground">{r.role}</div>
                </CardContent>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={getNegativeNumericTextClass(value)}>{value}</div>
    </div>
  );
}




