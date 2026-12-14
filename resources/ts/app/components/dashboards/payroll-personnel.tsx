import { useState, useEffect, useMemo, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { DarbcoLayout, NotificationBellSlot } from "../darbco-layout";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import {
  LayoutDashboard, Wallet, Calculator, FileText, History, Plus, Search, Eye, Edit,
  Send, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Printer, Download, Save, X, Loader2,
} from "lucide-react";
import { User } from "../types";
import { toast } from "sonner";
import { jsPDF } from "jspdf";
import { useAppData } from "../../lib/app-data-context";
import {
  createPayrollSlip,
  fetchAppData,
  fetchAllPayrollProductionSources,
  fetchPayrollProductionAvailability,
  fetchPayrollSlip,
  fetchPayrollPersonnelDashboard,
  fetchPayrollPricingPreview,
  submitPayrollSlip,
  updatePayrollSlip,
  type AppNotification,
  type PayrollProductionAvailabilityRow,
  type PayrollPersonnelDashboardResponse,
} from "../../lib/api";
import { getAwaitingPreparationBeneficiaryCount } from "../../lib/payroll-preparation-count";
import { getPayrollManagementSlipDisplay } from "../../lib/payroll-management-display";
import { currentPayrollPeriodLabel, databaseDateKey, formatDatabaseDateTime, formatSystemDate, formatSystemDateTime, todaySystemDate } from "../../lib/date-time";
import { usePersistentState } from "../../lib/use-persistent-state";
import { getPayrollPersonnelSubmittedStatusDisplay, getPayrollWorkflowStatusDisplay } from "../../lib/payroll-personnel-status-display";
import { isPayrollSourceAvailableForSlip } from "../../lib/payroll-source-allocation";
import { PayrollPricingSnapshotDetails } from "../payroll-pricing-snapshot-details";
import {
  getPayrollCorrectionSectionId,
  PayrollCorrectionSectionNotice,
  PayrollCorrectionSummary,
  type PayrollCorrectionDiscrepancy,
} from "../payroll-correction-navigation";
import { PayrollPricingBreakdown, PayrollPricingSummary, usePayrollPricingPreview } from "../payroll-pricing-preview";
import { buildPayrollPricingSummaryDisplay } from "../../lib/payroll-pricing-summary-display";
import { formatExactPricingAmount, mapPayrollPricingSources } from "../../lib/payroll-pricing-snapshots";
import { formatPayrollCurrencyAmount, formatPayrollPricingAmount, formatPayrollQuantity } from "../../lib/payroll-pricing-display";
import { getNetSummaryToneClasses, getNegativeNumericTextClass } from "../../lib/numeric-value-display";
import {
  getPayrollPersonnelNavigationTarget,
  getPayrollPersonnelPageId,
  getPayrollPersonnelSidebarActiveId,
  getPayrollPersonnelTab,
  isPayrollPersonnelPageId,
} from "../../lib/payroll-personnel-navigation";
import { filterPayrollPersonnelRecords, filterPayrollPersonnelTableRecords, filterPayrollPreparationAvailabilityRows, getPayrollPersonnelRecordTab, paginatePayrollPersonnelRecords } from "../../lib/payroll-personnel-records";
import { navigateToReturnedPayrollSlip } from "../../lib/payroll-return-notification";

interface Props { user: User; onLogout: () => void }

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "payroll-management", label: "Payroll Management", icon: <Calculator className="h-4 w-4" /> },
];

export function PayrollPersonnelDashboard({ user, onLogout }: Props) {
  const { data } = useAppData();
  const [active, setActive] = usePersistentState("darbco.payrollPersonnel.active", "dashboard");
  const [prepareSignal, setPrepareSignal] = useState(0);
  const [prepareTarget, setPrepareTarget] = useState<PayrollPreparationSelection | null>(null);
  const [openPayrollSignal, setOpenPayrollSignal] = useState(0);
  const [openPayrollRequest, setOpenPayrollRequest] = useState<PayrollOpenRequest | null>(null);
  const [payrollRecords, setPayrollRecords] = useState<PayrollRecord[]>([]);
  const [selectedPayrollPeriod, setSelectedPayrollPeriod] = useState(currentPayrollPeriodLabel());
  const [availabilityRows, setAvailabilityRows] = useState<PayrollProductionAvailabilityRow[] | null>(null);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [availabilityReloadKey, setAvailabilityReloadKey] = useState(0);
  const beneficiaries = uniqueBeneficiaries((data?.beneficiaries ?? []).map(mapBeneficiary));
  const productionRecords = (data?.productionRecords ?? []).map(mapProductionRecord);
  const creditTransactions = (data?.creditTransactions ?? []).map(mapCreditTransaction);

  useEffect(() => {
    setPayrollRecords((data?.payrollSlips ?? []).map(mapPayrollSlip));
  }, [data?.payrollSlips]);

  useEffect(() => {
    const abortController = new AbortController();
    let active = true;
    setAvailabilityRows(null);
    setAvailabilityLoading(true);
    setAvailabilityError("");

    fetchPayrollProductionAvailability(selectedPayrollPeriod, abortController.signal)
      .then((response) => {
        if (!active) return;
        if (!Array.isArray(response.data)) {
          throw new Error("The production availability response was incomplete.");
        }
        setAvailabilityRows(response.data);
      })
      .catch((error: unknown) => {
        if (!active || abortController.signal.aborted) return;
        setAvailabilityError(error instanceof Error ? error.message : "Unable to load available production records.");
      })
      .finally(() => {
        if (active) setAvailabilityLoading(false);
      });

    return () => {
      active = false;
      abortController.abort();
    };
  }, [selectedPayrollPeriod, availabilityReloadKey]);

  const openPreparePayroll = (selection: PayrollPreparationSelection | null = null) => {
    setPrepareTarget(selection);
    setPrepareSignal((current) => current + 1);
    setActive("work");
  };

  const openExistingPayroll = async (slipId: number, action: "edit" | "view"): Promise<boolean> => {
    try {
      const record = mapPayrollSlip(await fetchPayrollSlip(slipId));
      const safeAction = action === "edit"
        && ((record.validationStatus === "Draft" && record.approvalStatus !== "Approved")
          || record.validationStatus === "Returned for Correction")
        ? "edit"
        : "view";
      const recordTab = getPayrollPersonnelRecordTab(record);
      const mode = recordTab === "history"
        ? "history"
        : recordTab === "submitted" || recordTab === "returned" ? recordTab : "work";

      setPayrollRecords((current) => [record, ...current.filter((item) => item.id !== record.id)]);
      setOpenPayrollRequest({ mode, action: safeAction, record });
      setOpenPayrollSignal((current) => current + 1);
      setActive(mode === "history" ? "beneficiary" : mode);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to open the saved payroll slip.");
      return false;
    }
  };

  const openReturnedPayrollNotification = (notification: AppNotification): Promise<boolean> => (
    navigateToReturnedPayrollSlip(notification, (slipId) => openExistingPayroll(slipId, "edit"))
  );

  useEffect(() => {
    if (!isPayrollPersonnelPageId(active) || !data) return;

    let isCurrent = true;
    let isRefreshing = false;
    const refreshPayrollSlips = async () => {
      if (!isCurrent || isRefreshing || document.visibilityState === "hidden") return;

      isRefreshing = true;
      try {
        const latestData = await fetchAppData("payroll_personnel");
        if (isCurrent) {
          setPayrollRecords((latestData.payrollSlips ?? []).map(mapPayrollSlip));
        }
      } catch {
        // Keep the latest successful payroll list visible if a read-only refresh fails.
      } finally {
        isRefreshing = false;
      }
    };

    void refreshPayrollSlips();
    const intervalId = window.setInterval(() => void refreshPayrollSlips(), 30_000);
    window.addEventListener("focus", refreshPayrollSlips);
    document.addEventListener("visibilitychange", refreshPayrollSlips);

    return () => {
      isCurrent = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshPayrollSlips);
      document.removeEventListener("visibilitychange", refreshPayrollSlips);
    };
  }, [active, data]);

  const supportedPeriods = Array.from(new Set([
    currentPayrollPeriodLabel(),
    ...payrollRecords.map((record) => record.period).filter(Boolean),
  ]));

  return (
    <DarbcoLayout
      user={user}
      onLogout={onLogout}
      navItems={NAV}
      active={getPayrollPersonnelSidebarActiveId(active)}
      onChange={(id) => setActive(getPayrollPersonnelNavigationTarget(id))}
      onNotificationNavigate={openReturnedPayrollNotification}
    >
      {active === "dashboard" && (
        <Dashboard
          onNavigate={setActive}
          selectedPeriod={selectedPayrollPeriod}
          onPeriodChange={setSelectedPayrollPeriod}
          supportedPeriods={supportedPeriods}
          availabilityRows={availabilityRows}
          availabilityLoading={availabilityLoading}
          availabilityError={availabilityError}
          onRefreshAvailability={() => setAvailabilityReloadKey((current) => current + 1)}
          onOpenPayroll={(slipId, action) => void openExistingPayroll(slipId, action)}
        />
      )}
      {isPayrollPersonnelPageId(active) && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2"><Calculator className="h-6 w-6 text-emerald-700" />Payroll Management</h1>
              <p className="text-muted-foreground text-sm">Prepare payrolls, address returned corrections, and view payroll history.</p>
            </div>
            <NotificationBellSlot />
          </div>
          <Tabs value={getPayrollPersonnelTab(active)} onValueChange={(tab) => setActive(getPayrollPersonnelPageId(tab))}>
            <TabsList className="grid w-full grid-cols-1 items-stretch gap-2 rounded-none bg-transparent p-0 sm:grid-cols-2 xl:grid-cols-4">
              <TabsTrigger
                value="prepare"
                className="h-auto min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
              >
                Prepare Payroll
              </TabsTrigger>
              <TabsTrigger
                value="submitted"
                className="h-auto min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
              >
                Submitted Payrolls
                {filterPayrollPersonnelRecords(payrollRecords, "submitted").length > 0 && (
                  <Badge className="border-transparent bg-sky-100 px-1.5 py-0 text-[11px] text-sky-800 data-[state=active]:bg-white/20 data-[state=active]:text-white">
                    {filterPayrollPersonnelRecords(payrollRecords, "submitted").length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger
                value="returned"
                className="h-auto min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
              >
                Returned Payrolls
                {filterPayrollPersonnelRecords(payrollRecords, "returned").length > 0 && (
                  <Badge className="border-transparent bg-amber-100 px-1.5 py-0 text-[11px] text-amber-800 data-[state=active]:bg-white/20 data-[state=active]:text-white">
                    {filterPayrollPersonnelRecords(payrollRecords, "returned").length}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger
                value="history"
                className="h-auto min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white"
              >
                Payroll History
              </TabsTrigger>
            </TabsList>
            <TabsContent value="prepare" forceMount className="mt-3 data-[state=inactive]:hidden">
              <BeneficiaryPayroll mode="work" user={user} beneficiaries={beneficiaries} productionRecords={productionRecords} creditTransactions={creditTransactions} payrollRecords={payrollRecords} setPayrollRecords={setPayrollRecords} prepareSignal={prepareSignal} prepareTarget={prepareTarget} openPayrollSignal={openPayrollSignal} openPayrollRequest={openPayrollRequest} showPageHeader={false} selectedPayrollPeriod={selectedPayrollPeriod} supportedPayrollPeriods={supportedPeriods} availabilityRows={availabilityRows} availabilityLoading={availabilityLoading} availabilityError={availabilityError} onPayrollPeriodChange={setSelectedPayrollPeriod} onRefreshAvailability={() => setAvailabilityReloadKey((current) => current + 1)} onPrepareEligibleBeneficiary={openPreparePayroll} onOpenPayroll={(slipId, action) => void openExistingPayroll(slipId, action)} />
            </TabsContent>
            <TabsContent value="submitted" forceMount className="mt-3 data-[state=inactive]:hidden">
              <BeneficiaryPayroll mode="submitted" user={user} beneficiaries={beneficiaries} productionRecords={productionRecords} creditTransactions={creditTransactions} payrollRecords={payrollRecords} setPayrollRecords={setPayrollRecords} prepareSignal={0} prepareTarget={null} openPayrollSignal={openPayrollSignal} openPayrollRequest={openPayrollRequest} showPageHeader={false} onOpenPayroll={(slipId, action) => void openExistingPayroll(slipId, action)} />
            </TabsContent>
            <TabsContent value="returned" forceMount className="mt-3 data-[state=inactive]:hidden">
              <BeneficiaryPayroll mode="returned" user={user} beneficiaries={beneficiaries} productionRecords={productionRecords} creditTransactions={creditTransactions} payrollRecords={payrollRecords} setPayrollRecords={setPayrollRecords} prepareSignal={0} prepareTarget={null} openPayrollSignal={openPayrollSignal} openPayrollRequest={openPayrollRequest} showPageHeader={false} onRefreshAvailability={() => setAvailabilityReloadKey((current) => current + 1)} onOpenPayroll={(slipId, action) => void openExistingPayroll(slipId, action)} />
            </TabsContent>
            <TabsContent value="history" forceMount className="mt-3 data-[state=inactive]:hidden">
              <BeneficiaryPayroll mode="history" user={user} beneficiaries={beneficiaries} productionRecords={productionRecords} creditTransactions={creditTransactions} payrollRecords={payrollRecords} setPayrollRecords={setPayrollRecords} prepareSignal={0} prepareTarget={null} openPayrollSignal={openPayrollSignal} openPayrollRequest={openPayrollRequest} showPageHeader={false} />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </DarbcoLayout>
  );
}

function Dashboard({ selectedPeriod, onPeriodChange, supportedPeriods, availabilityRows, availabilityLoading, availabilityError, onRefreshAvailability, onOpenPayroll }: {
  selectedPeriod: string;
  onPeriodChange: (period: string) => void;
  supportedPeriods: string[];
  availabilityRows: PayrollProductionAvailabilityRow[] | null;
  availabilityLoading: boolean;
  availabilityError: string;
  onRefreshAvailability: () => void;
  onOpenPayroll: (slipId: number, action: "edit" | "view") => void;
}) {
  const [dashboardData, setDashboardData] = useState<PayrollPersonnelDashboardResponse | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const abortController = new AbortController();
    let active = true;
    let refreshing = false;
    setDashboardData(null);
    setDashboardError("");
    setDashboardLoading(true);

    const refreshDashboard = async () => {
      if (!active || refreshing || document.visibilityState === "hidden") {
        return;
      }

      refreshing = true;
      try {
        const nextDashboardData = await fetchPayrollPersonnelDashboard(selectedPeriod, abortController.signal);
        if (active) {
          setDashboardData(nextDashboardData);
          setDashboardError("");
        }
      } catch (error) {
        if (active && !abortController.signal.aborted) {
          setDashboardError(error instanceof Error ? error.message : "Unable to load the payroll dashboard.");
        }
      } finally {
        if (active) setDashboardLoading(false);
        refreshing = false;
      }
    };

    void refreshDashboard();
    const intervalId = window.setInterval(() => void refreshDashboard(), 30000);
    window.addEventListener("focus", refreshDashboard);
    document.addEventListener("visibilitychange", refreshDashboard);

    return () => {
      active = false;
      abortController.abort();
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshDashboard);
      document.removeEventListener("visibilitychange", refreshDashboard);
    };
  }, [selectedPeriod, refreshKey]);

  const availabilitySummaryState = availabilityError
    ? "error"
    : availabilityLoading || !availabilityRows
      ? "loading"
      : "ready";
  const awaitingPreparationCount = getAwaitingPreparationBeneficiaryCount(
    availabilityRows,
    availabilitySummaryState,
  );
  const handleRefresh = () => {
    onRefreshAvailability();
    setRefreshKey((current) => current + 1);
  };
  const financialSummary = dashboardData?.financial_summary;
  const returnedPayrolls = dashboardData?.action_required ?? [];
  const recentPayrolls = dashboardData?.recent_payrolls ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2">
            <LayoutDashboard className="h-6 w-6 text-emerald-700" />Payroll Dashboard
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Monitor payroll preparation, corrections, and processing progress.</p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end">
          <span className="text-sm text-muted-foreground">{formatSystemDate()}</span>
          <Select value={selectedPeriod} onValueChange={onPeriodChange}>
            <SelectTrigger aria-label="Payroll period" className="h-9 w-full sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {supportedPeriods.map((period) => (
                <SelectItem key={period} value={period}>{period}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={handleRefresh} disabled={availabilityLoading || dashboardLoading}>
            {availabilityLoading || dashboardLoading ? "Refreshing…" : "Refresh"}
          </Button>
          <NotificationBellSlot />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Awaiting Preparation"
          value={awaitingPreparationCount === null ? "—" : String(awaitingPreparationCount)}
          subtext={availabilitySummaryState === "loading"
            ? "Loading selected period…"
            : availabilitySummaryState === "error"
              ? "Selected period unavailable"
              : `Eligible beneficiaries · ${selectedPeriod}`}
          color="amber"
          icon={<Calculator className="h-5 w-5" />}
        />
        <KpiCard
          label="Draft Payroll"
          value={dashboardData ? String(dashboardData.counts.draft) : "—"}
          subtext={`Saved draft slips · ${selectedPeriod}`}
          color="violet"
          icon={<FileText className="h-5 w-5" />}
        />
        <KpiCard
          label="For Validation"
          value={dashboardData ? String(dashboardData.counts.for_validation) : "—"}
          subtext={`Submitted to Finance · ${selectedPeriod}`}
          color="sky"
          icon={<Send className="h-5 w-5" />}
        />
        <KpiCard
          label="Approved Payroll"
          value={dashboardData ? String(dashboardData.counts.approved) : "—"}
          subtext={`Final approval complete · ${selectedPeriod}`}
          color="emerald"
          icon={<Wallet className="h-5 w-5" />}
        />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-2">
        <Card className="h-full border-slate-200 shadow-sm">
          <div className="px-5 pt-5">
            <h2 className="font-semibold">Payroll Financial Summary</h2>
            <p className="mt-1 text-sm text-muted-foreground">Approved payrolls · {selectedPeriod}</p>
          </div>
          <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-3">
            <FinancialSummaryMetric
              label="Total Gross Income"
              value={financialSummary ? formatPayrollCurrencyAmount(financialSummary.gross_income, "PHP") : "—"}
            />
            <FinancialSummaryMetric
              label="Total Deductions"
              value={financialSummary ? formatPayrollCurrencyAmount(financialSummary.total_deductions, "PHP") : "—"}
            />
            <FinancialSummaryMetric
              label="Total Net Payroll"
              value={financialSummary ? formatPayrollCurrencyAmount(financialSummary.net_payroll, "PHP") : "—"}
              emphasize
            />
          </div>
        </Card>

        <Card className="h-full border-slate-200 shadow-sm">
          <div className="px-5 pt-5">
            <h2 className="font-semibold">Payrolls Requiring Correction</h2>
            <p className="mt-1 text-sm text-muted-foreground">Returned payroll slips · {selectedPeriod}</p>
          </div>
          <div className="p-5 pt-4">
            {dashboardError && !dashboardData ? (
              <p className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{dashboardError}</p>
            ) : dashboardLoading && !dashboardData ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-muted-foreground">Loading payroll records…</p>
            ) : returnedPayrolls.length === 0 ? (
              <div className="rounded-lg border border-dashed border-emerald-200 bg-emerald-50/60 px-4 py-7 text-center">
                <p className="font-semibold text-emerald-900">No returned payrolls</p>
                <p className="mt-1 text-sm text-muted-foreground">No payroll slips require correction at this time.</p>
              </div>
            ) : (
              <div className="max-h-[360px] space-y-3 overflow-y-auto pr-1">
                {returnedPayrolls.map((record) => (
                  <div key={record.id} className="flex flex-col gap-3 rounded-lg border border-amber-200/80 bg-amber-50/50 p-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-semibold text-slate-900">{record.slip_no}</span>
                        <Badge className="border-transparent bg-amber-100 text-amber-800">Returned for Correction</Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-700">{record.beneficiary_name}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Returned Date: {formatDashboardDate(record.returned_at)}</p>
                      <p className="mt-2 break-words text-sm text-slate-600">{record.return_remarks?.trim() || record.return_reason?.trim() || "Review the requested corrections in this payroll slip."}</p>
                    </div>
                    <Button type="button" size="sm" className="shrink-0 self-start" onClick={() => onOpenPayroll(record.id, "edit")}>
                      <Edit className="h-4 w-4" />Review &amp; Correct
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="border-slate-200 shadow-sm">
        <div className="px-5 pt-5">
          <h2 className="font-semibold">Recent Payroll Activities</h2>
          <p className="mt-1 text-sm text-muted-foreground">Latest payroll records · {selectedPeriod}</p>
        </div>
        <div className="overflow-x-auto p-5 pt-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payroll Slip No.</TableHead>
                <TableHead>Beneficiary Name</TableHead>
                <TableHead className="whitespace-nowrap">Last Updated</TableHead>
                <TableHead className="whitespace-nowrap text-right">Net Income</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {dashboardError && !dashboardData ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center text-rose-700">{dashboardError}</TableCell></TableRow>
              ) : dashboardLoading && !dashboardData ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">Loading payroll records…</TableCell></TableRow>
              ) : recentPayrolls.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">No payroll records for {selectedPeriod}.</TableCell></TableRow>
              ) : (
                recentPayrolls.map((record) => (
                  <TableRow key={record.id}>
                    <TableCell className="font-medium">{record.slip_no}</TableCell>
                    <TableCell>{record.beneficiary_name}</TableCell>
                    <TableCell className="whitespace-nowrap">{record.updated_at ? formatDatabaseDateTime(record.updated_at, { month: "short" }) : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-medium">{formatPayrollCurrencyAmount(record.net_income, "PHP")}</TableCell>
                    <TableCell><PayrollDashboardStatusBadge validationStatus={record.validation_status} approvalStatus={record.approval_status} /></TableCell>
                    <TableCell className="text-right">
                      <Button type="button" size="sm" variant="outline" onClick={() => onOpenPayroll(record.id, "view")}>
                        <Eye className="h-4 w-4" />View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
function KpiCard({ label, value, subtext, color, icon }: { label: string; value: string; subtext: string; color: "amber" | "violet" | "sky" | "emerald"; icon: ReactNode }) {
  const colorClasses = {
    amber: { background: "bg-amber-100", text: "text-amber-700" },
    violet: { background: "bg-violet-100", text: "text-violet-700" },
    sky: { background: "bg-sky-100", text: "text-sky-700" },
    emerald: { background: "bg-emerald-100", text: "text-emerald-700" },
  }[color];

  return (
    <Card className="h-full border-slate-200 shadow-sm">
      <CardContent className="flex h-full items-start gap-4 p-5">
        <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${colorClasses.background} ${colorClasses.text}`} aria-hidden="true">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 text-xs text-muted-foreground">{label}</div>
          <div className={`break-words text-2xl font-bold sm:text-3xl ${colorClasses.text} ${getNegativeNumericTextClass(value)}`}>{value}</div>
          <div className="mt-1 text-xs text-muted-foreground">{subtext}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function FinancialSummaryMetric({ label, value, emphasize = false }: { label: string; value: string; emphasize?: boolean }) {
  const tone = getNetSummaryToneClasses(value);

  return (
    <div className={emphasize ? `rounded-lg border border-slate-200 p-4 ${tone.container}` : "rounded-lg border border-slate-200 bg-slate-50/70 p-4"}>
      <p className={emphasize ? `text-xs font-medium ${tone.text}` : "text-xs font-medium text-muted-foreground"}>{label}</p>
      <p className={emphasize ? `mt-2 break-words text-xl font-bold sm:text-2xl ${tone.text}` : `mt-2 break-words text-lg font-semibold text-slate-900 ${getNegativeNumericTextClass(value)}`}>{value}</p>
    </div>
  );
}

function PayrollDashboardStatusBadge({ validationStatus, approvalStatus }: { validationStatus: string; approvalStatus: string }) {
  const status = getPayrollWorkflowStatusDisplay(validationStatus, approvalStatus);
  const toneClass = {
    draft: "bg-violet-100 text-violet-800",
    finance: "bg-sky-100 text-sky-800",
    manager: "bg-amber-100 text-amber-800",
    approved: "bg-emerald-100 text-emerald-800",
    returned: "bg-rose-100 text-rose-800",
    rejected: "bg-slate-100 text-slate-700",
    unknown: "bg-slate-100 text-slate-700",
  }[status.tone];

  return <Badge className={`border-transparent ${toneClass}`}>{status.label}</Badge>;
}

function formatDashboardDate(value: string | null): string {
  return value ? formatSystemDate(databaseDateKey(value), { month: "short" }) : "—";
}

function CurrencyInput({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className="relative ml-auto w-32">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">&#8369;</span>
      <Input
        aria-label={label}
        type="number"
        min="0"
        step="0.01"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onWheel={(event) => event.currentTarget.blur()}
        className="h-8 pl-7 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
    </div>
  );
}

function formatExactAmount(value: string | null | undefined, currency: "PHP" | "USD"): string {
  if (value == null || value === "") return "—";
  const match = value.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return `${currency} ${value}`;
  const whole = match[1].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${whole}${match[2] ? `.${match[2]}` : ""}`;
}

type PayrollRecord = {
  id: number;
  slipNo: string;
  period: string;
  beneficiary: string;
  beneficiaryId?: number;
  beneficiaryCode?: string;
  beneficiaryContactNumber?: string;
  beneficiaryAddress?: string;
  payrollDate?: string;
  productionRecordId?: number;
  productionSources?: Array<{ sourceTable: string; id: number }>;
  harvestDate: string;
  totalBoxes: number;
  grossIncome: number;
  grossAmountExact?: string | null;
  totalDeductions: number;
  totalDeductionsExact?: string | null;
  netIncome: number;
  netAmountExact?: string | null;
  validationStatus: string;
  approvalStatus: string;
  classABoxes?: number;
  classBBoxes?: number;
  specialBoxes?: number;
  classAPrice?: number | null;
  classBPrice?: number | null;
  classABigHandsPrice?: number | null;
  classASmallHandsPrice?: number | null;
  classACpsPrice?: number | null;
  classBBigHandsPrice?: number | null;
  classBSmallHandsPrice?: number | null;
  classBCpsPrice?: number | null;
  specialPrice?: number | null;
  classABigHands?: number;
  classASmallHands?: number;
  classACps?: number;
  classBBigHands?: number;
  classBSmallHands?: number;
  classBCps?: number;
  creditDeduction?: number;
  previousBalance?: number;
  laborCost?: number;
  otherDeductions?: number;
  otherDeductionItems?: OtherAuthorizedDeductionItem[];
  preparedByName?: string;
  validatedByName?: string;
  approvedByName?: string;
  returnCategory?: string;
  returnReason?: string;
  returnRemarks?: string;
  correctionDiscrepancies?: PayrollCorrectionDiscrepancy[];
  returnedByName?: string;
  returnedAt?: string;
  returnedDate?: string;
  submittedAt?: string;
  resubmittedAt?: string;
  resubmissionCount?: number;
  pricingCalculationRuleId?: string | null;
  exactGrossPhp?: string | null;
  grossRoundingAdjustmentPhp?: string | null;
  pricingSources?: Array<Record<string, unknown>>;
  pricingMode?: "manager_usd" | "legacy_php";
  sourceEligibilityFingerprint?: string;
  managerPreviousBalance?: string;
  managerLaborCost?: string;
};

type PayrollPreparationSelection = {
  beneficiaryId: number;
  beneficiaryName: string;
  beneficiaryCode: string;
  payrollPeriod: string;
};

type PayrollOpenRequest = {
  mode: "work" | "submitted" | "returned" | "history";
  action: "edit" | "view";
  record: PayrollRecord;
};

type OtherAuthorizedDeductionItem = {
  type: string;
  amount: number | string;
};

type BeneficiaryOption = { id: string; dbId: number; code: string; name: string; contactNumber?: string; address?: string };
type PayrollProductionRecord = {
  dbId: number;
  sourceTable: string;
  refNo: string;
  beneficiaryId?: number;
  beneficiaryName: string;
  harvestDate: string;
  classA: number;
  classB: number;
  special: number;
  total: number;
  classA_big: number;
  classA_small: number;
  classA_cp: number;
  classB_big: number;
  classB_small: number;
  classB_cp: number;
};
type PayrollCreditMaterial = {
  refNo: string;
  dateIssued: string;
  beneficiaryName: string;
  beneficiaryAccountId: string;
  materialName: string;
  quantity: number;
  unit: string;
  amountCharged: number;
  status: string;
  remaining: number;
  deductionAmount: number;
};

const DEFAULT_DEDUCTION_TYPES = ["SSS", "Pag-IBIG", "Other Approved Deductions"];
const MIN_AUTHORIZED_DEDUCTION_AMOUNT = 1;

function mapBeneficiary(row: any): BeneficiaryOption {
  return {
    id: String(row.id),
    dbId: Number(row.id),
    code: String(row.code ?? row.beneficiary_code ?? row.id),
    name: formatBeneficiaryDisplayName(row.name ?? row.full_name ?? ""),
    contactNumber: String(row.contact_number ?? row.contact ?? "").trim(),
    address: String(row.address ?? "").trim(),
  };
}

function uniqueBeneficiaries(rows: BeneficiaryOption[]) {
  const byId = new Map<number, BeneficiaryOption>();
  rows.forEach((row) => {
    if (!Number.isInteger(row.dbId) || row.dbId < 1) return;
    byId.set(row.dbId, row);
  });
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function formatBeneficiaryDisplayName(name: string) {
  const cleanName = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!cleanName || cleanName.includes(",")) return cleanName;

  const parts = cleanName.split(" ");
  if (parts.length < 2) return cleanName;

  const firstName = parts[0];
  const middleParts = parts.slice(1, -1);
  let lastNameParts = [parts[parts.length - 1]];
  const surnamePrefixes = ["de", "del", "dela", "de la", "van", "von", "san", "santa"];
  const possiblePrefix = middleParts[middleParts.length - 1]?.toLowerCase();

  if (possiblePrefix && surnamePrefixes.includes(possiblePrefix)) {
    lastNameParts = [middleParts.pop() as string, ...lastNameParts];
  }

  const middleInitial = middleParts.length > 0 ? `${middleParts[0].replace(".", "").charAt(0).toUpperCase()}.` : "";
  return `${lastNameParts.join(" ")}, ${[firstName, middleInitial].filter(Boolean).join(" ")}`;
}

function mapPayrollSlip(row: any): PayrollRecord {
  const classABoxes = Number(row.class_a_boxes ?? 0);
  const classBBoxes = Number(row.class_b_boxes ?? 0);
  const specialBoxes = Number(row.special_boxes ?? row.special_product_boxes ?? 0);
  const otherDeductionItems = (Array.isArray(row.deductions) ? row.deductions : [])
    .map((deduction: any) => ({
      type: String(deduction.deduction_type ?? deduction.type ?? "Other Authorized Deduction"),
      amount: Number(deduction.amount ?? 0),
    }))
    .filter((deduction) => deduction.amount > 0);

  return {
    id: Number(row.id),
    slipNo: String(row.slip_no ?? row.slipNo ?? row.id),
    period: row.payroll_period ?? row.period ?? "",
    beneficiary: row.beneficiary_name ?? row.beneficiary ?? "",
    beneficiaryId: Number(row.beneficiary_id) || undefined,
    beneficiaryCode: row.beneficiary_code ?? "",
    beneficiaryContactNumber: row.beneficiary_contact_number ?? row.contact_number ?? "",
    beneficiaryAddress: row.beneficiary_address ?? row.address ?? "",
    payrollDate: row.payroll_date
      ? databaseDateKey(row.payroll_date)
      : row.created_at ? databaseDateKey(row.created_at) : "",
    productionRecordId: Number(row.production_record_id ?? row.production_box_record_id) || undefined,
    productionSources: Array.isArray(row.production_sources)
      ? row.production_sources.map((source: any) => ({ sourceTable: String(source.source_table ?? ""), id: Number(source.id) })).filter((source: { sourceTable: string; id: number }) => source.sourceTable && source.id > 0)
      : [],
    harvestDate: row.harvest_date ? String(row.harvest_date).slice(0, 10) : databaseDateKey(row.created_at ?? todaySystemDate()),
    totalBoxes: Number(row.total_boxes ?? classABoxes + classBBoxes + specialBoxes),
    grossIncome: Number(row.gross_amount ?? row.gross_income ?? 0),
    grossAmountExact: row.gross_amount == null && row.gross_income == null ? null : String(row.gross_amount ?? row.gross_income),
    totalDeductions: Number(row.total_deductions ?? 0),
    totalDeductionsExact: row.total_deductions == null ? null : String(row.total_deductions),
    netIncome: Number(row.net_amount ?? row.net_income ?? 0),
    netAmountExact: row.net_amount == null && row.net_income == null ? null : String(row.net_amount ?? row.net_income),
    validationStatus: row.validation_status ?? "Draft",
    approvalStatus: row.approval_status ?? "Pending Approval",
    classABoxes,
    classBBoxes,
    specialBoxes,
    classAPrice: row.class_a_price == null ? null : Number(row.class_a_price),
    classBPrice: row.class_b_price == null ? null : Number(row.class_b_price),
    classABigHandsPrice: row.class_a_big_hands_price == null ? null : Number(row.class_a_big_hands_price),
    classASmallHandsPrice: row.class_a_small_hands_price == null ? null : Number(row.class_a_small_hands_price),
    classACpsPrice: row.class_a_cps_price == null ? null : Number(row.class_a_cps_price),
    classBBigHandsPrice: row.class_b_big_hands_price == null ? null : Number(row.class_b_big_hands_price),
    classBSmallHandsPrice: row.class_b_small_hands_price == null ? null : Number(row.class_b_small_hands_price),
    classBCpsPrice: row.class_b_cps_price == null ? null : Number(row.class_b_cps_price),
    classABigHands: Number(row.production_reconciliation?.source_quantities?.class_a_big_hands ?? 0),
    classASmallHands: Number(row.production_reconciliation?.source_quantities?.class_a_small_hands ?? 0),
    classACps: Number(row.production_reconciliation?.source_quantities?.class_a_cps ?? 0),
    classBBigHands: Number(row.production_reconciliation?.source_quantities?.class_b_big_hands ?? 0),
    classBSmallHands: Number(row.production_reconciliation?.source_quantities?.class_b_small_hands ?? 0),
    classBCps: Number(row.production_reconciliation?.source_quantities?.class_b_cps ?? 0),
    specialPrice: row.special_price == null ? null : Number(row.special_price),
    creditDeduction: Number(row.credit_deduction ?? row.material_deduction ?? 0),
    previousBalance: Number(row.previous_balance ?? 0),
    laborCost: Number(row.labor_cost ?? 0),
    otherDeductions: Number(row.other_deductions ?? 0),
    otherDeductionItems,
    preparedByName: row.prepared_by_name ?? "",
    validatedByName: row.validated_by_name ?? "",
    approvedByName: row.approved_by_name ?? "",
    returnCategory: row.return_category ?? "",
    returnReason: row.return_reason ?? "",
    returnRemarks: row.return_remarks ?? "",
    correctionDiscrepancies: Array.isArray(row.correction_discrepancies)
      ? row.correction_discrepancies
        .filter((item: any) => item && typeof item.key === "string")
        .map((item: any) => ({
          key: item.key,
          reason: typeof item.reason === "string" ? item.reason : "",
          sourceRecords: Array.isArray(item.source_records)
            ? item.source_records.filter((source: any) => source && typeof source.source_table === "string").map((source: any) => ({
              sourceTable: source.source_table,
              sourceRecordId: Number(source.source_record_id) || 0,
              sourceReference: typeof source.source_reference === "string" ? source.source_reference : "Production record",
              status: typeof source.status === "string" ? source.status : "",
              sourceCorrectionReason: typeof source.source_correction_reason === "string" ? source.source_correction_reason : null,
              correctedByName: typeof source.corrected_by_name === "string" ? source.corrected_by_name : null,
            }))
            : [],
        }))
      : [],
    returnedByName: row.returned_by_name ?? "",
    returnedAt: row.returned_at ? formatDatabaseDateTime(row.returned_at) : "",
    returnedDate: row.returned_at ? formatSystemDate(databaseDateKey(row.returned_at), { month: "short" }) : "",
    submittedAt: row.submitted_at ? formatSystemDate(databaseDateKey(row.submitted_at), { month: "short" }) : "",
    resubmittedAt: row.resubmitted_at ? formatDatabaseDateTime(row.resubmitted_at) : "",
    resubmissionCount: Number(row.resubmission_count ?? 0),
    pricingCalculationRuleId: row.pricing_calculation_rule_id == null ? null : String(row.pricing_calculation_rule_id),
    exactGrossPhp: row.exact_gross_php == null ? null : String(row.exact_gross_php),
    grossRoundingAdjustmentPhp: row.gross_rounding_adjustment_php == null ? null : String(row.gross_rounding_adjustment_php),
    pricingSources: Array.isArray(row.pricing_sources) ? row.pricing_sources : [],
    pricingMode: row.pricing_calculation_rule_id ? "manager_usd" : "legacy_php",
  };
}

function mapProductionRecord(row: any): PayrollProductionRecord {
  const classABig = Number(row.class_a_big_hands ?? row.class_a_big ?? 0);
  const classASmall = Number(row.class_a_small_hands ?? row.class_a_small ?? 0);
  const classACp = Number(row.class_a_cps ?? row.class_a_cp ?? 0);
  const classBBig = Number(row.class_b_big_hands ?? row.class_b_big ?? 0);
  const classBSmall = Number(row.class_b_small_hands ?? row.class_b_small ?? 0);
  const classBCp = Number(row.class_b_cps ?? row.class_b_cp ?? 0);
  const classA = classABig + classASmall + classACp;
  const classB = classBBig + classBSmall + classBCp;
  const special = Number(row.special_total ?? row.special_product ?? row.special ?? 0);

  return {
    dbId: Number(row.id),
    sourceTable: String(row.source_table ?? "production_records"),
    refNo: String(row.record_no ?? row.reference_no ?? row.id),
    beneficiaryId: Number(row.beneficiary_id) || undefined,
    beneficiaryName: row.beneficiary_name ?? "",
    harvestDate: String(row.harvest_date ?? row.packing_date ?? row.production_date ?? "").slice(0, 10),
    classA,
    classB,
    special,
    total: Number(row.total_boxes ?? classA + classB + special),
    classA_big: classABig,
    classA_small: classASmall,
    classA_cp: classACp,
    classB_big: classBBig,
    classB_small: classBSmall,
    classB_cp: classBCp,
  };
}

function mapCreditTransaction(row: any): PayrollCreditMaterial {
  const deductions = Array.isArray(row.deductions) ? row.deductions : [];
  const deductionAmount = deductions.reduce((sum: number, deduction: any) => sum + Number(deduction.amount ?? 0), 0);

  return {
    refNo: String(row.credit_no ?? row.release_reference_no ?? row.id),
    dateIssued: String(row.credit_date ?? row.created_at ?? "").slice(0, 10),
    beneficiaryName: row.beneficiary_name ?? row.beneficiary ?? "",
    beneficiaryAccountId: String(row.beneficiary_account_id ?? ""),
    materialName: row.material_name ?? row.material ?? "",
    quantity: Number(row.quantity ?? 0),
    unit: row.unit ?? "",
    amountCharged: Number(row.amount ?? row.amount_charged ?? 0),
    status: row.status ?? "Pending",
    remaining: Number(row.remaining_balance ?? row.remaining ?? 0),
    deductionAmount,
  };
}

function payrollPeriodRange(period: string): { start: Date; end: Date } | null {
  const match = period.match(/([A-Za-z]+)\s+(\d{1,2})-(\d{1,2}),\s*(\d{4})/);
  if (!match) return null;
  const start = new Date(`${match[1]} ${match[2]}, ${match[4]} 00:00:00`);
  const end = new Date(`${match[1]} ${match[3]}, ${match[4]} 23:59:59`);
  return Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) ? null : { start, end };
}

function currentUserId(user: User) {
  const id = Number(user.id);
  return Number.isFinite(id) ? id : undefined;
}

function payrollPayload(record: PayrollRecord, user: User) {
  const shared = {
    slip_no: record.slipNo,
    beneficiary_id: record.beneficiaryId ?? 0,
    beneficiary_name: record.beneficiary,
    beneficiary_code: record.beneficiaryCode,
    beneficiary_contact_number: record.beneficiaryContactNumber,
    beneficiary_address: record.beneficiaryAddress,
    production_record_id: record.productionRecordId,
    production_sources: (record.productionSources ?? []).map((source) => ({ source_table: source.sourceTable, id: source.id })),
    payroll_period: record.period,
    harvest_date: record.harvestDate,
    class_a_boxes: record.classABoxes ?? 0,
    class_b_boxes: record.classBBoxes ?? 0,
    special_boxes: record.specialBoxes ?? 0,
    class_a_big_hands: record.classABigHands ?? 0,
    class_a_small_hands: record.classASmallHands ?? 0,
    class_a_cps: record.classACps ?? 0,
    class_b_big_hands: record.classBBigHands ?? 0,
    class_b_small_hands: record.classBSmallHands ?? 0,
    class_b_cps: record.classBCps ?? 0,
    previous_balance: record.previousBalance ?? 0,
    labor_cost: record.laborCost ?? 0,
    validation_status: record.validationStatus,
    approval_status: record.approvalStatus,
    user_id: currentUserId(user),
    user_name: user.name,
  };

  if (record.pricingMode === "manager_usd") {
    return {
      ...shared,
      pricing_mode: "manager_usd" as const,
      source_eligibility_fingerprint: record.sourceEligibilityFingerprint,
      previous_balance: record.managerPreviousBalance ?? String(record.previousBalance ?? 0),
      labor_cost: record.managerLaborCost ?? String(record.laborCost ?? 0),
      other_deduction_items: (record.otherDeductionItems ?? []).map((deduction) => ({
        type: String(deduction.type ?? "").trim() || "Other Authorized Deduction",
        amount: String(deduction.amount),
      })).filter((deduction) => Number(deduction.amount) > 0),
    };
  }

  return {
    ...shared,
    class_a_price: record.classAPrice ?? 0,
    class_b_price: record.classBPrice ?? 0,
    class_a_big_hands_price: record.classABigHandsPrice,
    class_a_small_hands_price: record.classASmallHandsPrice,
    class_a_cps_price: record.classACpsPrice,
    class_b_big_hands_price: record.classBBigHandsPrice,
    class_b_small_hands_price: record.classBSmallHandsPrice,
    class_b_cps_price: record.classBCpsPrice,
    special_price: record.specialPrice ?? 0,
    material_deduction: record.creditDeduction ?? 0,
    other_deductions: record.otherDeductions ?? 0,
    other_deduction_items: record.otherDeductionItems ?? [],
    gross_amount: record.grossIncome,
    credit_deduction: record.creditDeduction ?? 0,
    total_deductions: record.totalDeductions,
    net_amount: record.netIncome,
  };
}

type PayrollAuditRecord = {
  id: number;
  slipNo: string;
  action: "Created" | "Edited" | "Submitted" | "Resubmitted";
  account: string;
  role: string;
  timestamp: string;
  remarks: string;
};

function EligiblePayrollPreparationSection({
  selectedPeriod,
  supportedPeriods,
  rows,
  isLoading,
  error,
  onPeriodChange,
  onRefresh,
  onPrepare,
  onOpenPayroll,
}: {
  selectedPeriod: string;
  supportedPeriods: string[];
  rows: PayrollProductionAvailabilityRow[] | null;
  isLoading: boolean;
  error: string;
  onPeriodChange: (period: string) => void;
  onRefresh: () => void;
  onPrepare: (selection: PayrollPreparationSelection) => void;
  onOpenPayroll: (slipId: number, action: "edit" | "view") => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const prepareRows = filterPayrollPreparationAvailabilityRows(rows ?? []);
  const filteredRows = prepareRows.filter((row) => {
    if (!query) return true;
    const searchableValues = [
      row.beneficiary_name,
      row.beneficiary_code,
      String(row.beneficiary_id),
      ...row.existing_slips.map((slip) => slip.slip_no),
    ];

    return searchableValues.some((value) => value.toLowerCase().includes(query));
  });

  return (
    <Card className="gap-0">
      <CardHeader className="flex flex-col gap-3 p-4 pb-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Payroll Preparation</CardTitle>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <Select value={selectedPeriod} onValueChange={onPeriodChange}>
            <SelectTrigger aria-label="Payroll period" className="h-9 w-full sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {supportedPeriods.map((period) => (
                <SelectItem key={period} value={period}>{period}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={onRefresh} disabled={isLoading}>
            {isLoading ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search beneficiaries"
            placeholder="Search beneficiaries or payroll slip..."
            className="h-9 pl-8"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {isLoading ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading payroll availability…</p>
        ) : error ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-sm text-red-700">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={onRefresh}>Try again</Button>
          </div>
        ) : !rows ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Payroll availability is not loaded.</p>
        ) : filteredRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {query ? "No beneficiaries match your search." : "No eligible records or saved payroll slips for this period."}
          </p>
        ) : (
          <Table className="w-full min-w-[960px] table-fixed">
            <colgroup>
              <col className="w-[30%]" />
              <col className="w-[15%]" />
              <col className="w-[20%]" />
              <col className="w-[20%]" />
              <col className="w-[15%] min-w-[160px]" />
            </colgroup>
            <TableHeader>
                <TableRow>
                  <TableHead className="px-3 py-3">Beneficiary</TableHead>
                  <TableHead className="px-3 py-3 text-center">Production Records</TableHead>
                  <TableHead className="px-3 py-3">Latest Production</TableHead>
                  <TableHead className="px-3 py-3">Status</TableHead>
                  <TableHead className="px-3 py-3 text-right">Action</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {filteredRows.map((row) => (
                  <TableRow key={row.beneficiary_id}>
                    <TableCell className="min-w-0 px-3 py-3">
                      <div className="whitespace-normal break-words font-medium">{row.beneficiary_name || "Beneficiary"}</div>
                      {row.beneficiary_code && <div className="whitespace-normal break-words text-xs text-muted-foreground">{row.beneficiary_code}</div>}
                    </TableCell>
                    <TableCell className="px-3 py-3 text-center tabular-nums">{formatPayrollQuantity(row.available_record_count)}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-3">{formatDashboardDate(row.latest_production_date)}</TableCell>
                    <TableCell className="px-3 py-3">
                      <div className="flex flex-col items-start gap-1.5">
                        {row.existing_slips.length > 0 ? row.existing_slips.map((slip) => {
                          const display = getPayrollManagementSlipDisplay(slip);
                          const badgeClass = {
                            draft: "bg-slate-100 text-slate-700",
                            finance: "bg-violet-100 text-violet-700",
                            manager: "bg-sky-100 text-sky-700",
                            approved: "bg-emerald-100 text-emerald-700",
                            returned: "bg-amber-100 text-amber-700",
                            rejected: "bg-red-100 text-red-700",
                            unknown: "bg-slate-100 text-slate-700",
                          }[display.tone];

                          return <Badge key={slip.id} className={badgeClass}>{display.label}</Badge>;
                        }) : row.requires_review ? (
                          <Badge variant="outline" className="border-amber-200 text-amber-800">Review Required</Badge>
                        ) : row.available_record_count > 0 ? (
                          <Badge className="border-transparent bg-amber-100 text-amber-800">Awaiting Preparation</Badge>
                        ) : <span className="text-sm text-muted-foreground">—</span>}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3 text-right">
                      <div className="flex flex-col items-end gap-2">
                        {row.existing_slips.length > 1 && (
                          <p className="max-w-full whitespace-normal text-right text-xs font-medium text-amber-700">
                            Multiple payroll slips exist for this beneficiary and period. Choose a specific slip.
                          </p>
                        )}
                        {row.requires_review && (
                          <p className="max-w-full whitespace-normal text-right text-xs font-medium text-amber-700">
                            Production sources need review before payroll preparation.
                          </p>
                        )}
                        {row.existing_slips.length > 0 ? (
                          <div className="flex w-full flex-col items-end gap-2">
                            {row.existing_slips.map((slip) => {
                              const display = getPayrollManagementSlipDisplay(slip);

                              return (
                                <div key={slip.id} className="flex min-w-0 flex-col items-end gap-1">
                                  <span className="max-w-full break-all text-right text-xs text-muted-foreground">{slip.slip_no}</span>
                                  <Button type="button" variant="outline" size="sm" className="h-8 whitespace-nowrap" onClick={() => onOpenPayroll(slip.id, display.action)}>
                                    {display.actionLabel}
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        ) : row.requires_review ? (
                          <span className="text-right text-sm text-muted-foreground">Review before preparing</span>
                        ) : row.available_record_count > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            className="h-8 whitespace-nowrap bg-emerald-600 hover:bg-emerald-700"
                            onClick={() => onPrepare({
                              beneficiaryId: row.beneficiary_id,
                              beneficiaryName: row.beneficiary_name,
                              beneficiaryCode: row.beneficiary_code,
                              payrollPeriod: selectedPeriod,
                            })}
                          >
                            Prepare Payroll
                          </Button>
                        ) : <span className="text-sm text-muted-foreground">—</span>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function BeneficiaryPayroll({ mode, user, beneficiaries, productionRecords, creditTransactions, payrollRecords, setPayrollRecords, prepareSignal, prepareTarget, openPayrollSignal, openPayrollRequest, showPageHeader = true, selectedPayrollPeriod, supportedPayrollPeriods, availabilityRows, availabilityLoading, availabilityError, onPayrollPeriodChange, onRefreshAvailability, onPrepareEligibleBeneficiary, onOpenPayroll }: {
  mode: "work" | "submitted" | "returned" | "history";
  user: User;
  beneficiaries: BeneficiaryOption[];
  productionRecords: PayrollProductionRecord[];
  creditTransactions: PayrollCreditMaterial[];
  payrollRecords: PayrollRecord[];
  setPayrollRecords: Dispatch<SetStateAction<PayrollRecord[]>>;
  prepareSignal: number;
  prepareTarget: PayrollPreparationSelection | null;
  openPayrollSignal: number;
  openPayrollRequest: PayrollOpenRequest | null;
  showPageHeader?: boolean;
  selectedPayrollPeriod?: string;
  supportedPayrollPeriods?: string[];
  availabilityRows?: PayrollProductionAvailabilityRow[] | null;
  availabilityLoading?: boolean;
  availabilityError?: string;
  onPayrollPeriodChange?: (period: string) => void;
  onRefreshAvailability?: () => void;
  onPrepareEligibleBeneficiary?: (selection: PayrollPreparationSelection) => void;
  onOpenPayroll?: (slipId: number, action: "edit" | "view") => void;
}) {
  const [openPrepare, setOpenPrepare] = useState(false);
  const [prepareSelection, setPrepareSelection] = useState<PayrollPreparationSelection | null>(null);
  const [viewSlip, setViewSlip] = useState<PayrollRecord | null>(null);
  const [editRecord, setEditRecord] = useState<PayrollRecord | null>(null);
  const [search, setSearch] = useState("");
  const [periodFilter, setPeriodFilter] = useState("all-period");
  const [currentPage, setCurrentPage] = useState(1);
  const [auditRecords, setAuditRecords] = useState<PayrollAuditRecord[]>([]);
  const currentPeriod = currentPayrollPeriodLabel();
  const visibleRecords = filterPayrollPersonnelRecords(payrollRecords, mode === "work" ? "prepare" : mode);
  const periodOptions = Array.from(new Set([currentPeriod, ...visibleRecords.map((record) => record.period).filter(Boolean)]));

  useEffect(() => {
    if (mode === "work" && prepareSignal > 0) {
      setEditRecord(null);
      setPrepareSelection(prepareTarget);
      setOpenPrepare(true);
    }
  }, [mode, prepareSignal, prepareTarget]);

  useEffect(() => {
    if (openPayrollSignal < 1 || !openPayrollRequest || openPayrollRequest.mode !== mode) {
      return;
    }

    if (openPayrollRequest.action === "edit" && (mode === "work" || mode === "returned")) {
      setViewSlip(null);
      setEditRecord(openPayrollRequest.record);
      setOpenPrepare(true);
      return;
    }

    setOpenPrepare(false);
    setEditRecord(null);
    setViewSlip(openPayrollRequest.record);
  }, [mode, openPayrollSignal, openPayrollRequest]);

  const getApprovalBadge = (status: string) => {
    if (status === "Approved") return <Badge className="bg-emerald-100 text-emerald-700">Approved</Badge>;
    if (status === "Rejected") return <Badge className="bg-red-100 text-red-700">Rejected</Badge>;
    return <Badge className="bg-slate-100 text-slate-700">Pending</Badge>;
  };

  const getPayrollStatusBadge = (record: PayrollRecord) => {
    const display = getPayrollWorkflowStatusDisplay(record.validationStatus, record.approvalStatus);
    const className = {
      draft: "bg-slate-100 text-slate-700",
      finance: "bg-violet-100 text-violet-700",
      manager: "bg-sky-100 text-sky-700",
      approved: "bg-emerald-100 text-emerald-700",
      returned: "bg-amber-100 text-amber-700",
      rejected: "bg-red-100 text-red-700",
      unknown: "bg-slate-100 text-slate-700",
    }[display.tone];

    return (
      <div className={(record.resubmissionCount ?? 0) > 0 && record.validationStatus === "Submitted for Validation" ? "space-y-1" : undefined}>
        <Badge className={`${className} max-w-[240px] whitespace-normal break-words text-left`}>{display.label}</Badge>
        {(record.resubmissionCount ?? 0) > 0 && record.validationStatus === "Submitted for Validation" && (
          <div className="text-[11px] text-muted-foreground">
            {record.resubmittedAt ? `Resubmitted ${record.resubmittedAt}` : "Resubmitted"}
          </div>
        )}
      </div>
    );
  };

  const getSubmittedPayrollStatusBadge = (record: PayrollRecord) => {
    const display = getPayrollPersonnelSubmittedStatusDisplay(record.validationStatus, record.approvalStatus, record.returnCategory);
    const className = {
      draft: "bg-slate-100 text-slate-700",
      finance: "bg-violet-100 text-violet-700",
      manager: "bg-sky-100 text-sky-700",
      approved: "bg-emerald-100 text-emerald-700",
      returned: "bg-amber-100 text-amber-700",
      rejected: "bg-red-100 text-red-700",
      unknown: "bg-slate-100 text-slate-700",
    }[display.tone];

    return <Badge className={`${className} whitespace-normal text-left`}>{display.label}</Badge>;
  };

  const filteredRecords = filterPayrollPersonnelTableRecords(
    visibleRecords,
    search,
    periodFilter,
    mode === "returned" || mode === "submitted",
  );
  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const pageRecords = mode === "submitted"
    ? paginatePayrollPersonnelRecords(filteredRecords, currentPage, pageSize)
    : filteredRecords;
  const payrollTableColumnWidths = mode === "returned"
    ? ["16%", "18%", "15%", "14%", "18%", "19%"]
    : mode === "submitted"
      ? ["17%", "20%", "16%", "14%", "17%", "16%"]
      : ["11%", "12%", "15%", "9%", "7%", "10%", "11%", "10%", "8%", "7%"];

  useEffect(() => {
    setCurrentPage(1);
  }, [search, periodFilter]);

  useEffect(() => {
    if (currentPage > pageCount) {
      setCurrentPage(pageCount);
    }
  }, [currentPage, pageCount]);

  const createAuditRecord = (slip: PayrollRecord, action: PayrollAuditRecord["action"], remarks: string) => {
    setAuditRecords((current) => [
      {
        id: Date.now() + current.length,
        slipNo: slip.slipNo,
        action,
        account: user.name,
        role: "Payroll Personnel",
        timestamp: formatSystemDateTime(),
        remarks,
      },
      ...current,
    ]);
  };

  const handleSavePayroll = async (record: PayrollRecord) => {
    const existing = payrollRecords.find((item) => item.id === record.id);
    const isSubmitted = record.validationStatus === "Submitted for Validation";

    try {
      const payload = payrollPayload(record, user);
      let saved: any;
      if (existing) {
        saved = await updatePayrollSlip(existing.id, payload);
      } else if (isSubmitted) {
        const draft = await createPayrollSlip({
          ...payload,
          validation_status: "Draft",
          approval_status: "Pending Approval",
        });

        try {
          saved = await submitPayrollSlip(draft.id, {
            user_id: currentUserId(user),
            user_name: user.name,
            source_eligibility_fingerprint: record.sourceEligibilityFingerprint,
          });
        } catch (error) {
          const draftRecord = mapPayrollSlip(draft);
          setPayrollRecords((current) => [draftRecord, ...current]);
          createAuditRecord(draftRecord, "Created", `Payroll slip ${draftRecord.slipNo} created for ${draftRecord.beneficiary}.`);
          setOpenPrepare(false);
          setEditRecord(null);
          throw new Error(`Draft saved, but it could not be submitted: ${error instanceof Error ? error.message : "Please submit it from the payroll work queue."}`);
        }
      } else {
        saved = await createPayrollSlip(payload);
      }
      const savedRecord = mapPayrollSlip(saved);

      setPayrollRecords((current) => {
        return existing
          ? current.map((item) => item.id === existing.id ? savedRecord : item)
          : [savedRecord, ...current];
      });
      if (!existing || isSubmitted) {
        onRefreshAvailability?.();
      }

      if (!existing) {
        createAuditRecord(savedRecord, "Created", `Payroll slip ${savedRecord.slipNo} created for ${savedRecord.beneficiary}.`);
        if (isSubmitted) {
          createAuditRecord(savedRecord, "Submitted", `Payroll slip ${savedRecord.slipNo} submitted to Finance for validation.`);
        }
      } else if (isSubmitted) {
        const action = existing.validationStatus === "Returned for Correction" ? "Resubmitted" : "Submitted";
        createAuditRecord(
          savedRecord,
          action,
          action === "Resubmitted"
            ? `Corrected payroll slip ${savedRecord.slipNo} resubmitted to Finance for validation.`
            : `Payroll slip ${savedRecord.slipNo} submitted to Finance for validation.`
        );
      } else {
        createAuditRecord(savedRecord, "Edited", `Payroll slip ${savedRecord.slipNo} draft details updated.`);
      }

      setOpenPrepare(false);
      setEditRecord(null);
      toast.success(savedRecord.validationStatus === "Submitted for Validation" ? "Payroll submitted for validation" : "Payroll draft saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save payroll slip.");
      throw error;
    }
  };

  const handleSubmitForValidation = async (record: PayrollRecord) => {
    if (record.validationStatus === "Submitted for Validation") {
      toast.message(`${record.slipNo} is already submitted for validation.`);
      return;
    }
    if (record.validationStatus === "Validated" || record.approvalStatus === "Approved") {
      toast.message(`${record.slipNo} has already passed validation.`);
      return;
    }
    if (record.pricingMode === "manager_usd") {
      setViewSlip(null);
      setEditRecord(record);
      setOpenPrepare(true);
      toast.message("Review the refreshed production and credit details before submitting.");
      return;
    }
    const action = record.validationStatus === "Returned for Correction" ? "Resubmitted" : "Submitted";

    try {
      const saved = await submitPayrollSlip(record.id, {
        user_id: currentUserId(user),
        user_name: user.name,
      });
      const updatedRecord = mapPayrollSlip(saved);
      setPayrollRecords((current) => current.map((item) => item.id === record.id ? updatedRecord : item));
      onRefreshAvailability?.();
      createAuditRecord(
        updatedRecord,
        action,
        action === "Resubmitted"
          ? `Corrected payroll slip ${updatedRecord.slipNo} resubmitted to Finance for validation.`
          : `Payroll slip ${updatedRecord.slipNo} submitted to Finance for validation.`
      );
      toast.success(`${updatedRecord.slipNo} submitted for validation`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to submit payroll slip.");
      throw error;
    }
  };

  return (
    <div className="space-y-4">
      {showPageHeader ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="flex items-center gap-2">
              <Wallet className="h-6 w-6 text-emerald-700" />{mode === "history" ? "Beneficiary Payroll History" : mode === "returned" ? "Returned Payrolls" : "Prepare Beneficiary Payroll"}
            </h1>
            <p className="text-muted-foreground text-sm">{mode === "history" ? "Approved beneficiary payroll records." : mode === "returned" ? "Payroll slips returned by Finance that require correction." : "Create drafts and submit payroll records for validation."}</p>
          </div>
          <NotificationBellSlot />
        </div>
      ) : null}

      {mode === "work" ? (
        <EligiblePayrollPreparationSection
          selectedPeriod={selectedPayrollPeriod ?? currentPeriod}
          supportedPeriods={supportedPayrollPeriods ?? periodOptions}
          rows={availabilityRows ?? null}
          isLoading={availabilityLoading ?? false}
          error={availabilityError ?? ""}
          onPeriodChange={onPayrollPeriodChange ?? (() => {})}
          onRefresh={onRefreshAvailability ?? (() => {})}
          onPrepare={onPrepareEligibleBeneficiary ?? (() => {})}
          onOpenPayroll={onOpenPayroll ?? (() => {})}
        />
      ) : (
      <Card>
        <CardContent className={mode === "work" ? "space-y-3 p-4 pt-2" : "space-y-3 p-4"}>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <div className="relative min-w-0 flex-1 sm:min-w-[220px]">
              <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input placeholder={mode === "history" ? "Search beneficiary payroll history..." : mode === "returned" || mode === "submitted" ? "Search slip, beneficiary, or payroll period..." : "Search payroll work queue..."} className="pl-8 h-9" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            <Select value={periodFilter} onValueChange={setPeriodFilter}>
              <SelectTrigger className="h-9 w-full sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all-period">All Periods</SelectItem>
                {periodOptions.map((period) => (
                  <SelectItem key={period} value={period}>{period}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Table className={`w-full table-fixed ${mode === "history" ? "min-w-[1400px]" : "min-w-[1080px]"}`}>
            <colgroup>
              {payrollTableColumnWidths.map((width, index) => <col key={index} style={{ width }} />)}
            </colgroup>
            <TableHeader>
              <TableRow>
                {mode === "returned" ? (
                  <>
                    <TableHead className="px-3 py-3">Payroll Slip Number</TableHead>
                    <TableHead className="px-3 py-3">Beneficiary Name</TableHead>
                    <TableHead className="px-3 py-3">Payroll Period</TableHead>
                    <TableHead className="px-3 py-3">Date Returned</TableHead>
                    <TableHead className="px-3 py-3">Status</TableHead>
                    <TableHead className="px-3 py-3 text-right">Action</TableHead>
                  </>
                ) : mode === "submitted" ? (
                  <>
                    <TableHead className="px-3 py-3">Payroll Slip Number</TableHead>
                    <TableHead className="px-3 py-3">Beneficiary Name</TableHead>
                    <TableHead className="px-3 py-3">Payroll Period</TableHead>
                    <TableHead className="px-3 py-3">Date Submitted</TableHead>
                    <TableHead className="px-3 py-3">Current Status</TableHead>
                    <TableHead className="px-3 py-3 text-right">Action</TableHead>
                  </>
                ) : (
                  <>
                    <TableHead className="px-3 py-3">Payroll Slip No.</TableHead>
                    <TableHead className="px-3 py-3">Payroll Period</TableHead>
                    <TableHead className="px-3 py-3">Beneficiary</TableHead>
                    <TableHead className="px-3 py-3">Harvest Date</TableHead>
                    <TableHead className="px-3 py-3 text-right">Total Boxes</TableHead>
                    <TableHead className="px-3 py-3 text-right">Gross Income</TableHead>
                    <TableHead className="px-3 py-3 text-right">Total Deductions</TableHead>
                    <TableHead className="px-3 py-3 text-right">Net Income</TableHead>
                    <TableHead className="px-3 py-3">Approval Status</TableHead>
                    <TableHead className="px-3 py-3 text-right">Action</TableHead>
                  </>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRecords.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={mode === "returned" || mode === "submitted" ? 6 : 10} className="h-24 px-3 py-3 text-center text-muted-foreground">
                    {mode === "history"
                      ? "No approved beneficiary payroll records yet."
                      : mode === "returned"
                        ? "No payroll slips currently require correction."
                        : mode === "submitted"
                          ? "No submitted payrolls are awaiting validation or final approval."
                          : "No payroll records available in history."}
                  </TableCell>
                </TableRow>
              ) : (
                pageRecords.map((record) => (
                  <TableRow key={record.id}>
                    {mode === "returned" ? (
                      <>
                        <TableCell className="whitespace-normal break-words px-3 py-3 font-medium">{record.slipNo}</TableCell>
                        <TableCell className="whitespace-normal break-words px-3 py-3">{record.beneficiary}</TableCell>
                        <TableCell className="px-3 py-3">{record.period}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3">{record.returnedDate || "—"}</TableCell>
                        <TableCell className="px-3 py-3">{getPayrollStatusBadge(record)}</TableCell>
                        <TableCell className="px-3 py-3 text-right">
                          <div className="flex justify-end">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 whitespace-nowrap border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                              onClick={() => onOpenPayroll?.(record.id, "edit")}
                            >
                              <Edit className="mr-1.5 h-3.5 w-3.5" />Continue Correction
                            </Button>
                          </div>
                        </TableCell>
                      </>
                    ) : mode === "submitted" ? (
                      <>
                        <TableCell className="whitespace-normal break-words px-3 py-3 font-medium">{record.slipNo}</TableCell>
                        <TableCell className="whitespace-normal break-words px-3 py-3">{record.beneficiary}</TableCell>
                        <TableCell className="px-3 py-3">{record.period}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3">{record.submittedAt || "—"}</TableCell>
                        <TableCell className="px-3 py-3">{getSubmittedPayrollStatusBadge(record)}</TableCell>
                        <TableCell className="px-3 py-3 text-right">
                          <div className="flex justify-end">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 whitespace-nowrap border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                              onClick={() => onOpenPayroll?.(record.id, "view")}
                            >
                              <Eye className="mr-1.5 h-3.5 w-3.5" />View Payroll
                            </Button>
                          </div>
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="whitespace-normal break-words px-3 py-3 font-medium">{record.slipNo}</TableCell>
                        <TableCell className="whitespace-normal break-words px-3 py-3">{record.period}</TableCell>
                        <TableCell className="whitespace-normal break-words px-3 py-3">{record.beneficiary}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3">{formatDashboardDate(record.harvestDate)}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatPayrollQuantity(record.totalBoxes)}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatPayrollCurrencyAmount(record.grossIncome, "PHP")}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatPayrollCurrencyAmount(record.totalDeductions, "PHP")}</TableCell>
                        <TableCell className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-emerald-700">{formatPayrollCurrencyAmount(record.netIncome, "PHP")}</TableCell>
                        <TableCell className="px-3 py-3">{getApprovalBadge(record.approvalStatus)}</TableCell>
                        <TableCell className="px-3 py-3 text-right">
                          <div className="flex justify-end gap-1 whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 shrink-0 p-0 text-blue-600 hover:text-blue-700"
                              onClick={() => setViewSlip(record)}
                              title="View"
                              aria-label={`View ${record.slipNo}`}
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">
              {mode === "submitted"
                ? filteredRecords.length === 0
                  ? "Showing 0 submitted payrolls"
                  : `Showing ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, filteredRecords.length)} of ${filteredRecords.length} submitted payrolls`
                : mode === "history"
                  ? `Showing ${filteredRecords.length} of ${visibleRecords.length} approved records`
                  : mode === "returned"
                    ? `Showing ${filteredRecords.length} of ${visibleRecords.length} returned payrolls`
                    : `Showing ${filteredRecords.length} of ${visibleRecords.length} payroll records`}
            </span>
            {mode === "submitted" ? (
              pageCount > 1 && (
                <div className="flex items-center gap-1" aria-label="Submitted payroll pages">
                  <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-2 text-sm text-muted-foreground">{currentPage} / {pageCount}</span>
                  <Button type="button" variant="outline" size="sm" className="h-8 w-8 p-0" aria-label="Next page" disabled={currentPage >= pageCount} onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              )
            ) : (
              <div className="flex gap-1">
                <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button size="sm" className="h-8 w-8 p-0 bg-emerald-600 hover:bg-emerald-700">1</Button>
                <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
      )}

      <PreparePayrollDialog
        open={openPrepare}
        onOpenChange={(open) => {
          setOpenPrepare(open);
          if (!open) {
            setEditRecord(null);
            setPrepareSelection(null);
          }
        }}
        user={user}
        editRecord={editRecord}
        prepareSelection={prepareSelection}
        beneficiaries={beneficiaries}
        creditTransactions={creditTransactions}
        payrollRecords={payrollRecords}
        nextSlipNo={`BP-2026-${String(payrollRecords.length + 1).padStart(3, "0")}`}
        onSave={handleSavePayroll}
        onViewExistingPayroll={(record) => {
          setOpenPrepare(false);
          setEditRecord(null);
          setPrepareSelection(null);
          setViewSlip(record);
        }}
      />
      {viewSlip && (
        <ViewPayrollSlipDialog
          slip={viewSlip}
          beneficiaries={beneficiaries}
          productionRecords={productionRecords}
          creditTransactions={creditTransactions}
          auditEntries={auditRecords.filter((entry) => entry.slipNo === viewSlip.slipNo)}
          onClose={() => setViewSlip(null)}
          onEdit={(record) => {
            setViewSlip(null);
            setEditRecord(record);
            setOpenPrepare(true);
          }}
          onSubmit={handleSubmitForValidation}
        />
      )}

    </div>
  );
}

function PreparePayrollDialog({ open, onOpenChange, user, editRecord, prepareSelection, beneficiaries, creditTransactions, payrollRecords, nextSlipNo, onSave, onViewExistingPayroll }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  user: User;
  editRecord?: PayrollRecord | null;
  prepareSelection: PayrollPreparationSelection | null;
  beneficiaries: BeneficiaryOption[];
  creditTransactions: PayrollCreditMaterial[];
  payrollRecords: PayrollRecord[];
  nextSlipNo: string;
  onSave: (record: PayrollRecord) => Promise<void> | void;
  onViewExistingPayroll: (record: PayrollRecord) => void;
}) {
  const today = todaySystemDate();
  const [showProductionDetails, setShowProductionDetails] = useState(false);
  const [activeCorrectionKey, setActiveCorrectionKey] = useState<string | null>(null);
  const [otherDeductions, setOtherDeductions] = useState<any[]>([]);
  const [deductionTypes, setDeductionTypes] = useState(DEFAULT_DEDUCTION_TYPES);
  const [openDeductionType, setOpenDeductionType] = useState(false);
  const [newDeductionType, setNewDeductionType] = useState("");
  const [laborCost, setLaborCost] = useState("0");
  const [selectedBeneficiary, setSelectedBeneficiary] = useState("");
  const currentPeriod = currentPayrollPeriodLabel();
  const [payrollPeriod, setPayrollPeriod] = useState(currentPeriod);
  const [priceClassABigHands, setPriceClassABigHands] = useState("");
  const [priceClassASmallHands, setPriceClassASmallHands] = useState("");
  const [priceClassACps, setPriceClassACps] = useState("");
  const [priceClassBBigHands, setPriceClassBBigHands] = useState("");
  const [priceClassBSmallHands, setPriceClassBSmallHands] = useState("");
  const [priceClassBCps, setPriceClassBCps] = useState("");
  const [priceSpecial, setPriceSpecial] = useState("");
  const [savingAction, setSavingAction] = useState<"draft" | "submit" | null>(null);
  const [loadedProductionRecords, setLoadedProductionRecords] = useState<PayrollProductionRecord[]>([]);
  const [productionSourcesLoading, setProductionSourcesLoading] = useState(false);
  const [productionSourcesError, setProductionSourcesError] = useState("");
  const [productionSourceReloadKey, setProductionSourceReloadKey] = useState(0);
  const [resolvedProductionSourceRequestKey, setResolvedProductionSourceRequestKey] = useState("");

  const dialogBeneficiaries = [...beneficiaries];
  const selectedIdentity = prepareSelection ?? (editRecord?.beneficiaryId ? {
    beneficiaryId: editRecord.beneficiaryId,
    beneficiaryName: editRecord.beneficiary,
    beneficiaryCode: editRecord.beneficiaryCode ?? "",
    payrollPeriod: editRecord.period,
  } : null);
  if (selectedIdentity && !dialogBeneficiaries.some((beneficiary) => beneficiary.dbId === selectedIdentity.beneficiaryId)) {
    dialogBeneficiaries.push({
      id: String(selectedIdentity.beneficiaryId),
      dbId: selectedIdentity.beneficiaryId,
      code: selectedIdentity.beneficiaryCode,
      name: selectedIdentity.beneficiaryName,
    });
  }

  // Populate form with edit data when editRecord is provided
  useEffect(() => {
    if (editRecord && open) {
      setActiveCorrectionKey(null);
      // Map beneficiary name to ID
      const beneficiary = dialogBeneficiaries.find((item) => item.dbId === editRecord.beneficiaryId);
      setSelectedBeneficiary(beneficiary?.id || String(editRecord.beneficiaryId ?? ""));
      setPayrollPeriod(editRecord.period);
      setLaborCost(String(editRecord.laborCost ?? 0));
      setOtherDeductions((editRecord.otherDeductionItems ?? []).map((deduction) => ({
        type: deduction.type,
        amount: String(deduction.amount),
      })));
      setShowProductionDetails(false);
      setPriceClassABigHands(editRecord.classABigHandsPrice == null ? "" : String(editRecord.classABigHandsPrice));
      setPriceClassASmallHands(editRecord.classASmallHandsPrice == null ? "" : String(editRecord.classASmallHandsPrice));
      setPriceClassACps(editRecord.classACpsPrice == null ? "" : String(editRecord.classACpsPrice));
      setPriceClassBBigHands(editRecord.classBBigHandsPrice == null ? "" : String(editRecord.classBBigHandsPrice));
      setPriceClassBSmallHands(editRecord.classBSmallHandsPrice == null ? "" : String(editRecord.classBSmallHandsPrice));
      setPriceClassBCps(editRecord.classBCpsPrice == null ? "" : String(editRecord.classBCpsPrice));
      setPriceSpecial(String(editRecord.specialPrice ?? ""));
    } else if (open && prepareSelection) {
      setActiveCorrectionKey(null);
      setSelectedBeneficiary(String(prepareSelection.beneficiaryId));
      setPayrollPeriod(prepareSelection.payrollPeriod);
    } else if (!open) {
      setActiveCorrectionKey(null);
      // Reset form when closing
      setSelectedBeneficiary("");
      setPayrollPeriod(currentPeriod);
      setLaborCost("0");
      setOtherDeductions([]);
      setShowProductionDetails(false);
      resetPayrollPrices();
    }
  }, [editRecord, open, prepareSelection]);

  const selectedBeneficiaryId = Number(selectedBeneficiary);
  const selectedBeneficiaryOption = dialogBeneficiaries.find((item) => item.id === selectedBeneficiary);
  const beneficiaryReassignmentRestricted = Boolean(editRecord
    && ((editRecord.productionSources?.length ?? 0) > 0 || editRecord.productionRecordId));
  const managerUsdMode = !editRecord || editRecord.pricingCalculationRuleId != null;
  const isReturnedCorrection = editRecord?.validationStatus === "Returned for Correction";
  const correctionDiscrepancies = editRecord?.correctionDiscrepancies ?? [];
  const getCorrectionSectionItems = (sectionId: string) => correctionDiscrepancies.filter(
    (discrepancy) => getPayrollCorrectionSectionId(discrepancy.key, managerUsdMode) === sectionId,
  );
  const correctionNeedsReviewBadge = (sectionId: string) => isReturnedCorrection && getCorrectionSectionItems(sectionId).length > 0
    ? <Badge variant="outline" className="border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">Needs Review</Badge>
    : null;
  const correctionSectionClassName = (sectionId: string) => {
    if (!isReturnedCorrection) return "";
    const sectionItems = getCorrectionSectionItems(sectionId);
    if (sectionItems.length === 0) return "";

    return sectionItems.some((item) => item.key === activeCorrectionKey)
      ? "border-amber-300 bg-amber-50/20 ring-2 ring-amber-300"
      : "";
  };
  const periodRange = payrollPeriodRange(payrollPeriod);
  const productionSourceRequestKey = `${open ? "open" : "closed"}:${selectedBeneficiaryId}:${payrollPeriod}:${editRecord?.id ?? "new"}:${productionSourceReloadKey}`;
  const hasProductionContext = open && Number.isInteger(selectedBeneficiaryId) && selectedBeneficiaryId > 0 && Boolean(periodRange);
  const existingSubmittedPayroll = !editRecord && hasProductionContext
    ? payrollRecords.find((record) => record.beneficiaryId === selectedBeneficiaryId
      && record.period === payrollPeriod
      && record.validationStatus === "Submitted for Validation")
    : undefined;
  const isProductionSourcesLoading = hasProductionContext
    && !existingSubmittedPayroll
    && (productionSourcesLoading || resolvedProductionSourceRequestKey !== productionSourceRequestKey);
  const currentProductionSourcesError = resolvedProductionSourceRequestKey === productionSourceRequestKey
    ? productionSourcesError
    : "";
  useEffect(() => {
    if (!open || !Number.isInteger(selectedBeneficiaryId) || selectedBeneficiaryId < 1) {
      setLoadedProductionRecords([]);
      setProductionSourcesLoading(false);
      setProductionSourcesError("");
      setResolvedProductionSourceRequestKey(productionSourceRequestKey);
      return;
    }

    if (!periodRange || existingSubmittedPayroll) {
      setLoadedProductionRecords([]);
      setProductionSourcesLoading(false);
      setProductionSourcesError("");
      setResolvedProductionSourceRequestKey(productionSourceRequestKey);
      return;
    }

    const abortController = new AbortController();
    let isCurrentRequest = true;
    setLoadedProductionRecords([]);
    setProductionSourcesLoading(true);
    setProductionSourcesError("");

    fetchAllPayrollProductionSources(selectedBeneficiaryId, payrollPeriod, abortController.signal, editRecord?.id)
      .then((rows) => {
        if (!isCurrentRequest) return;

        const mappedRecords = rows.map(mapProductionRecord).sort((left, right) =>
          right.harvestDate.localeCompare(left.harvestDate)
          || left.sourceTable.localeCompare(right.sourceTable)
          || left.dbId - right.dbId,
        );
        setLoadedProductionRecords(mappedRecords);
      })
      .catch((error: unknown) => {
        if (!isCurrentRequest || abortController.signal.aborted) return;
        setProductionSourcesError(error instanceof Error ? error.message : "Unable to load production records for payroll.");
      })
      .finally(() => {
        if (isCurrentRequest) {
          setProductionSourcesLoading(false);
          setResolvedProductionSourceRequestKey(productionSourceRequestKey);
        }
      });

    return () => {
      isCurrentRequest = false;
      abortController.abort();
    };
  }, [open, selectedBeneficiaryId, payrollPeriod, editRecord?.id, productionSourceReloadKey, productionSourceRequestKey, existingSubmittedPayroll?.id]);

  const eligibleProductionRecords = loadedProductionRecords.filter((record) => {
    if (!selectedBeneficiaryOption) return false;
    if (!selectedBeneficiaryId || !record.beneficiaryId || record.beneficiaryId !== selectedBeneficiaryId) return false;
    if (!periodRange || !record.harvestDate) return false;
    const harvestDate = new Date(`${record.harvestDate}T00:00:00`);
    const isInPeriod = Number.isNaN(harvestDate.getTime())
      || (harvestDate >= periodRange.start && harvestDate <= periodRange.end);

    return isInPeriod && isPayrollSourceAvailableForSlip(
      { sourceTable: record.sourceTable, id: record.dbId },
      payrollRecords,
      editRecord?.id,
    );
  });
  const matchedProductionRecords = eligibleProductionRecords;

  const pricingSourceKey = JSON.stringify(matchedProductionRecords.map((record) => ({
    source_table: record.sourceTable,
    id: record.dbId,
  })));
  const pricingSourceDataKey = JSON.stringify(matchedProductionRecords.map((record) => ({
    source_table: record.sourceTable,
    id: record.dbId,
    production_date: record.harvestDate,
    class_a_big_hands: record.classA_big,
    class_a_small_hands: record.classA_small,
    class_a_cps: record.classA_cp,
    class_b_big_hands: record.classB_big,
    class_b_small_hands: record.classB_small,
    class_b_cps: record.classB_cp,
    special_product: record.special,
  })));
  const pricingPreviewContextKey = JSON.stringify({
    open,
    managerUsdMode,
    beneficiaryId: selectedBeneficiaryId,
    payrollPeriod,
    payrollSlipId: editRecord?.pricingCalculationRuleId ? editRecord.id : null,
    previousBalance: String(editRecord?.previousBalance ?? 0),
    productionSourceReloadKey,
    productionSourcesLoading: isProductionSourcesLoading,
    productionSourcesError: currentProductionSourcesError,
    existingSubmittedPayrollSlipNo: existingSubmittedPayroll?.slipNo ?? null,
    sourceReferences: pricingSourceKey,
    sourceData: pricingSourceDataKey,
  });
  const canResolvePricingPreview = open
    && managerUsdMode
    && !isProductionSourcesLoading
    && !currentProductionSourcesError
    && matchedProductionRecords.length > 0;
  const pricingPreviewRequest = useMemo(() => canResolvePricingPreview ? {
    beneficiary_id: selectedBeneficiaryId,
    payroll_period: payrollPeriod,
    production_sources: JSON.parse(pricingSourceKey),
    current_payroll_slip_id: editRecord?.pricingCalculationRuleId ? editRecord.id : undefined,
    previous_balance: String(editRecord?.previousBalance ?? 0),
    labor_cost: "0",
    other_deduction_items: [],
  } : null, [canResolvePricingPreview, pricingPreviewContextKey]);
  const {
    preview: pricingPreview,
    loading: pricingPreviewLoading,
    error: pricingPreviewError,
  } = usePayrollPricingPreview(pricingPreviewContextKey, pricingPreviewRequest, fetchPayrollPricingPreview);
  const productionCorrectionDiscrepancy = correctionDiscrepancies.find((discrepancy) => discrepancy.key === "production") ?? null;
  const productionCorrectionPreviewIsReady = Boolean(
    isReturnedCorrection
    && managerUsdMode
    && productionCorrectionDiscrepancy?.sourceRecords?.length
    && pricingPreview
    && !pricingPreviewLoading
    && !pricingPreviewError
    && !isProductionSourcesLoading
    && !currentProductionSourcesError,
  );
  const productionCorrectionNoticeDiscrepancies = productionCorrectionPreviewIsReady && productionCorrectionDiscrepancy
    ? (() => {
      const unmatchedSources = (productionCorrectionDiscrepancy.sourceRecords ?? []).filter((source) => (
        !pricingPreview?.sources.some((previewSource) => (
          previewSource.source_table === source.sourceTable
          && Number(previewSource.source_record_id) === Number(source.sourceRecordId)
        ))
      ));

      return unmatchedSources.length > 0
        ? [{ ...productionCorrectionDiscrepancy, sourceRecords: unmatchedSources }]
        : [];
    })()
    : correctionDiscrepancies;

  const livePreviewCredits = (pricingPreview?.credit_transactions ?? []).map(mapCreditTransaction);
  const creditMaterials = managerUsdMode ? livePreviewCredits : creditTransactions.filter((credit) => {
    if (!selectedBeneficiaryOption) return false;

    const creditAccount = credit.beneficiaryAccountId.trim().toUpperCase();
    const selectedCode = selectedBeneficiaryOption.code.trim().toUpperCase();

    return credit.remaining > 0 && creditAccount === selectedCode;
  });

  const classABoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classA, 0);
  const classBBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classB, 0);
  const specialBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.special, 0);
  const classABigBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classA_big, 0);
  const classASmallBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classA_small, 0);
  const classACpBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classA_cp, 0);
  const classBBigBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classB_big, 0);
  const classBSmallBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classB_small, 0);
  const classBCpBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.classB_cp, 0);
  const totalBoxes = matchedProductionRecords.reduce((sum, r) => sum + r.total, 0);

  const rateClassABigHands = parseFloat(priceClassABigHands) || 0;
  const rateClassASmallHands = parseFloat(priceClassASmallHands) || 0;
  const rateClassACps = parseFloat(priceClassACps) || 0;
  const rateClassBBigHands = parseFloat(priceClassBBigHands) || 0;
  const rateClassBSmallHands = parseFloat(priceClassBSmallHands) || 0;
  const rateClassBCps = parseFloat(priceClassBCps) || 0;
  const rateSpecial = parseFloat(priceSpecial) || 0;

  const subtotalClassABigHands = classABigBoxes * rateClassABigHands;
  const subtotalClassASmallHands = classASmallBoxes * rateClassASmallHands;
  const subtotalClassACps = classACpBoxes * rateClassACps;
  const subtotalClassBBigHands = classBBigBoxes * rateClassBBigHands;
  const subtotalClassBSmallHands = classBSmallBoxes * rateClassBSmallHands;
  const subtotalClassBCps = classBCpBoxes * rateClassBCps;
  const subtotalA = subtotalClassABigHands + subtotalClassASmallHands + subtotalClassACps;
  const subtotalB = subtotalClassBBigHands + subtotalClassBSmallHands + subtotalClassBCps;
  const subtotalSpecial = specialBoxes * rateSpecial;
  const grossIncome = subtotalA + subtotalB + subtotalSpecial;

  const resetPayrollPrices = () => {
    setPriceClassABigHands("");
    setPriceClassASmallHands("");
    setPriceClassACps("");
    setPriceClassBBigHands("");
    setPriceClassBSmallHands("");
    setPriceClassBCps("");
    setPriceSpecial("");
  };

  const totalCreditDeductions = managerUsdMode
    ? Number(pricingPreview?.settlement.credit_deduction_php ?? 0)
    : creditMaterials.reduce((sum, c) => sum + c.remaining, 0);
  const creditBalancesFullyApplied = creditMaterials.length > 0
    && creditMaterials.every((credit) => credit.remaining === credit.amountCharged);
  const shouldCondenseCreditBalances = isReturnedCorrection && creditBalancesFullyApplied;
  const previousBalance = editRecord?.previousBalance ?? 0;
  const laborCostAmount = Math.max(0, parseFloat(laborCost) || 0);
  const otherDeductionsTotal = otherDeductions.reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);
  const invalidAuthorizedDeduction = otherDeductions.find((deduction) => (parseFloat(deduction.amount) || 0) < MIN_AUTHORIZED_DEDUCTION_AMOUNT);
  const totalDeductions = totalCreditDeductions + previousBalance + laborCostAmount + otherDeductionsTotal;
  const netIncome = grossIncome - totalDeductions;
  const previewSettlement = pricingPreview?.settlement;
  const pricingSummaryResult = previewSettlement
    ? buildPayrollPricingSummaryDisplay(previewSettlement, laborCost, otherDeductions.map((deduction) => ({ amount: String(deduction.amount ?? "") })))
    : null;
  const managerPricingSummary = pricingSummaryResult?.summary ?? null;
  const managerPricingSummaryError = pricingSummaryResult?.error ?? "";
  const managerPricingUnavailable = managerUsdMode && (
    pricingPreviewLoading
    || Boolean(pricingPreviewError)
    || !pricingPreview
    || !managerPricingSummary
    || Boolean(existingSubmittedPayroll)
  );
  const displayGross = managerUsdMode && previewSettlement
    ? formatExactAmount(previewSettlement.gross_php, "PHP")
    : formatPayrollCurrencyAmount(grossIncome, "PHP");
  const displayCreditDeductions = managerUsdMode && previewSettlement
    ? isReturnedCorrection
      ? formatPayrollPricingAmount(previewSettlement.credit_deduction_php, "PHP")
      : formatExactAmount(previewSettlement.credit_deduction_php, "PHP")
    : formatPayrollCurrencyAmount(totalCreditDeductions, "PHP");
  const displayTotalDeductions = managerUsdMode && previewSettlement
    ? formatExactAmount(managerPricingSummary?.totalDeductionsPhp ?? previewSettlement.total_deductions_php, "PHP")
    : formatPayrollCurrencyAmount(totalDeductions, "PHP");
  const displayNet = managerUsdMode && previewSettlement
    ? formatExactAmount(managerPricingSummary?.netPhp ?? previewSettlement.net_php, "PHP")
    : formatPayrollCurrencyAmount(netIncome, "PHP");
  const netSummaryTone = getNetSummaryToneClasses(managerUsdMode
    ? managerPricingSummary?.netPhp ?? previewSettlement?.net_php
    : netIncome);

  const addDeductionType = () => {
    const cleaned = newDeductionType.trim();
    if (!cleaned) {
      toast.error("Deduction type is required");
      return;
    }
    if (deductionTypes.some((type) => type.toLowerCase() === cleaned.toLowerCase())) {
      toast.error("Deduction type already exists");
      return;
    }
    setDeductionTypes((current) => [...current, cleaned]);
    setNewDeductionType("");
    setOpenDeductionType(false);
    toast.success("Deduction type added");
  };

  const handleClose = () => {
    if (savingAction) return;
    setSelectedBeneficiary("");
    setPayrollPeriod(currentPeriod);
    setLaborCost("0");
    setOtherDeductions([]);
    setShowProductionDetails(false);
    resetPayrollPrices();
    onOpenChange(false);
  };

  const handleSave = async (validationStatus: "Draft" | "Submitted for Validation") => {
    if (savingAction) return;
    if (existingSubmittedPayroll) {
      toast.error(`Payroll ${existingSubmittedPayroll.slipNo} has already been submitted for this beneficiary and period.`);
      return;
    }
    if (isProductionSourcesLoading) {
      toast.error("Wait for production records to finish loading before saving payroll.");
      return;
    }
    if (currentProductionSourcesError) {
      toast.error(currentProductionSourcesError);
      return;
    }
    const beneficiary = dialogBeneficiaries.find((item) => item.id === selectedBeneficiary);

    if (!beneficiary || !payrollPeriod.trim()) {
      toast.error("Please select a beneficiary and payroll period.");
      return;
    }

    if (matchedProductionRecords.length === 0) {
      toast.error("No production records found for this beneficiary and payroll period.");
      return;
    }

    if (managerUsdMode && (pricingPreviewLoading || pricingPreviewError || !pricingPreview)) {
      toast.error(pricingPreviewError || "Wait for authoritative Box Rate pricing to finish loading before saving.");
      return;
    }

    if (managerUsdMode && !pricingPreview?.eligibility_fingerprint) {
      toast.error("Refresh and review the latest production and material credit details before saving.");
      return;
    }

    if (managerUsdMode && !managerPricingSummary) {
      toast.error(managerPricingSummaryError || "Complete the current deduction amounts before saving this payroll.");
      return;
    }

    if (!managerUsdMode) {
      const rateValues = [priceClassABigHands, priceClassASmallHands, priceClassACps, priceClassBBigHands, priceClassBSmallHands, priceClassBCps, priceSpecial];
      if (rateValues.some((rate) => rate.trim() === "" || !Number.isFinite(Number(rate)) || Number(rate) < 0)) {
        toast.error("Enter all seven non-negative payroll rates before saving.");
        return;
      }
    }

    if (invalidAuthorizedDeduction) {
      toast.error(`Each authorized deduction must be at least ${formatPayrollCurrencyAmount(MIN_AUTHORIZED_DEDUCTION_AMOUNT, "PHP")}.`);
      return;
    }

    setSavingAction(validationStatus === "Submitted for Validation" ? "submit" : "draft");

    try {
      await onSave({
        id: editRecord?.id ?? Date.now(),
        slipNo: editRecord?.slipNo ?? nextSlipNo,
        period: payrollPeriod,
        beneficiary: beneficiary.name,
        beneficiaryId: beneficiary.dbId,
        beneficiaryCode: beneficiary.code,
        beneficiaryContactNumber: beneficiary.contactNumber,
        beneficiaryAddress: beneficiary.address,
        productionRecordId: matchedProductionRecords.length === 1 && matchedProductionRecords[0]?.sourceTable === "production_records" ? matchedProductionRecords[0]?.dbId : undefined,
        productionSources: matchedProductionRecords.map((record) => ({ sourceTable: record.sourceTable, id: record.dbId })),
        harvestDate: matchedProductionRecords[0]?.harvestDate ?? today,
        totalBoxes,
        grossIncome: managerUsdMode ? Number(pricingPreview?.settlement.gross_php ?? 0) : grossIncome,
        totalDeductions: managerUsdMode ? Number(managerPricingSummary?.totalDeductionsPhp ?? 0) : totalDeductions,
        netIncome: managerUsdMode ? Number(managerPricingSummary?.netPhp ?? 0) : netIncome,
        classABoxes,
        classBBoxes,
        specialBoxes,
        classABigHands: classABigBoxes,
        classASmallHands: classASmallBoxes,
        classACps: classACpBoxes,
        classBBigHands: classBBigBoxes,
        classBSmallHands: classBSmallBoxes,
        classBCps: classBCpBoxes,
        classABigHandsPrice: rateClassABigHands,
        classASmallHandsPrice: rateClassASmallHands,
        classACpsPrice: rateClassACps,
        classBBigHandsPrice: rateClassBBigHands,
        classBSmallHandsPrice: rateClassBSmallHands,
        classBCpsPrice: rateClassBCps,
        specialPrice: rateSpecial,
        pricingMode: managerUsdMode ? "manager_usd" : "legacy_php",
        sourceEligibilityFingerprint: pricingPreview?.eligibility_fingerprint,
        managerPreviousBalance: managerUsdMode ? String(pricingPreview?.settlement.previous_balance_php ?? editRecord?.previousBalance ?? 0) : undefined,
        managerLaborCost: managerUsdMode ? String(laborCost || "0") : undefined,
        creditDeduction: totalCreditDeductions,
        previousBalance,
        laborCost: laborCostAmount,
        otherDeductions: otherDeductionsTotal,
        otherDeductionItems: otherDeductions
          .map((deduction) => ({
            type: String(deduction.type ?? "").trim() || "Other Authorized Deduction",
            amount: managerUsdMode ? String(deduction.amount ?? "") : (parseFloat(deduction.amount) || 0),
          }))
          .filter((deduction) => Number(deduction.amount) > 0),
        validationStatus,
        approvalStatus: validationStatus === "Submitted for Validation" ? "Pending Approval" : editRecord?.approvalStatus ?? "Pending Approval",
      });

      setSelectedBeneficiary("");
      setPayrollPeriod(currentPeriod);
      setLaborCost("0");
      setOtherDeductions([]);
      setShowProductionDetails(false);
      resetPayrollPrices();
    } finally {
      setSavingAction(null);
    }
  };

  const navigateToCorrection = (discrepancy: PayrollCorrectionDiscrepancy) => {
    setActiveCorrectionKey(discrepancy.key);
    const sectionId = getPayrollCorrectionSectionId(discrepancy.key, managerUsdMode);
    if (!sectionId) return;

    const section = document.getElementById(sectionId);
    section?.scrollIntoView({ behavior: "smooth", block: "start" });
    section?.focus({ preventScroll: true });
  };

  return (
    <Dialog open={open} onOpenChange={(open) => { if (!open) handleClose(); }}>
      <DialogContent className={`!max-w-[1080px] w-[calc(100vw-1rem)] max-h-[86dvh] p-0 ${isReturnedCorrection ? "flex flex-col overflow-hidden" : "overflow-y-auto overflow-x-hidden"}`}>
        {/* Header */}
        <div className="bg-white border-b border-emerald-200 px-4 py-3 sm:px-5 sm:py-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-700 text-lg">
              {editRecord ? (
                <>
                  <Edit className="h-5 w-5" />Edit Beneficiary Payroll - {editRecord.slipNo}
                </>
              ) : (
                <>
                  <Plus className="h-5 w-5" />Prepare Beneficiary Payroll
                </>
              )}
            </DialogTitle>
            <DialogDescription className="text-sm">
              {editRecord
                ? (editRecord.validationStatus === "Returned for Correction"
                  ? "Apply the requested corrections, then resubmit this payroll slip for Finance validation."
                  : "Update the payroll slip details for the selected beneficiary")
                : "Create a new payroll slip for beneficiary earnings and deductions"
              }
            </DialogDescription>
          </DialogHeader>
        </div>

        <div className={`${isReturnedCorrection ? "min-h-0 flex-1 overflow-y-auto overflow-x-hidden " : ""}px-4 py-4 sm:px-5`}>
          <div className="space-y-4">
          {editRecord?.validationStatus === "Returned for Correction" && (
            <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-sm text-amber-950">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">Returned for Correction</div>
                  {correctionDiscrepancies.length > 0 ? (
                    <PayrollCorrectionSummary
                      discrepancies={correctionDiscrepancies}
                      activeKey={activeCorrectionKey}
                      managerUsdMode={managerUsdMode}
                      onNavigate={navigateToCorrection}
                    />
                  ) : (
                    <div className="mt-1">
                      {editRecord.returnCategory || "Correction"}: {editRecord.returnReason || "Finance or Manager requested corrections for this payroll slip."}
                    </div>
                  )}
                  {editRecord.returnRemarks && <div className="mt-2 whitespace-pre-wrap break-words border-t border-amber-200 pt-2 text-xs">Reviewer instructions: {editRecord.returnRemarks}</div>}
                </div>
                {(editRecord.returnedByName || editRecord.returnedAt) && (
                  <div className="shrink-0 text-xs text-amber-800 sm:text-right">
                    <div>{editRecord.returnedByName || "Returned by reviewer"}</div>
                    <div>{editRecord.returnedAt}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Section A: Payroll Information */}
          <Card
            id="payroll-correction-beneficiary-section"
            tabIndex={-1}
            className={`scroll-mt-8 border-emerald-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-beneficiary-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">Payroll Information</CardTitle>
                {correctionNeedsReviewBadge("payroll-correction-beneficiary-section")}
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-beneficiary-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="min-w-0 space-y-1">
                  <Label>Beneficiary <span className="text-red-500">*</span></Label>
                  <Select value={selectedBeneficiary} onValueChange={setSelectedBeneficiary} disabled={beneficiaryReassignmentRestricted}>
                    <SelectTrigger><SelectValue placeholder="Select beneficiary" /></SelectTrigger>
                    <SelectContent>
                      {dialogBeneficiaries.map((b) => (
                        <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1">
                  <Label>Beneficiary ID</Label>
                  <Input value={selectedBeneficiaryOption?.code || ""} placeholder="Auto-filled" disabled className="bg-slate-50" />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label>Payroll Period <span className="text-red-500">*</span></Label>
                  <Input
                    type="text"
                    placeholder="e.g. May 16-31, 2026"
                    value={payrollPeriod}
                    onChange={(e) => setPayrollPeriod(e.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label>Payroll Date</Label>
                  <Input
                    value={editRecord
                      ? editRecord.payrollDate ? formatSystemDate(editRecord.payrollDate) : "—"
                      : formatSystemDate(today)}
                    readOnly
                    className="bg-slate-50"
                  />
                </div>
                {!isReturnedCorrection && (
                  <>
                    <div className="min-w-0 space-y-1">
                      <Label>Contact Number</Label>
                      <Input value={selectedBeneficiaryOption?.contactNumber || ""} placeholder="Auto-filled" disabled className="bg-slate-50" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <Label>Address</Label>
                      <Input value={selectedBeneficiaryOption?.address || ""} placeholder="Auto-filled" disabled className="bg-slate-50" />
                    </div>
                  </>
                )}
                <div className="min-w-0 space-y-1">
                  <Label>Prepared By</Label>
                  <Input value={isReturnedCorrection ? editRecord?.preparedByName || user.name : user.name} disabled className="bg-slate-50" />
                </div>
              </div>
              {isReturnedCorrection && <details className="mt-3 rounded-md border border-slate-200 px-3 py-2">
                <summary className="w-fit cursor-pointer select-none text-sm font-medium text-slate-700">Beneficiary contact details</summary>
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="min-w-0 space-y-1">
                    <Label>Contact Number</Label>
                    <Input value={selectedBeneficiaryOption?.contactNumber || ""} placeholder="Not available" disabled className="bg-slate-50" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label>Address</Label>
                    <Input value={selectedBeneficiaryOption?.address || ""} placeholder="Not available" disabled className="bg-slate-50" />
                  </div>
                </div>
              </details>}
            </CardContent>
          </Card>

          {/* Section B: Production Records from Production Clerk */}
          <Card
            id="payroll-correction-production-section"
            tabIndex={-1}
            className={`scroll-mt-8 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-production-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base text-emerald-700">Production Records</CardTitle>
                    {correctionNeedsReviewBadge("payroll-correction-production-section")}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">Production records included in this beneficiary&apos;s payroll preparation.</p>
                </div>
                <p className="shrink-0 text-xs text-muted-foreground">Read-only</p>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-3">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-production-section" discrepancies={productionCorrectionNoticeDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              {managerUsdMode ? (
                <PayrollPricingBreakdown
                  preview={pricingPreview}
                  loading={pricingPreviewLoading}
                  error={pricingPreviewError}
                  productionLoading={isProductionSourcesLoading}
                  productionError={currentProductionSourcesError}
                  hasProductionContext={hasProductionContext}
                  hasEligibleSources={matchedProductionRecords.length > 0}
                  existingSubmittedPayrollSlipNo={existingSubmittedPayroll?.slipNo}
                  compactCorrectionView={isReturnedCorrection}
                  correctionDiscrepancy={isReturnedCorrection ? productionCorrectionDiscrepancy : null}
                  onRetry={() => setProductionSourceReloadKey((current) => current + 1)}
                  onViewExistingPayroll={existingSubmittedPayroll ? () => onViewExistingPayroll(existingSubmittedPayroll) : undefined}
                />
              ) : (
                <>
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Production Record Ref.</TableHead>
                      <TableHead>Harvest Date</TableHead>
                      <TableHead className="text-right">Class A Boxes</TableHead>
                      <TableHead className="text-right">Class B Boxes</TableHead>
                      <TableHead className="text-right">Special Product</TableHead>
                      <TableHead className="text-right">Total Boxes</TableHead>
                      {managerUsdMode && <TableHead>Applied Rate Version</TableHead>}
                      {managerUsdMode && <TableHead className="text-right">USD-to-PHP</TableHead>}
                    </TableRow>
                  </TableHeader>
                <TableBody>
                  {isProductionSourcesLoading ? (
                    <TableRow>
                      <TableCell colSpan={managerUsdMode ? 8 : 6} className="text-center text-muted-foreground h-16">
                        Loading production records...
                      </TableCell>
                    </TableRow>
                  ) : currentProductionSourcesError ? (
                    <TableRow>
                      <TableCell colSpan={managerUsdMode ? 8 : 6} className="text-center text-muted-foreground h-16">
                        <span>{currentProductionSourcesError}</span>{" "}
                        <Button type="button" variant="ghost" size="sm" onClick={() => setProductionSourceReloadKey((current) => current + 1)}>
                          Retry
                        </Button>
                      </TableCell>
                    </TableRow>
                  ) : matchedProductionRecords.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={managerUsdMode ? 8 : 6} className="text-center text-muted-foreground h-16">
                        No available production records for this beneficiary and payroll period.
                      </TableCell>
                    </TableRow>
                  ) : (
                    matchedProductionRecords.map((record) => (
                      (() => {
                        const pricedSource = pricingPreview?.sources.find((source) => source.source_table === record.sourceTable && source.source_record_id === record.dbId);
                        return (
                          <TableRow key={`${record.sourceTable}:${record.dbId}`}>
                            <TableCell className="font-medium">{record.refNo}</TableCell>
                            <TableCell>{record.harvestDate}</TableCell>
                            <TableCell className="text-right">{formatPayrollQuantity(record.classA)}</TableCell>
                            <TableCell className="text-right">{formatPayrollQuantity(record.classB)}</TableCell>
                            <TableCell className="text-right">{formatPayrollQuantity(record.special)}</TableCell>
                            <TableCell className="text-right font-semibold">{formatPayrollQuantity(record.total)}</TableCell>
                            {managerUsdMode && <TableCell className="max-w-44 break-all text-xs">{pricingPreviewLoading ? "Resolving…" : pricedSource?.applied_rate_version_id ?? "Unavailable"}</TableCell>}
                            {managerUsdMode && <TableCell className="text-right whitespace-nowrap">{pricedSource ? formatPayrollPricingAmount(pricedSource.usd_to_php_rate, "PHP") : "—"}</TableCell>}
                          </TableRow>
                        );
                      })()
                    ))
                  )}
                </TableBody>
                </Table>
              </div>

              <button
                onClick={() => setShowProductionDetails(!showProductionDetails)}
                className="flex items-center gap-2 text-sm text-emerald-700 hover:underline"
              >
                {showProductionDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                {showProductionDetails ? "Hide" : "Show"} box classification breakdown
              </button>

              {showProductionDetails && (
                <div className="border rounded-md p-4 bg-slate-50 space-y-2">
                  {matchedProductionRecords.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center">No production details available</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-sm font-semibold mb-2 text-emerald-700">Class A Boxes</p>
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between"><span>Big Hands:</span><span>{classABigBoxes}</span></div>
                          <div className="flex justify-between"><span>Small Hands:</span><span>{classASmallBoxes}</span></div>
                          <div className="flex justify-between"><span>CPs:</span><span>{classACpBoxes}</span></div>
                        </div>
                      </div>
                      <div>
                        <p className="text-sm font-semibold mb-2 text-amber-700">Class B Boxes</p>
                        <div className="space-y-1 text-sm">
                          <div className="flex justify-between"><span>Big Hands:</span><span>{classBBigBoxes}</span></div>
                          <div className="flex justify-between"><span>Small Hands:</span><span>{classBSmallBoxes}</span></div>
                          <div className="flex justify-between"><span>CPs:</span><span>{classBCpBoxes}</span></div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Section C: Earnings Computation */}
          {!managerUsdMode && (
          <Card
            id="payroll-correction-earnings-section"
            tabIndex={-1}
            className={`scroll-mt-8 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-earnings-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base text-emerald-700">Earnings Computation</CardTitle>
                {correctionNeedsReviewBadge("payroll-correction-earnings-section")}
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-3">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-earnings-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product Classification</TableHead>
                      <TableHead className="text-right">Boxes</TableHead>
                      <TableHead className="text-right">Rate per Box</TableHead>
                      <TableHead className="text-right">Subtotal</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>Class A — Big Hands</TableCell>
                    <TableCell className="text-right">{classABigBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassABigHands} onChange={setPriceClassABigHands} label="Class A Big Hands rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassABigHands, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Class A — Small Hands</TableCell>
                    <TableCell className="text-right">{classASmallBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassASmallHands} onChange={setPriceClassASmallHands} label="Class A Small Hands rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassASmallHands, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Class A — CPs</TableCell>
                    <TableCell className="text-right">{classACpBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassACps} onChange={setPriceClassACps} label="Class A CPs rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassACps, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="bg-emerald-50/50">
                    <TableCell className="font-semibold">Class A Total</TableCell>
                    <TableCell className="text-right font-semibold">{classABoxes}</TableCell><TableCell />
                    <TableCell className="text-right font-semibold">{formatPayrollCurrencyAmount(subtotalA, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Class B — Big Hands</TableCell>
                    <TableCell className="text-right">{classBBigBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassBBigHands} onChange={setPriceClassBBigHands} label="Class B Big Hands rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassBBigHands, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Class B — Small Hands</TableCell>
                    <TableCell className="text-right">{classBSmallBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassBSmallHands} onChange={setPriceClassBSmallHands} label="Class B Small Hands rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassBSmallHands, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Class B — CPs</TableCell>
                    <TableCell className="text-right">{classBCpBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceClassBCps} onChange={setPriceClassBCps} label="Class B CPs rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalClassBCps, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="bg-amber-50/50">
                    <TableCell className="font-semibold">Class B Total</TableCell>
                    <TableCell className="text-right font-semibold">{classBBoxes}</TableCell><TableCell />
                    <TableCell className="text-right font-semibold">{formatPayrollCurrencyAmount(subtotalB, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>Special Product</TableCell>
                    <TableCell className="text-right">{specialBoxes}</TableCell>
                    <TableCell className="text-right"><CurrencyInput value={priceSpecial} onChange={setPriceSpecial} label="Special Product rate per box" /></TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(subtotalSpecial, "PHP")}</TableCell>
                  </TableRow>
                </TableBody>
                </Table>
              </div>
              <div className="flex justify-between items-center p-3 bg-emerald-50 rounded-md">
                <span className="font-semibold text-emerald-700">Gross Income</span>
                <span className="text-xl font-bold text-emerald-700">{formatPayrollCurrencyAmount(grossIncome, "PHP")}</span>
              </div>
            </CardContent>
          </Card>
          )}

          {/* Section D: Material Credit Deductions */}
          <Card
            id="payroll-correction-credits-section"
            tabIndex={-1}
            className={`scroll-mt-8 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-credits-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex items-center justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base text-amber-700">{isReturnedCorrection ? "Material Credit Deductions" : "Credit Materials from Inventory Bookkeeper"}</CardTitle>
                  {correctionNeedsReviewBadge("payroll-correction-credits-section")}
                </div>
                <p className="text-xs text-muted-foreground">Read-only</p>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-3">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-credits-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Credit Ref. No.</TableHead>
                      <TableHead>Date Issued</TableHead>
                      <TableHead>Material Name</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                      <TableHead>Unit</TableHead>
                      {!shouldCondenseCreditBalances && <TableHead className="text-right">Remaining Balance</TableHead>}
                      <TableHead className="text-right">Amount Charged</TableHead>
                    </TableRow>
                  </TableHeader>
                <TableBody>
                  {creditMaterials.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={shouldCondenseCreditBalances ? 6 : 7} className="text-center text-muted-foreground h-16">
                        No credit material deductions found for this beneficiary.
                      </TableCell>
                    </TableRow>
                  ) : (
                    creditMaterials.map((credit) => (
                      <TableRow key={credit.refNo}>
                        <TableCell className="font-medium">{credit.refNo}</TableCell>
                        <TableCell>{credit.dateIssued}</TableCell>
                        <TableCell>{credit.materialName}</TableCell>
                        <TableCell className="text-right">{formatPayrollQuantity(credit.quantity)}</TableCell>
                        <TableCell>{credit.unit}</TableCell>
                        {!shouldCondenseCreditBalances && <TableCell className="text-right">{formatPayrollCurrencyAmount(credit.remaining, "PHP")}</TableCell>}
                        <TableCell className="text-right">{formatPayrollCurrencyAmount(credit.amountCharged, "PHP")}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
                </Table>
              </div>
              {shouldCondenseCreditBalances && (
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer select-none hover:text-slate-700">View remaining balance details</summary>
                  <ul className="mt-2 space-y-1">
                    {creditMaterials.map((credit) => (
                      <li key={credit.refNo} className="flex flex-wrap justify-between gap-x-4">
                        <span className="break-all">{credit.refNo}</span>
                        <span>Remaining balance: {formatPayrollCurrencyAmount(credit.remaining, "PHP")}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="flex justify-between items-center p-3 bg-amber-50 rounded-md">
                <span className="font-semibold text-amber-700">Total Material Credit Deductions</span>
                <span className="text-xl font-bold text-amber-700">{displayCreditDeductions}</span>
              </div>
            </CardContent>
          </Card>

          {/* Section E: Labor Cost */}
          <Card
            id="payroll-correction-labor-section"
            tabIndex={-1}
            className={`scroll-mt-8 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-labor-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">Labor Cost</CardTitle>
                {correctionNeedsReviewBadge("payroll-correction-labor-section")}
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-labor-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 lg:grid-cols-[260px_1fr]">
                <Label htmlFor="labor-cost-amount" className="lg:col-start-1">Labor Cost Amount</Label>
                <div className="relative lg:col-start-1 lg:row-start-2">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">&#8369;</span>
                  <Input
                    id="labor-cost-amount"
                    type="text"
                    inputMode="decimal"
                    value={laborCost}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (/^\d*\.?\d{0,2}$/.test(value)) setLaborCost(value);
                    }}
                    className="h-9 pl-7 text-right"
                  />
                </div>
                <div className={isReturnedCorrection
                  ? "flex h-9 items-center text-sm text-muted-foreground lg:col-start-2 lg:row-start-2"
                  : "flex h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-muted-foreground lg:col-start-2 lg:row-start-2"}
                >
                  {isReturnedCorrection ? "Enter ₱0.00 if not applicable." : "Leave this as ₱0.00 when no labor charge applies to this payroll."}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Section F: Other Authorized Deductions */}
          <Card
            id="payroll-correction-other-section"
            tabIndex={-1}
            className={`scroll-mt-8 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-other-section")}`}
          >
            <CardHeader className={isReturnedCorrection ? "flex-col items-start gap-3 p-4 pb-2 sm:flex-row sm:items-center sm:justify-between" : "p-4 pb-2"}>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">Other Authorized Deductions</CardTitle>
                {correctionNeedsReviewBadge("payroll-correction-other-section")}
              </div>
              <div className={isReturnedCorrection ? "flex flex-wrap gap-2" : "flex flex-col gap-2 sm:flex-row"}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setOtherDeductions([...otherDeductions, { type: deductionTypes[0] ?? "", amount: "0" }])}
                >
                  <Plus className="h-4 w-4 mr-1" />Add Authorized Deduction
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setOpenDeductionType(true)}>
                  <Plus className="h-4 w-4 mr-1" />Add Deduction Type
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-other-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              {otherDeductions.length === 0 ? (
                <div className="text-center text-muted-foreground py-5 border rounded-md bg-slate-50">
                  No authorized deductions added.
                </div>
              ) : (
                <div className={isReturnedCorrection ? "space-y-2" : "space-y-3"}>
                  {otherDeductions.map((deduction, i) => (
                    <div key={i} className={isReturnedCorrection
                      ? "grid grid-cols-1 items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-[minmax(0,1fr)_180px_auto]"
                      : "grid grid-cols-1 items-start gap-3 rounded-md border bg-slate-50 p-3 lg:grid-cols-[minmax(0,1fr)_180px_auto]"}
                    >
                      <Select
                        value={deduction.type}
                        onValueChange={(value) => {
                          const updated = [...otherDeductions];
                          updated[i].type = value;
                          setOtherDeductions(updated);
                        }}
                      >
                        <SelectTrigger className="h-9 min-w-0"><SelectValue placeholder="Select deduction type" /></SelectTrigger>
                        <SelectContent>
                          {deductionTypes.map((type) => (
                            <SelectItem key={type} value={type}>{type}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <div>
                        <div className="relative">
                          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">&#8369;</span>
                          <Input
                            type="text"
                            inputMode="decimal"
                            placeholder="0.00"
                            className={`h-9 pl-7 text-right ${(parseFloat(deduction.amount) || 0) < MIN_AUTHORIZED_DEDUCTION_AMOUNT ? "border-red-300 focus-visible:ring-red-200" : ""}`}
                            value={deduction.amount}
                            onFocus={(event) => event.currentTarget.select()}
                            onChange={(e) => {
                              const value = e.target.value;
                              if (!/^\d*\.?\d{0,2}$/.test(value)) return;
                              const updated = [...otherDeductions];
                              updated[i].amount = value;
                              setOtherDeductions(updated);
                            }}
                          />
                        </div>
                        {isReturnedCorrection && (parseFloat(deduction.amount) || 0) < MIN_AUTHORIZED_DEDUCTION_AMOUNT && (
                          <div className="mt-1 text-right text-[11px] text-red-600">
                            Minimum {formatPayrollCurrencyAmount(MIN_AUTHORIZED_DEDUCTION_AMOUNT, "PHP")}
                          </div>
                        )}
                        {!isReturnedCorrection && (
                          <div className="mt-1 text-right text-[11px] text-muted-foreground">
                            Minimum: {formatPayrollCurrencyAmount(MIN_AUTHORIZED_DEDUCTION_AMOUNT, "PHP")}
                          </div>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-9 w-9 p-0 text-red-600 hover:text-red-700"
                        onClick={() => setOtherDeductions(otherDeductions.filter((_, idx) => idx !== i))}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Dialog open={openDeductionType} onOpenChange={setOpenDeductionType}>
            <DialogContent className="w-[calc(100vw-1rem)] sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Add Deduction Type</DialogTitle>
                <DialogDescription>Create another authorized deduction type for this payroll form.</DialogDescription>
              </DialogHeader>
              <div className="space-y-1">
                <Label>Deduction Type</Label>
                <Input value={newDeductionType} onChange={(event) => setNewDeductionType(event.target.value)} placeholder="Enter deduction type" />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpenDeductionType(false)}>Cancel</Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={addDeductionType}>Save Type</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {managerUsdMode && (
            <div
              id="payroll-correction-summary-section"
              tabIndex={-1}
              className={`scroll-mt-8 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-summary-section")}`}
            >
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-summary-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
            <PayrollPricingSummary
              preview={pricingPreview}
              summary={managerPricingSummary}
              loading={pricingPreviewLoading}
              error={pricingPreviewError}
              inputError={managerPricingSummaryError}
              productionLoading={isProductionSourcesLoading}
              productionError={currentProductionSourcesError}
              hasProductionContext={hasProductionContext}
              hasEligibleSources={matchedProductionRecords.length > 0}
              existingSubmittedPayrollSlipNo={existingSubmittedPayroll?.slipNo}
            />
            </div>
          )}

          {/* Section G: Final Payroll Summary */}
          {!managerUsdMode && (
          <Card
            id="payroll-correction-summary-section"
            tabIndex={-1}
            className={`scroll-mt-8 border-emerald-200 bg-gradient-to-br from-emerald-50 to-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${correctionSectionClassName("payroll-correction-summary-section")}`}
          >
            <CardHeader className="p-4 pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base text-emerald-700">{isReturnedCorrection ? "Consolidated Payroll Summary" : "Final Payroll Summary"}</CardTitle>
                {correctionNeedsReviewBadge("payroll-correction-summary-section")}
              </div>
            </CardHeader>
            <CardContent className="space-y-3 p-4 pt-2">
              <PayrollCorrectionSectionNotice sectionId="payroll-correction-summary-section" discrepancies={correctionDiscrepancies} activeKey={activeCorrectionKey} managerUsdMode={managerUsdMode} />
              {isReturnedCorrection ? (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-md bg-slate-50 px-3 py-2">
                      <div className="text-xs text-muted-foreground">Gross Income</div>
                      <div className="mt-1 font-semibold tabular-nums">{displayGross}</div>
                    </div>
                    <div className="rounded-md bg-rose-50/70 px-3 py-2 text-rose-700">
                      <div className="text-xs">Total Deductions</div>
                      <div className="mt-1 font-semibold tabular-nums">{displayTotalDeductions}</div>
                    </div>
                  </div>
                  <div className={`flex flex-col gap-1 rounded-md px-3 py-3 sm:flex-row sm:items-center sm:justify-between ${netSummaryTone.container}`}>
                    <span className={`font-semibold ${netSummaryTone.text}`}>Provisional Net Pay</span>
                    <span className={`text-2xl font-bold tabular-nums ${netSummaryTone.text}`}>{displayNet}</span>
                  </div>
                </>
              ) : (
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Gross Income</span>
                    <span className="font-semibold">{displayGross}</span>
                  </div>
                  <div className="flex justify-between text-sm text-amber-700">
                    <span>Material Credit Deductions</span>
                    <span className="font-semibold">−{displayCreditDeductions}</span>
                  </div>
                  {previousBalance > 0 && (
                    <div className="flex justify-between text-sm text-red-600">
                      <span>Previous Unpaid Balance</span>
                      <span className="font-semibold">−{formatPayrollCurrencyAmount(previousBalance, "PHP")}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm text-red-600">
                    <span>Labor Cost</span>
                    <span className="font-semibold">−{formatPayrollCurrencyAmount(laborCostAmount, "PHP")}</span>
                  </div>
                  <div className="flex justify-between text-sm text-red-600">
                    <span>Other Authorized Deductions</span>
                    <span className="font-semibold">−{formatPayrollCurrencyAmount(otherDeductionsTotal, "PHP")}</span>
                  </div>
                  {otherDeductions
                    .filter((deduction) => (parseFloat(deduction.amount) || 0) > 0)
                    .map((deduction, index) => (
                      <div key={`${deduction.type}-${index}`} className="flex justify-between pl-4 text-xs text-red-600">
                        <span>{deduction.type?.trim() || "Other Deduction"}</span>
                        <span className="font-medium">−{formatPayrollCurrencyAmount(Number(deduction.amount) || 0, "PHP")}</span>
                      </div>
                    ))}
                  <div className="flex justify-between border-t pt-2 text-sm">
                    <span className="font-semibold">Total Deductions</span>
                    <span className="font-semibold text-red-600">{displayTotalDeductions}</span>
                  </div>
                  <div className={`flex items-center justify-between rounded-md border-t-2 border-emerald-300 px-3 pt-3 ${netSummaryTone.container}`}>
                    <span className={`text-lg font-bold ${netSummaryTone.text}`}>Net Income</span>
                    <span className={`text-2xl font-bold ${netSummaryTone.text}`}>{displayNet}</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
          )}

          {/* Section H: Payroll Tracking */}
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-base">Payroll Tracking</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-3">
              <div className={`grid grid-cols-1 gap-3 ${isReturnedCorrection ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
                {!isReturnedCorrection && <div className="space-y-1">
                  <Label>Payroll Slip Number</Label>
                  <Input
                    value={editRecord?.slipNo || nextSlipNo}
                    placeholder="Auto-generated"
                    disabled
                    className="bg-slate-50"
                  />
                </div>}
                <div className="space-y-1">
                  <Label>Validation Status</Label>
                  <div>
                    {editRecord ? (
                      editRecord.validationStatus === "Draft" ? (
                        <Badge className="bg-slate-100 text-slate-700">Draft</Badge>
                      ) : editRecord.validationStatus === "Returned for Correction" ? (
                        <Badge className="bg-amber-100 text-amber-700">Returned for Correction</Badge>
                      ) : (
                        <Badge className="bg-violet-100 text-violet-700">{editRecord.validationStatus}</Badge>
                      )
                    ) : (
                      <Badge className="bg-slate-100 text-slate-700">Draft</Badge>
                    )}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Approval Status</Label>
                  <div>
                    <Badge className="bg-slate-100 text-slate-700">
                      {editRecord?.approvalStatus || "Pending Approval"}
                    </Badge>
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <Label>Notes</Label>
                <Textarea placeholder="Optional notes or remarks..." rows={2} />
              </div>
            </CardContent>
          </Card>
          </div>
        </div>

        {/* Sticky Footer with Buttons */}
        <div className={`border-t border-slate-200 bg-white px-4 py-3 sm:px-5 ${isReturnedCorrection ? "z-10 shrink-0 shadow-[0_-4px_12px_rgba(15,23,42,0.04)]" : ""}`}>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button variant="outline" onClick={handleClose} disabled={!!savingAction}>Cancel</Button>
            {editRecord ? (
              <>
                <Button
                  variant="outline"
                  className="border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                  onClick={() => handleSave("Draft")}
                  disabled={!!savingAction || isProductionSourcesLoading || !!currentProductionSourcesError || managerPricingUnavailable}
                >
                  {savingAction === "draft" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                  {savingAction === "draft" ? "Updating..." : "Update Draft"}
                </Button>
                <Button
                  className="bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => handleSave("Submitted for Validation")}
                  disabled={!!savingAction || isProductionSourcesLoading || !!currentProductionSourcesError || managerPricingUnavailable}
                >
                  {savingAction === "submit" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}
                  {savingAction === "submit"
                    ? (editRecord.validationStatus === "Returned for Correction" ? "Resubmitting..." : "Submitting...")
                    : (editRecord.validationStatus === "Returned for Correction" ? "Update & Resubmit for Validation" : "Update & Submit for Validation")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  className="border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                  onClick={() => handleSave("Draft")}
                  disabled={!!savingAction || isProductionSourcesLoading || !!currentProductionSourcesError || managerPricingUnavailable}
                >
                  {savingAction === "draft" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                  {savingAction === "draft" ? "Saving..." : "Save as Draft"}
                </Button>
                <Button
                  className="bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => handleSave("Submitted for Validation")}
                  disabled={!!savingAction || isProductionSourcesLoading || !!currentProductionSourcesError || managerPricingUnavailable}
                >
                  {savingAction === "submit" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}
                  {savingAction === "submit" ? "Submitting..." : "Submit for Validation"}
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ViewPayrollSlipDialog({ slip, beneficiaries = [], productionRecords = [], creditTransactions = [], auditEntries = [], onClose, onEdit, onSubmit }: {
  slip: PayrollRecord;
  beneficiaries?: BeneficiaryOption[];
  productionRecords?: PayrollProductionRecord[];
  creditTransactions?: PayrollCreditMaterial[];
  auditEntries?: PayrollAuditRecord[];
  onClose: () => void;
  onEdit?: (record: PayrollRecord) => void;
  onSubmit?: (record: PayrollRecord) => Promise<void> | void;
}) {
  if (!slip) return null;

  const [showBoxBreakdown, setShowBoxBreakdown] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const getValidationBadge = (status: string) => {
    if (status === "Draft") return <Badge className="bg-slate-100 text-slate-700">Draft</Badge>;
    if (status === "Submitted for Validation") return <Badge className="bg-violet-100 text-violet-700">Submitted</Badge>;
    if (status === "Validated") return <Badge className="bg-emerald-100 text-emerald-700">Validated</Badge>;
    return <Badge className="bg-amber-100 text-amber-700">Returned</Badge>;
  };

  const getApprovalBadge = (status: string) => {
    if (status === "Approved") return <Badge className="bg-emerald-100 text-emerald-700">Approved</Badge>;
    if (status === "Rejected") return <Badge className="bg-red-100 text-red-700">Rejected</Badge>;
    return <Badge className="bg-slate-100 text-slate-700">Pending</Badge>;
  };

  const classABoxes = slip.classABoxes ?? 0;
  const classBBoxes = slip.classBBoxes ?? 0;
  const specialBoxes = slip.specialBoxes ?? 0;
  const beneficiaryRecord = beneficiaries.find((beneficiary) => slip.beneficiaryId && beneficiary.dbId === slip.beneficiaryId);
  const beneficiaryCode = slip.beneficiaryCode || beneficiaryRecord?.code || "-";
  const beneficiaryContactNumber = slip.beneficiaryContactNumber || beneficiaryRecord?.contactNumber || "-";
  const beneficiaryAddress = slip.beneficiaryAddress || beneficiaryRecord?.address || "-";
  const preparedByName = slip.preparedByName?.trim() || "-";
  const sourceProductionRecords = productionRecords.filter((record) => {
    if (!slip.beneficiaryId || record.beneficiaryId !== slip.beneficiaryId) return false;
    if (slip.productionSources?.length) {
      return slip.productionSources.some((source) => source.sourceTable === record.sourceTable && source.id === record.dbId);
    }
    return !!slip.productionRecordId && record.dbId === slip.productionRecordId;
  });
  const sourceTotal = (select: (record: PayrollProductionRecord) => number, fallback: number) => sourceProductionRecords.length
    ? sourceProductionRecords.reduce((total, record) => total + select(record), 0)
    : fallback;

  const productionData = {
    refNo: sourceProductionRecords.length ? sourceProductionRecords.map((record) => record.refNo).join(", ") : (slip.productionRecordId ? String(slip.productionRecordId) : "-"),
    harvestDate: sourceProductionRecords[0]?.harvestDate ?? slip.harvestDate,
    classA: {
      total: sourceTotal((record) => record.classA, classABoxes),
      bigHands: sourceTotal((record) => record.classA_big, slip.classABigHands ?? 0),
      smallHands: sourceTotal((record) => record.classA_small, slip.classASmallHands ?? 0),
      cps: sourceTotal((record) => record.classA_cp, slip.classACps ?? 0),
    },
    classB: {
      total: sourceTotal((record) => record.classB, classBBoxes),
      bigHands: sourceTotal((record) => record.classB_big, slip.classBBigHands ?? 0),
      smallHands: sourceTotal((record) => record.classB_small, slip.classBSmallHands ?? 0),
      cps: sourceTotal((record) => record.classB_cp, slip.classBCps ?? 0),
    },
    special: sourceTotal((record) => record.special, specialBoxes),
  };
  const managerPricingSources = mapPayrollPricingSources(
    slip.pricingSources,
    sourceProductionRecords.map((record) => ({
      source_table: record.sourceTable,
      id: record.dbId,
      record_no: record.refNo,
    })),
  );
  const isManagerUsdPriced = slip.pricingCalculationRuleId != null;

  // Pricing
  const priceClassA = slip.classAPrice ?? 0;
  const priceClassB = slip.classBPrice ?? 0;
  const priceSpecial = slip.specialPrice ?? 0;
  const hasSevenRates = [slip.classABigHandsPrice, slip.classASmallHandsPrice, slip.classACpsPrice, slip.classBBigHandsPrice, slip.classBSmallHandsPrice, slip.classBCpsPrice].every((rate) => rate !== null && rate !== undefined);
  const categoryEarnings = [
    { label: "Class A — Big Hands", quantity: productionData.classA.bigHands, rate: slip.classABigHandsPrice, subtotal: productionData.classA.bigHands * (slip.classABigHandsPrice ?? 0) },
    { label: "Class A — Small Hands", quantity: productionData.classA.smallHands, rate: slip.classASmallHandsPrice, subtotal: productionData.classA.smallHands * (slip.classASmallHandsPrice ?? 0) },
    { label: "Class A — CPs", quantity: productionData.classA.cps, rate: slip.classACpsPrice, subtotal: productionData.classA.cps * (slip.classACpsPrice ?? 0) },
    { label: "Class B — Big Hands", quantity: productionData.classB.bigHands, rate: slip.classBBigHandsPrice, subtotal: productionData.classB.bigHands * (slip.classBBigHandsPrice ?? 0) },
    { label: "Class B — Small Hands", quantity: productionData.classB.smallHands, rate: slip.classBSmallHandsPrice, subtotal: productionData.classB.smallHands * (slip.classBSmallHandsPrice ?? 0) },
    { label: "Class B — CPs", quantity: productionData.classB.cps, rate: slip.classBCpsPrice, subtotal: productionData.classB.cps * (slip.classBCpsPrice ?? 0) },
  ];
  const subtotalClassA = hasSevenRates
    ? categoryEarnings.slice(0, 3).reduce((sum, item) => sum + item.subtotal, 0)
    : productionData.classA.total * priceClassA;
  const subtotalClassB = hasSevenRates
    ? categoryEarnings.slice(3).reduce((sum, item) => sum + item.subtotal, 0)
    : productionData.classB.total * priceClassB;
  const subtotalSpecial = productionData.special * priceSpecial;
  const grossIncome = slip.grossIncome;

  const materialDeductions = creditTransactions
    .filter((credit) => beneficiaryCode !== "-" && credit.beneficiaryAccountId.trim().toUpperCase() === beneficiaryCode.trim().toUpperCase())
    .map((credit) => ({
      refNo: credit.refNo,
      dateIssued: credit.dateIssued,
      materialName: credit.materialName || "Material credit",
      quantity: credit.quantity,
      unit: credit.unit,
      unitPrice: credit.quantity > 0 ? credit.amountCharged / credit.quantity : credit.amountCharged,
      totalCredit: credit.amountCharged,
      deductionApplied: credit.deductionAmount > 0 ? credit.deductionAmount : credit.remaining,
      remainingBalance: credit.remaining,
    }));

  // Total material deductions (all materials, not filtered)
  const itemizedMaterialDeductionsTotal = materialDeductions.reduce((sum, m) => sum + m.deductionApplied, 0);
  const totalMaterialDeductions = slip.creditDeduction ?? itemizedMaterialDeductionsTotal;
  const previousUnpaid = slip.previousBalance ?? 0;
  const laborCostAmount = slip.laborCost ?? 0;
  const otherAuthorizedDeductionsTotal = slip.otherDeductions ?? 0;
  const otherAuthorizedDeductionItems = slip.otherDeductionItems ?? [];
  const displayedOtherAuthorizedDeductionItems = otherAuthorizedDeductionItems.length > 0
    ? otherAuthorizedDeductionItems
    : otherAuthorizedDeductionsTotal > 0
      ? [{ type: "Other Approved Deductions", amount: otherAuthorizedDeductionsTotal }]
      : [];
  const totalDeductions = slip.totalDeductions;
  const netIncome = slip.netIncome;

  // Validation checks
  const computedTotalBoxes = productionData.classA.total + productionData.classB.total + productionData.special;
  const totalBoxesProduction = computedTotalBoxes > 0 ? computedTotalBoxes : slip.totalBoxes;
  const validationErrors = [];

  if (totalBoxesProduction !== slip.totalBoxes) {
    validationErrors.push("Total boxes mismatch with production record");
  }
  if (Math.abs(grossIncome - slip.grossIncome) > 0.01) {
    validationErrors.push("Gross income computation mismatch");
  }
  if (Math.abs(totalDeductions - slip.totalDeductions) > 0.01) {
    validationErrors.push("Total deductions mismatch");
  }
  if (Math.abs(netIncome - slip.netIncome) > 0.01) {
    validationErrors.push("Net income mismatch");
  }
  if (materialDeductions.some(m => m.remainingBalance < 0)) {
    validationErrors.push("Negative remaining balance detected");
  }
  if (materialDeductions.some(m => m.deductionApplied > m.totalCredit)) {
    validationErrors.push("Deduction exceeds total credit");
  }

  const isValid = validationErrors.length === 0;
  const canSubmitFromView = slip.validationStatus === "Draft" || slip.validationStatus === "Returned for Correction";
  const submitButtonLabel = slip.validationStatus === "Returned for Correction" ? "Resubmit for Validation" : "Submit for Validation";
  const editButtonLabel = slip.validationStatus === "Returned for Correction" ? "Edit Correction" : "Edit";

  const downloadPdf = () => {
    const doc = new jsPDF();
    const moneyText = (value: number | string) => formatPayrollCurrencyAmount(value, "PHP");
    let y = 18;

    doc.setFontSize(16);
    doc.text("DARBCO Beneficiary Payroll Slip", 14, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Slip No.: ${slip.slipNo}`, 14, y);
    doc.text(`Date Generated: ${formatSystemDateTime()}`, 115, y);
    y += 7;
    doc.text(`Beneficiary: ${slip.beneficiary}`, 14, y);
    y += 7;
    doc.text(`Payroll Period: ${slip.period}`, 14, y);
    y += 7;
    doc.text(`Harvest Date: ${slip.harvestDate}`, 14, y);
    y += 10;

    doc.setFontSize(12);
    doc.text("Earnings", 14, y);
    y += 7;
    doc.setFontSize(10);
    (hasSevenRates ? [
      ...categoryEarnings.map((item) => [item.label, item.quantity, item.rate ?? 0, item.subtotal] as const),
      ["Special Product", productionData.special, priceSpecial, subtotalSpecial] as const,
    ] : [
      ["Legacy Class A", productionData.classA.total, priceClassA, subtotalClassA] as const,
      ["Legacy Class B", productionData.classB.total, priceClassB, subtotalClassB] as const,
      ["Special Product", productionData.special, priceSpecial, subtotalSpecial] as const,
    ]).forEach(([label, boxes, price, subtotal]) => {
      doc.text(`${label}: ${formatPayrollQuantity(boxes)} boxes x ${moneyText(price)}`, 18, y);
      doc.text(moneyText(subtotal), 150, y, { align: "right" });
      y += 6;
    });
    doc.text("Gross Income", 18, y);
    doc.text(moneyText(grossIncome), 150, y, { align: "right" });
    y += 10;

    doc.setFontSize(12);
    doc.text("Deductions", 14, y);
    y += 7;
    doc.setFontSize(10);
    [
      ["Material Credit Deductions", totalMaterialDeductions],
      ["Previous Unpaid Balance", previousUnpaid],
      ["Labor Cost", laborCostAmount],
      ["Other Authorized Deductions", otherAuthorizedDeductionsTotal],
    ].forEach(([label, amount]) => {
      doc.text(String(label), 18, y);
      doc.text(moneyText(amount), 150, y, { align: "right" });
      y += 6;
    });
    displayedOtherAuthorizedDeductionItems.forEach((deduction) => {
      doc.text(`  ${deduction.type}`, 22, y);
      doc.text(moneyText(deduction.amount), 150, y, { align: "right" });
      y += 6;
    });
    doc.text("Total Deductions", 18, y);
    doc.text(moneyText(totalDeductions), 150, y, { align: "right" });
    y += 6;
    y += 4;
    doc.setFontSize(13);
    doc.text("Net Income", 18, y);
    doc.text(moneyText(netIncome), 150, y, { align: "right" });
    y += 18;

    doc.setFontSize(10);
    doc.text("Prepared By", 32, y, { align: "center" });
    doc.text("Received By", 150, y, { align: "center" });
    doc.line(14, y - 5, 64, y - 5);
    doc.line(125, y - 5, 175, y - 5);
    doc.save(`${slip.slipNo}-payroll-slip.pdf`);
  };

  return (
    <Dialog open={!!slip} onOpenChange={onClose}>
      <DialogContent className="!max-w-[1500px] w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto p-0 overflow-x-hidden">
        {/* Header */}
        <div className="bg-white border-b border-emerald-200">
          <div className="px-4 py-4 sm:px-8">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-center lg:gap-8">
                <div className="flex items-center gap-3">
                  <FileText className="h-6 w-6 text-emerald-700" />
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">Payroll Slip</p>
                    <DialogTitle className="break-words text-xl font-bold text-emerald-700 sm:text-2xl">{slip.slipNo}</DialogTitle>
                    <DialogDescription className="sr-only">
                      Detailed view of payroll slip for {slip.beneficiary} covering period {slip.period}
                    </DialogDescription>
                  </div>
                </div>
                <div className="hidden h-12 w-px bg-slate-300 lg:block"></div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 xl:gap-6">
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Beneficiary</p>
                    <p className="font-semibold">{slip.beneficiary}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Period</p>
                    <p className="font-semibold">{slip.period}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Total Boxes</p>
                    <p className="font-bold text-emerald-700">{totalBoxesProduction} Boxes</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Prepared By</p>
                    <p className="font-semibold">{preparedByName}</p>
                  </div>
                </div>
              </div>
              <div className="flex flex-row flex-wrap gap-2 lg:flex-col">
                {getValidationBadge(slip.validationStatus)}
                {getApprovalBadge(slip.approvalStatus)}
                {isValid ? (
                  <Badge className="bg-emerald-100 text-emerald-700">Validated</Badge>
                ) : (
                  <Badge className="bg-red-100 text-red-700">Has Errors</Badge>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-4 space-y-4 sm:px-8 sm:py-6 sm:space-y-6">
          {slip.validationStatus === "Returned for Correction" && (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="font-semibold text-amber-900">Returned for Correction</div>
                    <p className="mt-1 text-sm text-amber-900">
                      {slip.returnCategory || "Correction"}: {slip.returnReason || "Finance or Manager requested corrections for this payroll slip."}
                    </p>
                    {slip.returnRemarks && <p className="mt-1 text-xs text-amber-800">Remarks: {slip.returnRemarks}</p>}
                  </div>
                  {(slip.returnedByName || slip.returnedAt) && (
                    <div className="text-xs text-amber-800 sm:text-right">
                      <div>{slip.returnedByName || "Returned by reviewer"}</div>
                      <div>{slip.returnedAt}</div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Validation Errors */}
          {!isValid && (
            <Card className="border-red-300 bg-red-50">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-full bg-red-200 flex items-center justify-center flex-shrink-0">
                    <span className="text-red-700 font-bold text-lg">!</span>
                  </div>
                  <div className="flex-1">
                    <h3 className="text-red-700 font-bold text-lg mb-3">Validation Errors Detected</h3>
                    <ul className="space-y-2">
                      {validationErrors.map((error, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="text-red-600 mt-1">-</span>
                          <span className="text-red-600 font-medium">{error}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Beneficiary Information */}
              <Card className="border-emerald-200 shadow-sm">
                <CardHeader className="pb-4 pt-4 px-6 bg-gradient-to-r from-emerald-50 to-white border-b border-emerald-200">
                  <CardTitle className="text-base font-bold text-emerald-700">Beneficiary Information</CardTitle>
                </CardHeader>
                <CardContent className="pt-5 px-6 pb-5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-8 gap-y-4">
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">BENEFICIARY NAME</p>
                      <p className="font-semibold">{slip.beneficiary}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">BENEFICIARY ID</p>
                      <p className="font-semibold">{beneficiaryCode}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">PAYROLL PERIOD</p>
                      <p className="font-semibold">{slip.period}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">HARVEST DATE</p>
                      <p className="font-semibold">{slip.harvestDate}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">CONTACT NUMBER</p>
                      <p className="font-semibold">{beneficiaryContactNumber}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">ADDRESS</p>
                      <p className="font-semibold">{beneficiaryAddress}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">PRODUCTION REFERENCE</p>
                      <p className="font-semibold">{productionData.refNo}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground mb-1">TOTAL BOXES PRODUCED</p>
                      <p className="font-semibold">{totalBoxesProduction} boxes</p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Production Earnings */}
              <Card className="border-emerald-200 shadow-sm">
                <CardHeader className="pb-4 pt-4 px-6 bg-gradient-to-r from-emerald-50 to-white border-b border-emerald-200">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <CardTitle className="text-base font-bold text-emerald-700">Production Earnings</CardTitle>
                    <p className="text-sm text-muted-foreground">Formula: Subtotal = Number of Boxes x Price per Box</p>
                  </div>
                </CardHeader>
                <CardContent className="pt-5 px-6 pb-5 space-y-4">
                  {isManagerUsdPriced ? (
                    managerPricingSources.length > 0 ? (
                      <PayrollPricingSnapshotDetails
                        sources={managerPricingSources}
                        exactGross={slip.exactGrossPhp}
                        roundingAdjustment={slip.grossRoundingAdjustmentPhp}
                        gross={slip.grossAmountExact}
                        deductions={slip.totalDeductionsExact}
                        net={slip.netAmountExact}
                        ruleId={slip.pricingCalculationRuleId}
                        showSettlementSummary={false}
                        showTechnicalSubtitle={false}
                        useFriendlyLabels
                        showRoundingAdjustmentDetails
                        showPricingRuleIdentifier={false}
                        showRateVersionIdentifier={false}
                      />
                    ) : (
                      <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">Saved per-harvest pricing snapshots are unavailable. Review and submission are blocked until the saved source pricing can be reconciled.</p>
                    )
                  ) : (
                  <>
                  <div className="w-full overflow-x-auto">
                    <div className="border rounded-lg overflow-hidden">
                      <Table>
                      <TableHeader>
                        <TableRow className="bg-slate-50">
                          <TableHead className="font-bold py-3 w-[35%]">Classification</TableHead>
                          <TableHead className="text-right font-bold py-3 w-[20%]">Number of Boxes</TableHead>
                          <TableHead className="text-right font-bold py-3 w-[20%]">Price per Box</TableHead>
                          <TableHead className="text-right font-bold py-3 w-[25%]">Subtotal</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {hasSevenRates ? categoryEarnings.map((item) => (
                          <TableRow key={item.label} className="hover:bg-emerald-50/50">
                            <TableCell className="font-semibold py-3">{item.label}</TableCell>
                            <TableCell className="text-right py-3">{item.quantity}</TableCell>
                            <TableCell className="text-right py-3">{formatPayrollCurrencyAmount(item.rate ?? 0, "PHP")}</TableCell>
                            <TableCell className="text-right font-bold text-emerald-700 py-3">{formatPayrollCurrencyAmount(item.subtotal, "PHP")}</TableCell>
                          </TableRow>
                        )) : <>
                          <TableRow><TableCell className="font-semibold py-3">Legacy Class A</TableCell><TableCell className="text-right py-3">{formatPayrollQuantity(productionData.classA.total)}</TableCell><TableCell className="text-right py-3">{formatPayrollCurrencyAmount(priceClassA, "PHP")}</TableCell><TableCell className="text-right font-bold text-emerald-700 py-3">{formatPayrollCurrencyAmount(subtotalClassA, "PHP")}</TableCell></TableRow>
                          <TableRow><TableCell className="font-semibold py-3">Legacy Class B</TableCell><TableCell className="text-right py-3">{formatPayrollQuantity(productionData.classB.total)}</TableCell><TableCell className="text-right py-3">{formatPayrollCurrencyAmount(priceClassB, "PHP")}</TableCell><TableCell className="text-right font-bold text-emerald-700 py-3">{formatPayrollCurrencyAmount(subtotalClassB, "PHP")}</TableCell></TableRow>
                          <TableRow><TableCell colSpan={4} className="text-amber-700">Legacy three-rate record — historical rates are displayed read-only.</TableCell></TableRow>
                        </>}
                        <TableRow className="hover:bg-emerald-50/50">
                          <TableCell className="font-semibold py-3">Special Product</TableCell>
                          <TableCell className="text-right py-3">{productionData.special}</TableCell>
                          <TableCell className="text-right py-3">{formatPayrollCurrencyAmount(priceSpecial, "PHP")}</TableCell>
                          <TableCell className="text-right font-bold text-emerald-700 py-3">{formatPayrollCurrencyAmount(subtotalSpecial, "PHP")}</TableCell>
                        </TableRow>
                        <TableRow className="border-t-2 border-emerald-400 bg-emerald-50">
                          <TableCell colSpan={3} className="font-bold text-emerald-700 py-4">GROSS INCOME <span className="text-muted-foreground font-normal text-sm ml-2">({totalBoxesProduction} Boxes Total)</span></TableCell>
                          <TableCell className="text-right font-bold text-emerald-700 text-xl py-4">{formatPayrollCurrencyAmount(grossIncome, "PHP")}</TableCell>
                        </TableRow>
                      </TableBody>
                      </Table>
                    </div>
                  </div>

                  <button
                    onClick={() => setShowBoxBreakdown(!showBoxBreakdown)}
                    className="flex items-center gap-2 text-sm text-emerald-700 hover:underline font-semibold"
                  >
                    {showBoxBreakdown ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    {showBoxBreakdown ? "Hide" : "Show"} box classification breakdown
                  </button>

                  {showBoxBreakdown && (
                    <div className="border border-emerald-200 rounded-lg p-5 bg-gradient-to-r from-emerald-50 to-slate-50">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8">
                        <div>
                          <p className="font-bold mb-3 text-emerald-700 border-b-2 border-emerald-300 pb-2">
                            Class A Boxes ({formatPayrollQuantity(productionData.classA.total)})
                          </p>
                          <div className="space-y-2">
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">Big Hands:</span>
                              <span className="font-bold">{productionData.classA.bigHands}</span>
                            </div>
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">Small Hands:</span>
                              <span className="font-bold">{productionData.classA.smallHands}</span>
                            </div>
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">CPs:</span>
                              <span className="font-bold">{productionData.classA.cps}</span>
                            </div>
                          </div>
                        </div>
                        <div>
                          <p className="font-bold mb-3 text-amber-700 border-b-2 border-amber-300 pb-2">
                            Class B Boxes ({formatPayrollQuantity(productionData.classB.total)})
                          </p>
                          <div className="space-y-2">
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">Big Hands:</span>
                              <span className="font-bold">{productionData.classB.bigHands}</span>
                            </div>
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">Small Hands:</span>
                              <span className="font-bold">{productionData.classB.smallHands}</span>
                            </div>
                            <div className="flex justify-between py-1">
                              <span className="text-muted-foreground">CPs:</span>
                              <span className="font-bold">{productionData.classB.cps}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  </>
                  )}
                </CardContent>
              </Card>

            {/* Material Credit Deductions */}
            <Card className="border-amber-200 shadow-sm">
                <CardHeader className="pb-4 pt-4 px-6 bg-gradient-to-r from-amber-50 to-white border-b border-amber-200">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <CardTitle className="text-base font-bold text-amber-700">Material Credit Deductions</CardTitle>
                    <p className="text-sm text-muted-foreground">Total Credit = Qty x Unit Price</p>
                  </div>
                </CardHeader>
                <CardContent className="pt-5 px-6 pb-5 space-y-4">
                  {/* Material Deductions Table */}
                  <div className="w-full overflow-x-auto">
                    <div className="border rounded-lg overflow-hidden">
                      <div className="max-h-[400px] overflow-y-auto">
                        <Table>
                        <TableHeader className="sticky top-0 bg-slate-50 z-10">
                          <TableRow>
                            <TableHead className="font-bold py-3">Reference No.</TableHead>
                            <TableHead className="font-bold py-3">Date Issued</TableHead>
                            <TableHead className="font-bold py-3">Material Name</TableHead>
                            <TableHead className="text-right font-bold py-3">Quantity</TableHead>
                            <TableHead className="text-right font-bold py-3">Unit Price</TableHead>
                            <TableHead className="text-right font-bold py-3">Total Amount</TableHead>
                            <TableHead className="text-right font-bold py-3">Deduction Applied</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {materialDeductions.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={7} className="h-16 text-center text-muted-foreground">
                                No material credit deductions found for this payroll.
                              </TableCell>
                            </TableRow>
                          ) : materialDeductions.map((material) => {
                            const hasError = material.remainingBalance < 0 || material.deductionApplied > material.totalCredit;
                            return (
                              <TableRow key={material.refNo} className={hasError ? "bg-red-50 hover:bg-red-100" : "hover:bg-amber-50/50"}>
                                <TableCell className="font-semibold py-3">{material.refNo}</TableCell>
                                <TableCell className="py-3">{material.dateIssued}</TableCell>
                                <TableCell className="py-3">{material.materialName}</TableCell>
                                <TableCell className="text-right py-3">{formatPayrollQuantity(material.quantity)} {material.unit}</TableCell>
                                <TableCell className="text-right py-3">{formatPayrollCurrencyAmount(material.unitPrice, "PHP")}</TableCell>
                                <TableCell className="text-right font-bold py-3">{formatPayrollCurrencyAmount(material.totalCredit, "PHP")}</TableCell>
                                <TableCell className={`text-right font-bold py-3 ${material.deductionApplied > material.totalCredit ? 'text-red-600' : 'text-amber-700'}`}>
                                  {formatPayrollCurrencyAmount(material.deductionApplied, "PHP")}
                                  {material.deductionApplied > material.totalCredit && <span className="ml-1"></span>}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                        </Table>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-between items-center text-sm px-2">
                    <p className="text-muted-foreground">
                      Showing <span className="font-semibold">{materialDeductions.length}</span> material credit {materialDeductions.length === 1 ? "record" : "records"}
                    </p>
                  </div>

                  <div className="flex justify-between items-center p-4 bg-gradient-to-r from-amber-50 to-orange-50 rounded-lg border-2 border-amber-300">
                    <span className="font-bold text-amber-700">Total Material Credit Deductions</span>
                    <span className="font-bold text-amber-700 text-2xl">{formatPayrollCurrencyAmount(totalMaterialDeductions, "PHP")}</span>
                  </div>
                </CardContent>
            </Card>

          {/* Computation Summary - Full Width */}
          <Card className="border-emerald-300 shadow-lg bg-gradient-to-br from-emerald-50 via-white to-blue-50">
            <CardHeader className="px-4 pb-4 pt-4 bg-gradient-to-r from-emerald-100 to-blue-100 border-b-2 border-emerald-300 sm:px-8 sm:pb-5 sm:pt-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-lg font-bold text-emerald-700 sm:text-xl">Computation Summary</CardTitle>
                  <p className="text-sm text-muted-foreground mt-1">Complete breakdown and final payroll computation</p>
                </div>
                <div className="text-sm text-muted-foreground bg-white px-4 py-2 rounded-lg border">
                  <p className="font-semibold">Formula: <span className="text-emerald-700">Net Income = Gross Income - Total Deductions</span></p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-4 sm:px-8 sm:pb-6 sm:pt-6">
              <div className="w-full overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="font-bold text-base py-4">Computation Summary</TableHead>
                      <TableHead className="text-right font-bold text-base py-4 min-w-[200px] whitespace-nowrap">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                <TableBody>
                  <TableRow className="hover:bg-emerald-50/30">
                    <TableCell className="py-4 font-semibold">Gross Income</TableCell>
                    <TableCell className="text-right py-4 font-bold text-emerald-700 text-lg whitespace-nowrap">{isManagerUsdPriced ? formatExactPricingAmount(slip.grossAmountExact, "PHP") : formatPayrollCurrencyAmount(grossIncome, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="hover:bg-amber-50/30">
                    <TableCell className="py-4 pl-8">Material Credit Deductions</TableCell>
                    <TableCell className="text-right py-4 font-semibold text-amber-700 whitespace-nowrap">{formatPayrollCurrencyAmount(totalMaterialDeductions, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="hover:bg-red-50/30">
                    <TableCell className="py-4 pl-8">Previous Unpaid Balance</TableCell>
                    <TableCell className="text-right py-4 font-semibold text-red-600 whitespace-nowrap">{formatPayrollCurrencyAmount(previousUnpaid, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="hover:bg-red-50/30">
                    <TableCell className="py-4 pl-8">Labor Cost</TableCell>
                    <TableCell className="text-right py-4 font-semibold text-red-600 whitespace-nowrap">{formatPayrollCurrencyAmount(laborCostAmount, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="hover:bg-red-50/30">
                    <TableCell className="py-4 pl-8">Other Authorized Deductions</TableCell>
                    <TableCell className="text-right py-4 font-semibold text-red-600 whitespace-nowrap">{formatPayrollCurrencyAmount(otherAuthorizedDeductionsTotal, "PHP")}</TableCell>
                  </TableRow>
                  {displayedOtherAuthorizedDeductionItems.map((deduction, index) => (
                      <TableRow key={`${deduction.type}-${index}`} className="hover:bg-red-50/20">
                        <TableCell className="py-2 pl-12 text-sm text-muted-foreground">{deduction.type}</TableCell>
                        <TableCell className="text-right py-2 text-sm font-medium text-red-600 whitespace-nowrap">
                          {formatPayrollCurrencyAmount(deduction.amount, "PHP")}
                        </TableCell>
                      </TableRow>
                  ))}
                  <TableRow className="border-t-2 border-red-300 bg-red-50">
                    <TableCell className="py-4 font-bold">Total Deductions</TableCell>
                    <TableCell className="text-right py-4 font-bold text-red-600 text-lg whitespace-nowrap">{isManagerUsdPriced ? formatExactPricingAmount(slip.totalDeductionsExact, "PHP") : formatPayrollCurrencyAmount(totalDeductions, "PHP")}</TableCell>
                  </TableRow>
                  <TableRow className="border-t-4 border-emerald-400 bg-gradient-to-r from-emerald-100 to-emerald-50">
                    <TableCell className="py-6 font-bold text-emerald-700 text-lg">NET INCOME <span className="text-muted-foreground font-normal text-sm ml-2">(Amount to be released)</span></TableCell>
                    <TableCell className="text-right py-6 font-bold text-emerald-700 text-2xl whitespace-nowrap sm:text-3xl">{isManagerUsdPriced ? formatExactPricingAmount(slip.netAmountExact, "PHP") : formatPayrollCurrencyAmount(netIncome, "PHP")}</TableCell>
                  </TableRow>
                  {Math.abs(netIncome - slip.netIncome) > 0.01 && (
                    <TableRow className="bg-red-50 border-2 border-red-400">
                      <TableCell colSpan={2} className="py-3 text-center">
                        <span className="text-red-600 font-bold">WARNING: Net income mismatch detected. Expected: {formatPayrollCurrencyAmount(slip.netIncome, "PHP")}</span>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Payroll Audit Trail */}
          <Card className="border-blue-200 shadow-sm">
            <CardHeader className="px-4 pb-4 pt-4 bg-gradient-to-r from-blue-50 to-white border-b border-blue-200 sm:px-8">
              <CardTitle className="text-base font-bold text-blue-700">Payroll Audit Trail</CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 pt-4 sm:px-8 sm:pb-6">
              {auditEntries.length === 0 ? (
                <div className="rounded-md border bg-slate-50 p-4 text-sm text-muted-foreground">
                  No payroll personnel audit records have been captured for this slip yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {auditEntries.map((entry) => (
                    <div key={entry.id} className="grid grid-cols-1 gap-2 rounded-md border bg-white p-3 md:grid-cols-[160px_1fr]">
                      <div>
                        <Badge className={
                          entry.action === "Created" ? "bg-slate-100 text-slate-700" :
                          entry.action === "Edited" ? "bg-amber-100 text-amber-700" :
                          entry.action === "Resubmitted" ? "bg-violet-100 text-violet-700" :
                          "bg-emerald-100 text-emerald-700"
                        }>
                          {entry.action}
                        </Badge>
                        <p className="mt-2 text-xs text-muted-foreground">{entry.timestamp}</p>
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-semibold">{entry.account} <span className="font-normal text-muted-foreground">({entry.role})</span></p>
                        <p className="text-sm text-muted-foreground">{entry.remarks}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Action Buttons */}
          <div className="flex justify-between items-center border-t pt-3 mt-2">
            <Button
              variant="outline"
              onClick={onClose}
              className="border-slate-300 hover:bg-slate-100"
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Back to Records
            </Button>
            <div className="flex gap-2">
              {canSubmitFromView && (
                <>
                  <Button
                    variant="outline"
                    className="border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                    onClick={() => onEdit?.(slip)}
                  >
                    <Edit className="h-4 w-4 mr-1" />
                    {editButtonLabel}
                  </Button>
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700"
                    disabled={!isValid || isSubmitting}
                    onClick={async () => {
                      try {
                        setIsSubmitting(true);
                        await onSubmit?.(slip);
                        onClose();
                      } catch {
                        // The parent submit handler already reports the error toast.
                      } finally {
                        setIsSubmitting(false);
                      }
                    }}
                  >
                    {isSubmitting ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Send className="h-4 w-4 mr-1" />}
                    {isSubmitting ? "Submitting..." : submitButtonLabel}
                  </Button>
                </>
              )}
              {!canSubmitFromView && (
                <>
                  <Button variant="outline" className="border-blue-600 text-blue-700 hover:bg-blue-50" onClick={() => window.print()}>
                    <Printer className="h-4 w-4 mr-1" />
                    Print
                  </Button>
                  <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={downloadPdf}>
                    <Download className="h-4 w-4 mr-1" />
                    Download PDF
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}


