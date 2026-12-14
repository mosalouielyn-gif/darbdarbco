import React, { useState } from "react";
import "./production-clerk.css";
import { DarbcoLayout, NotificationBellSlot } from "../darbco-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "../ui/card";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { DateInput } from "../ui/date-input";
import {
  LayoutDashboard, Package, Boxes, Users, TrendingUp, Plus, Search,
  CheckCircle2, Edit, Trash2, ChevronLeft, ChevronRight, FileText,
  Save, FileBarChart2, ClipboardList, ArrowRight, Loader2, ChevronsUpDown,
  Check, Eye,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { Label } from "../ui/label";
import { User } from "../types";
import { toast } from "sonner";
import { getNegativeNumericTextClass } from "../../lib/numeric-value-display";
import {
  XAxis, YAxis, ResponsiveContainer, Tooltip, BarChart, Bar,
  PieChart, Pie, Cell, CartesianGrid,
} from "recharts";
import {
  createProductionBoxRecord,
  fetchAppData,
  createHarvestRecord,
  deleteHarvestRecord,
  deleteProductionBoxRecord,
  fetchProductionBoxRecords,
  fetchHarvestRecords,
  HarvestRecordInput,
  ProductionBoxRecordInput,
  DuplicateProductionRecordError,
  updateProductionBoxRecord,
  updateHarvestRecord,
  correctPayrollSourceRecord,
  fetchPayrollSourceCorrectionRequest,
  type AppNotification,
} from "../../lib/api";
import { useAppData } from "../../lib/app-data-context";
import { addDaysSystemDate, formatSystemDate, todaySystemDate } from "../../lib/date-time";
import { formatProductionRecordCreatedAt } from "../../lib/production-record-date-time";
import {
  formatProductionBoxRecordReference,
  matchesProductionBoxRecordSearch,
} from "../../lib/production-record-reference";
import { getProductionBoxSpecialProductQuantity } from "../../lib/production-box-table";
import { findPossibleProductionDuplicates } from "../../lib/production-box-duplicates";
import { usePersistentState } from "../../lib/use-persistent-state";
import { formatStructuredPersonName } from "../../lib/structured-person-name";
import { cn } from "../ui/utils";
import { getProductionSourceCorrectionRequestId } from "../../lib/payroll-production-correction-notification";

interface Props { user: User; onLogout: () => void }

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "production", label: "Production", icon: <Package className="h-4 w-4" /> },
];

const harvestRecords: HarvestRecord[] = [];

const productionRecords: ProductionRecord[] = [];

interface HarvestRecord {
  id: number;
  date: string;
  createdAt: string | null;
  beneficiaryId: number | null;
  beneficiary: string;
  harvesterId: number | null;
  harvester: string;
  w11: number;
  w12: number;
  w13: number;
  w14: number;
  total: number;
}

interface ProductionRecord {
  id: number;
  recordNo: string | null;
  date: string;
  createdAt: string | null;
  beneficiaryId: number | null;
  beneficiary: string;
  classA_big: number;
  classA_small: number;
  classA_cp: number;
  classB_big: number;
  classB_small: number;
  classB_cp: number;
  special: number;
  editReason?: string;
}

export function ProductionClerkDashboard({ user, onLogout }: Props) {
  const { data } = useAppData();
  const [active, setActive] = usePersistentState("darbco.productionClerk.active", "dashboard");
  const [prodTab, setProdTab] = usePersistentState("darbco.productionClerk.productionTab", "harvest");
  const [payrollCorrectionRequestId, setPayrollCorrectionRequestId] = useState<number | null>(null);
  const harvestData = (data?.harvestRecords ?? []).map(mapHarvestRecord);
  const productionData = (data?.productionRecords ?? []).map(mapProductionRecord);
  const beneficiariesCount = data?.beneficiaries?.length ?? 0;

  const goToTab = (tab: string) => {
    setProdTab(tab);
    setActive("production");
  };

  const handleNotificationNavigate = async (notification: AppNotification): Promise<boolean> => {
    const requestId = getProductionSourceCorrectionRequestId(notification, user.role);
    if (requestId === null) return false;
    setPayrollCorrectionRequestId(requestId);
    setProdTab("production");
    setActive("production");
    return true;
  };
  const closePayrollCorrectionRequest = React.useCallback(() => setPayrollCorrectionRequestId(null), []);

  return (
    <DarbcoLayout user={user} onLogout={onLogout} navItems={NAV} active={active} onChange={setActive} onNotificationNavigate={handleNotificationNavigate}>
      {active === "dashboard" && <Dashboard goToTab={goToTab} productionData={productionData} harvestData={harvestData} beneficiariesCount={beneficiariesCount} />}
      {active === "production" && (
        <ProductionRecords
          tab={prodTab}
          setTab={setProdTab}
          user={user}
          payrollCorrectionRequestId={payrollCorrectionRequestId}
          onPayrollCorrectionClosed={closePayrollCorrectionRequest}
        />
      )}
    </DarbcoLayout>
  );
}

function Dashboard({ goToTab, productionData, harvestData, beneficiariesCount }: {
  goToTab: (tab: string) => void;
  productionData: ProductionRecord[];
  harvestData: HarvestRecord[];
  beneficiariesCount: number;
}) {
  const metrics = getDashboardMetrics(productionData, harvestData, beneficiariesCount);
  const dailyProduction = getDailyProduction(productionData);
  const classificationBreakdown = getClassificationBreakdown(productionData);
  const classificationTotal = classificationBreakdown.reduce((total, row) => total + row.value, 0);
  const harvestBuligs = getHarvestBuligs(harvestData);
  const hasDailyProduction = dailyProduction.some((row) => row.v > 0);
  const hasClassificationData = classificationBreakdown.some((row) => row.value > 0);
  const hasHarvestData = harvestBuligs.some((row) => row.v > 0);
  const productionDateRange = getRecordDateRange(productionData);
  const harvestDateRange = getRecordDateRange(harvestData);
  const dailyDateRange = dailyProduction.length > 0
    ? formatDateRange(dailyProduction[0].date, dailyProduction[dailyProduction.length - 1].date)
    : "No reporting period yet";

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2"><LayoutDashboard className="h-6 w-6 text-emerald-700" />Production Clerk Dashboard</h1>
        </div>
        <div className="flex items-center gap-3 text-muted-foreground"><span>{formatSystemDate()}</span><NotificationBellSlot /></div>
      </div>

      <section aria-label="Production summary" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <KpiCard icon={<Package />} color="emerald" label="Boxes Today" value={metrics.boxesToday.toLocaleString()} delta={metrics.boxesTodayDelta} onClick={() => goToTab("production")} />
        <KpiCard icon={<Users />} color="sky" label="Total Beneficiaries" value={metrics.totalBeneficiaries.toLocaleString()} delta={`${metrics.activeToday.toLocaleString()} active today`} onClick={() => goToTab("harvest")} />
        <KpiCard icon={<Boxes />} color="amber" label="Total Boxes This Month" value={metrics.boxesThisMonth.toLocaleString()} delta={metrics.monthDelta} />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-base">Daily Production (Boxes)</CardTitle>
            <CardDescription className="text-xs">{dailyDateRange}</CardDescription>
          </CardHeader>
          <CardContent className={hasDailyProduction ? "h-52 pt-2" : "h-32 pt-2"}>
            {hasDailyProduction ? (
              <ResponsiveContainer>
                <BarChart data={dailyProduction} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(value) => formatSystemDate(value, { month: "short", day: "numeric" })}
                    tick={{ fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={12}
                  />
                  <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} width={34} />
                  <Tooltip
                    labelFormatter={(value) => formatSystemDate(String(value))}
                    formatter={(value) => [Number(value).toLocaleString(), "Boxes"]}
                    cursor={{ fill: "#f1f5f9" }}
                  />
                  <Bar dataKey="v" name="Boxes" fill="#059669" maxBarSize={48} radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyDashboardState message="No production boxes recorded in this 7-day period." />
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-base">Boxes by Classification</CardTitle>
            <CardDescription className="text-xs">{productionDateRange}</CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-56 items-center pt-2">
            {hasClassificationData ? (
              <div className="grid w-full grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(10rem,0.9fr)_minmax(0,1.1fr)]">
                <div className="relative mx-auto h-48 w-full max-w-56">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={classificationBreakdown.filter((row) => row.value > 0)}
                        dataKey="value"
                        cx="50%"
                        cy="50%"
                        innerRadius="58%"
                        outerRadius="78%"
                        paddingAngle={2}
                        stroke="#fff"
                        strokeWidth={2}
                      >
                        {classificationBreakdown.filter((row) => row.value > 0).map((row) => <Cell key={row.name} fill={row.color} />)}
                      </Pie>
                      <Tooltip formatter={(value) => [Number(value).toLocaleString(), "Boxes"]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-bold leading-none tracking-tight tabular-nums text-slate-900">{classificationTotal.toLocaleString()}</span>
                    <span className="mt-1 text-xs text-muted-foreground">boxes</span>
                  </div>
                </div>
                <ul className="w-full space-y-3" aria-label="Boxes by classification legend">
                  {classificationBreakdown.map((row) => (
                    <li key={row.name} className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} aria-hidden="true" />
                        <span className="truncate text-slate-700">{row.name}</span>
                      </span>
                      <span className="shrink-0 text-right font-medium tabular-nums text-slate-900">
                        {row.value.toLocaleString()} <span className="text-xs text-muted-foreground">({formatPercent(row.pct)}%)</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <EmptyDashboardState message="No box classification data yet." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-base">Harvest by Age (Buligs)</CardTitle>
            <CardDescription className="text-xs">{harvestDateRange}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-3">
            {hasHarvestData ? harvestBuligs.map((b) => (
              <div key={b.age}>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="text-muted-foreground">{b.age}</span>
                  <span className="font-medium tabular-nums">{b.v.toLocaleString()} <span className="text-emerald-700 text-xs">({formatPercent(b.pct)}%)</span></span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-600 rounded-full transition-[width]" style={{ width: `${b.pct}%` }} />
                </div>
              </div>
            )) : <EmptyDashboardState message="No harvest age data yet." compact />}
          </CardContent>
        </Card>

      </div>

    </div>
  );
}

function KpiCard({ icon, color, label, value, delta, onClick }: any) {
  const bgColor = color === "emerald" ? "bg-emerald-100" : color === "sky" ? "bg-sky-100" : "bg-amber-100";
  const textColor = color === "emerald" ? "text-emerald-700" : color === "sky" ? "text-sky-700" : "text-amber-700";
  const className = "flex min-w-0 items-center gap-3 p-3 text-left transition-colors hover:bg-slate-50 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 sm:gap-4 sm:p-4";
  const content = (
    <>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${bgColor} ${textColor}`} aria-hidden="true">{icon}</span>
      <span className="min-w-0">
        <span className="block text-xs leading-4 text-muted-foreground">{label}</span>
        <span className={`mt-0.5 block text-2xl font-bold leading-none tracking-tight tabular-nums ${textColor} ${getNegativeNumericTextClass(value)}`}>{value}</span>
        <span className={`mt-1 block text-xs leading-4 text-muted-foreground ${getNegativeNumericTextClass(delta)}`}>{delta}</span>
      </span>
    </>
  );

  return onClick ? (
    <button type="button" className={className} onClick={onClick}>{content}</button>
  ) : (
    <div className={className}>{content}</div>
  );
}

function EmptyDashboardState({ message, compact = false }: { message: string; compact?: boolean }) {
  return (
    <div className={`flex w-full items-center justify-center rounded-md border border-dashed bg-slate-50 px-3 text-center text-sm text-muted-foreground ${compact ? "min-h-24" : "h-full min-h-24"}`}>
      {message}
    </div>
  );
}

function getDailyProduction(records: ProductionRecord[]) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDaysSystemDate(todaySystemDate(), index - 6);
    const total = sumProductionBoxes(records.filter((record) => record.date === date));
    return { date, v: total };
  });
}

function getRecordDateRange(records: Array<{ date: string }>) {
  if (records.length === 0) return "No records in this view";
  const dates = records.map((record) => record.date).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
  if (dates.length === 0) return "All available records";
  return formatDateRange(dates[0], dates[dates.length - 1]);
}

function formatDateRange(startDate: string, endDate: string) {
  const start = formatSystemDate(startDate);
  const end = formatSystemDate(endDate);
  return startDate === endDate ? start : `${start} – ${end}`;
}

function getClassificationBreakdown(records: ProductionRecord[]) {
  const classA = records.reduce((sum, record) => sum + record.classA_big + record.classA_small + record.classA_cp, 0);
  const classB = records.reduce((sum, record) => sum + record.classB_big + record.classB_small + record.classB_cp, 0);
  const special = records.reduce((sum, record) => sum + record.special, 0);
  const total = classA + classB + special;

  return [
    { name: "Class A", value: classA, color: "#10b981", pct: total > 0 ? (classA / total) * 100 : 0 },
    { name: "Class B", value: classB, color: "#f59e0b", pct: total > 0 ? (classB / total) * 100 : 0 },
    { name: "Special", value: special, color: "#3b82f6", pct: total > 0 ? (special / total) * 100 : 0 },
  ];
}

function getHarvestBuligs(records: HarvestRecord[]) {
  const totals = [
    { age: "11 weeks", v: records.reduce((sum, record) => sum + record.w11, 0) },
    { age: "12 weeks", v: records.reduce((sum, record) => sum + record.w12, 0) },
    { age: "13 weeks", v: records.reduce((sum, record) => sum + record.w13, 0) },
    { age: "14 weeks", v: records.reduce((sum, record) => sum + record.w14, 0) },
  ];
  const total = totals.reduce((sum, item) => sum + item.v, 0);

  return totals.map((item) => ({
    ...item,
    pct: total > 0 ? (item.v / total) * 100 : 0,
  }));
}

function formatPercent(value: number) {
  return Number(value.toFixed(1)).toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function getDashboardMetrics(productionData: ProductionRecord[], harvestData: HarvestRecord[], beneficiariesCount: number) {
  const today = todaySystemDate();
  const yesterday = addDaysSystemDate(today, -1);
  const currentMonth = today.slice(0, 7);
  const lastMonth = previousMonthKey(currentMonth);

  const boxesToday = sumProductionBoxes(productionData.filter((record) => record.date === today));
  const boxesYesterday = sumProductionBoxes(productionData.filter((record) => record.date === yesterday));
  const boxesThisMonth = sumProductionBoxes(productionData.filter((record) => record.date.slice(0, 7) === currentMonth));
  const boxesLastMonth = sumProductionBoxes(productionData.filter((record) => record.date.slice(0, 7) === lastMonth));
  const activeToday = new Set([
    ...productionData.filter((record) => record.date === today).map((record) => record.beneficiary).filter(Boolean),
    ...harvestData.filter((record) => record.date === today).map((record) => record.beneficiary).filter(Boolean),
  ]).size;

  return {
    boxesToday,
    boxesTodayDelta: comparisonLabel(boxesToday, boxesYesterday, "vs yesterday"),
    totalBeneficiaries: beneficiariesCount || new Set(harvestData.map((record) => record.beneficiary).filter(Boolean)).size,
    activeToday,
    boxesThisMonth,
    monthDelta: comparisonLabel(boxesThisMonth, boxesLastMonth, "vs last month"),
  };
}

function sumProductionBoxes(records: ProductionRecord[]) {
  return records.reduce((sum, record) => sum + totalProductionBoxes(record), 0);
}

function totalProductionBoxes(record: ProductionRecord) {
  return record.classA_big + record.classA_small + record.classA_cp + record.classB_big + record.classB_small + record.classB_cp + record.special;
}

function comparisonLabel(current: number, previous: number, label: string) {
  if (previous <= 0) return current > 0 ? `New ${label}` : `0 ${label}`;
  const percent = ((current - previous) / previous) * 100;
  const sign = percent > 0 ? "+" : "";
  return `${sign}${percent.toFixed(1)}% ${label}`;
}

function previousMonthKey(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  const previous = new Date(year, month - 2, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
}

function ProductionRecords({ tab, setTab, user, payrollCorrectionRequestId, onPayrollCorrectionClosed }: {
  tab: string;
  setTab: (t: string) => void;
  user: User;
  payrollCorrectionRequestId: number | null;
  onPayrollCorrectionClosed: () => void;
}) {
  const { data } = useAppData();
  const [openHarvest, setOpenHarvest] = useState(false);
  const [openProduction, setOpenProduction] = useState(false);
  const [viewingHarvest, setViewingHarvest] = useState<HarvestRecord | null>(null);
  const [viewingProduction, setViewingProduction] = useState<ProductionRecord | null>(null);
  const [harvestData, setHarvestData] = useState<HarvestRecord[]>(harvestRecords);
  const [productionData, setProductionData] = useState<ProductionRecord[]>(productionRecords);
  const [masterBeneficiaries, setMasterBeneficiaries] = useState<any[]>([]);
  const [masterHarvesters, setMasterHarvesters] = useState<any[] | null>(null);
  const [editingHarvest, setEditingHarvest] = useState<HarvestRecord | null>(null);
  const [editingProduction, setEditingProduction] = useState<ProductionRecord | null>(null);
  const [requestedCorrection, setRequestedCorrection] = useState<{ id: number; record: ProductionRecord; request: any } | null>(null);
  const [deletingHarvest, setDeletingHarvest] = useState<HarvestRecord | null>(null);
  const [deletingProduction, setDeletingProduction] = useState<ProductionRecord | null>(null);
  const [loadingHarvest, setLoadingHarvest] = useState(false);
  const [loadingProduction, setLoadingProduction] = useState(false);
  const [refreshingMasters, setRefreshingMasters] = useState(false);
  const [deletingHarvestBusy, setDeletingHarvestBusy] = useState(false);
  const [deletingProductionBusy, setDeletingProductionBusy] = useState(false);
  const deletingHarvestRequest = React.useRef(false);
  const deletingProductionRequest = React.useRef(false);

  const buttonLabel = tab === "harvest" ? "New Harvest Record" : "New Production Record";
  const beneficiaryRows = masterBeneficiaries.length > 0 ? masterBeneficiaries : (data?.beneficiaries ?? []);
  const harvesterRows = masterHarvesters ?? data?.harvesters ?? [];
  const beneficiaryOptions = getBeneficiaryOptions(beneficiaryRows);
  const harvesterOptions = getHarvesterOptions(harvesterRows);

  React.useEffect(() => {
    setMasterBeneficiaries(data?.beneficiaries ?? []);
    setMasterHarvesters(data?.harvesters ?? []);
  }, [data?.beneficiaries, data?.harvesters]);

  const refreshMasterLists = async (showError = true) => {
    setRefreshingMasters(true);
    try {
      const latest = await fetchAppData("production_clerk");
      setMasterBeneficiaries(latest.beneficiaries ?? []);
      setMasterHarvesters(latest.harvesters ?? []);
    } catch (error) {
      if (showError) {
        toast.error(error instanceof Error ? error.message : "Unable to refresh beneficiary and harvester lists.");
      }
    } finally {
      setRefreshingMasters(false);
    }
  };

  React.useEffect(() => {
    let active = true;
    setLoadingHarvest(true);
    setLoadingProduction(true);

    Promise.allSettled([fetchHarvestRecords(), fetchProductionBoxRecords()])
      .then(([harvestResult, productionResult]) => {
        if (!active) return;

        if (harvestResult.status === "fulfilled") {
          setHarvestData(harvestResult.value.map(mapHarvestRecord));
        } else {
          toast.error(harvestResult.reason instanceof Error ? harvestResult.reason.message : "Unable to load harvest records.");
        }

        if (productionResult.status === "fulfilled") {
          setProductionData(productionResult.value.map(mapProductionRecord));
        } else {
          toast.error(productionResult.reason instanceof Error ? productionResult.reason.message : "Unable to load production box records.");
        }
      })
      .finally(() => {
        if (active) {
          setLoadingHarvest(false);
          setLoadingProduction(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (payrollCorrectionRequestId === null) return;
    let active = true;
    fetchPayrollSourceCorrectionRequest(payrollCorrectionRequestId)
      .then((result) => {
        if (active) {
          setRequestedCorrection({
            id: payrollCorrectionRequestId,
            record: mapProductionRecord(result.source),
            request: result.request,
          });
        }
      })
      .catch((error) => {
        if (active) {
          toast.error(error instanceof Error ? error.message : "Unable to load the flagged production record.");
          onPayrollCorrectionClosed();
        }
      });

    return () => {
      active = false;
    };
  }, [payrollCorrectionRequestId, onPayrollCorrectionClosed]);

  const onNew = () => {
    if (tab === "harvest") setOpenHarvest(true);
    else if (tab === "production") setOpenProduction(true);
    refreshMasterLists(false);
  };

  return (
    <div className="space-y-6 production-clerk-cursor-scope">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="flex items-center gap-2"><Package className="h-6 w-6 text-emerald-700" />Production Records</h1>
        <div className="flex items-center justify-end gap-3">
          <Button className="w-full bg-emerald-600 hover:bg-emerald-700 sm:w-auto" onClick={onNew}>
            <Plus className="h-4 w-4 mr-1" />{buttonLabel}
          </Button>
          <NotificationBellSlot />
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="grid w-full grid-cols-2 items-stretch gap-2 rounded-none bg-transparent p-0">
          <TabsTrigger value="harvest" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
            <CheckCircle2 className="h-4 w-4" />Harvest Records
          </TabsTrigger>
          <TabsTrigger value="production" className="h-10 min-h-10 w-full min-w-0 gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">
            <Boxes className="h-4 w-4" />Production Boxes
          </TabsTrigger>
        </TabsList>

        <TabsContent value="harvest">
          <HarvestRecordsPanel
            records={harvestData}
            loading={loadingHarvest}
            onView={setViewingHarvest}
            onEdit={setEditingHarvest}
            onDelete={setDeletingHarvest}
          />
        </TabsContent>
        <TabsContent value="production">
          <ProductionBoxesPanel
            records={productionData}
            loading={loadingProduction}
            onView={setViewingProduction}
            onEdit={setEditingProduction}
            onDelete={setDeletingProduction}
          />
        </TabsContent>
      </Tabs>

      <HarvestDialog
        open={openHarvest}
        onOpenChange={setOpenHarvest}
        beneficiaryOptions={beneficiaryOptions}
        harvesterOptions={harvesterOptions}
        refreshingOptions={refreshingMasters}
        onRefreshOptions={() => refreshMasterLists(false)}
        onSave={async (record) => {
          const saved = await createHarvestRecord(toHarvestPayload(record, user));
          setHarvestData((current) => [mapHarvestRecord(saved), ...current]);
          toast.success("Harvest record saved");
        }}
      />
      <HarvestDialog
        open={!!editingHarvest}
        record={editingHarvest}
        onOpenChange={(open) => !open && setEditingHarvest(null)}
        beneficiaryOptions={beneficiaryOptions}
        harvesterOptions={harvesterOptions}
        refreshingOptions={refreshingMasters}
        onRefreshOptions={() => refreshMasterLists(false)}
        onSave={async (record) => {
          const saved = await updateHarvestRecord(record.id, toHarvestPayload(record, user));
          setHarvestData((current) => current.map((item) => item.id === record.id ? mapHarvestRecord(saved) : item));
          setEditingHarvest(null);
          toast.success("Harvest record updated");
        }}
      />
      <ProductionBoxesDialog
        open={openProduction}
        onOpenChange={setOpenProduction}
        beneficiaryOptions={beneficiaryOptions}
        existingRecords={productionData}
        onViewExisting={setViewingProduction}
        refreshingOptions={refreshingMasters}
        onRefreshOptions={() => refreshMasterLists(false)}
        onSave={async (record) => {
          const saved = await createProductionBoxRecord(toProductionPayload(record, user, false));
          setProductionData((current) => [mapProductionRecord(saved), ...current]);
          toast.success("Production record saved");
        }}
      />
      <ProductionBoxesDialog
        open={!!editingProduction}
        record={editingProduction}
        beneficiaryOptions={beneficiaryOptions}
        existingRecords={productionData}
        onViewExisting={setViewingProduction}
        refreshingOptions={refreshingMasters}
        onRefreshOptions={() => refreshMasterLists(false)}
        onOpenChange={(open) => !open && setEditingProduction(null)}
        onSave={async (record) => {
          const saved = await updateProductionBoxRecord(record.id, toProductionPayload(record, user, true));
          setProductionData((current) => current.map((item) => item.id === record.id ? mapProductionRecord(saved) : item));
          setEditingProduction(null);
          toast.success("Production record updated");
        }}
      />
      <ProductionBoxesDialog
        open={requestedCorrection !== null}
        record={requestedCorrection?.record}
        correctionMode
        correctionContext={requestedCorrection ? {
          slipNo: String(requestedCorrection.request.slip_no ?? "Payroll slip"),
          financeReason: String(requestedCorrection.request.finance_reason ?? ""),
          beneficiaryName: String(requestedCorrection.request.beneficiary_name ?? requestedCorrection.record.beneficiary),
        } : undefined}
        beneficiaryOptions={beneficiaryOptions}
        existingRecords={productionData}
        onOpenChange={(open) => {
          if (!open) {
            setRequestedCorrection(null);
            onPayrollCorrectionClosed();
          }
        }}
        onSave={async (correctedRecord) => {
          if (!requestedCorrection) return;
          const result = await correctPayrollSourceRecord(requestedCorrection.id, {
            quantities: {
              class_a_big_hands: correctedRecord.classA_big,
              class_a_small_hands: correctedRecord.classA_small,
              class_a_cps: correctedRecord.classA_cp,
              class_b_big_hands: correctedRecord.classB_big,
              class_b_small_hands: correctedRecord.classB_small,
              class_b_cps: correctedRecord.classB_cp,
              special_product: correctedRecord.special,
            },
            reason: correctedRecord.editReason ?? "",
          });
          if (requestedCorrection.request.source_table === "production_box_records") {
            setProductionData((current) => current.map((item) => item.id === correctedRecord.id ? mapProductionRecord(result.source) : item));
          }
          setRequestedCorrection(null);
          onPayrollCorrectionClosed();
          toast.success("Flagged production record corrected. Payroll Personnel has been notified.");
        }}
      />
      <HarvestDetailsDialog record={viewingHarvest} onOpenChange={(open) => !open && setViewingHarvest(null)} />
      <ProductionDetailsDialog record={viewingProduction} onOpenChange={(open) => !open && setViewingProduction(null)} />
      <Dialog open={!!deletingHarvest} onOpenChange={(open) => !open && !deletingHarvestBusy && setDeletingHarvest(null)}>
        <DialogContent className="production-clerk-cursor-scope">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <Trash2 className="h-5 w-5" />Delete Harvest Record?
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete this harvest record? This action cannot be undone.
            </p>
            {deletingHarvest && (
              <div className="rounded-md border bg-slate-50 p-3 text-sm">
                <div className="mb-2">
                  <div className="text-xs text-muted-foreground">Harvest Record ID</div>
                  <div className="font-mono">#{deletingHarvest.id}</div>
                </div>
                <div className="font-medium">Beneficiary: {deletingHarvest.beneficiary || "Unavailable"}</div>
                <div>Harvester: {deletingHarvest.harvester || "Unavailable"}</div>
                <div className="text-muted-foreground">Harvest Date: {deletingHarvest.date || "Unavailable"}</div>
                <div className="text-muted-foreground">Total Buligs: {deletingHarvest.total}</div>
              </div>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
              <Button variant="outline" onClick={() => setDeletingHarvest(null)} disabled={deletingHarvestBusy}>Cancel</Button>
              <Button
                className="bg-red-600 hover:bg-red-700"
                disabled={deletingHarvestBusy}
                onClick={async () => {
                  if (!deletingHarvest || deletingHarvestRequest.current) return;
                  const recordId = deletingHarvest.id;
                  deletingHarvestRequest.current = true;
                  setDeletingHarvestBusy(true);
                  try {
                    await deleteHarvestRecord(recordId, userAuditPayload(user));
                    setDeletingHarvest(null);
                    toast.success("Harvest record deleted successfully.");
                    try {
                      const latest = await fetchHarvestRecords();
                      setHarvestData(latest.map(mapHarvestRecord));
                    } catch {
                      setHarvestData((current) => current.filter((item) => item.id !== recordId));
                      toast.error("The record was deleted, but the Harvest Records list could not be refreshed.");
                    }
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Unable to delete harvest record.");
                  } finally {
                    deletingHarvestRequest.current = false;
                    setDeletingHarvestBusy(false);
                  }
                }}
              >
                {deletingHarvestBusy ? (
                  <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Deleting...</>
                ) : (
                  "Delete Record"
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!deletingProduction} onOpenChange={(open) => !open && !deletingProductionBusy && setDeletingProduction(null)}>
      <DialogContent className="production-clerk-cursor-scope">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-700">
              <Trash2 className="h-5 w-5" />Delete Production Record?
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete this production record? This action cannot be undone.
            </p>
            {deletingProduction && (
              <div className="rounded-md border bg-slate-50 p-3 text-sm">
                <div className="mb-2">
                  <div className="text-xs text-muted-foreground">Production Record No.</div>
                  <div className="break-all font-mono">{formatProductionBoxRecordReference(deletingProduction.recordNo, deletingProduction.id)}</div>
                </div>
                <div className="font-medium">{deletingProduction.beneficiary}</div>
                <div className="text-muted-foreground">Production Date: {deletingProduction.date}</div>
              </div>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
              <Button variant="outline" onClick={() => setDeletingProduction(null)} disabled={deletingProductionBusy}>Cancel</Button>
              <Button
                className="bg-red-600 hover:bg-red-700"
                disabled={deletingProductionBusy}
                onClick={async () => {
                  if (!deletingProduction || deletingProductionRequest.current) return;
                  const recordId = deletingProduction.id;
                  deletingProductionRequest.current = true;
                  setDeletingProductionBusy(true);
                  try {
                    await deleteProductionBoxRecord(recordId, userAuditPayload(user));
                    setDeletingProduction(null);
                    toast.success("Production record deleted successfully.");
                    try {
                      const latest = await fetchProductionBoxRecords();
                      setProductionData(latest.map(mapProductionRecord));
                    } catch {
                      setProductionData((current) => current.filter((item) => item.id !== recordId));
                      toast.error("The record was deleted, but the Production Boxes list could not be refreshed.");
                    }
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Unable to delete production record.");
                  } finally {
                    deletingProductionRequest.current = false;
                    setDeletingProductionBusy(false);
                  }
                }}
              >
                {deletingProductionBusy ? (
                  <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Deleting...</>
                ) : (
                  "Delete Record"
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HarvestRecordsPanel({ records, loading, onView, onEdit, onDelete }: {
  records: HarvestRecord[];
  loading: boolean;
  onView: (record: HarvestRecord) => void;
  onEdit: (record: HarvestRecord) => void;
  onDelete: (record: HarvestRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const filteredRecords = records.filter((record) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return record.beneficiary.toLowerCase().includes(q)
      || record.harvester.toLowerCase().includes(q)
      || record.date.toLowerCase().includes(q);
  });

  return (
    <Card className="mt-3">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base flex items-center gap-2 text-emerald-700">
          <FileText className="h-4 w-4" />Harvest Records
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TableToolbar search={search} onSearch={setSearch} />
        <Table className="table-fixed min-w-[1120px]">
          <colgroup>
            <col className="w-[20%]" />
            <col className="w-[16%]" />
            <col className="w-[16%]" />
            <col className="w-[7%]" />
            <col className="w-[7%]" />
            <col className="w-[7%]" />
            <col className="w-[7%]" />
            <col className="w-[10%]" />
            <col className="w-[10%]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead>Harvest Date / Recorded At</TableHead>
              <TableHead>Beneficiary</TableHead>
              <TableHead>Harvester</TableHead>
              <TableHead className="text-right">11 weeks</TableHead>
              <TableHead className="text-right">12 weeks</TableHead>
              <TableHead className="text-right">13 weeks</TableHead>
              <TableHead className="text-right">14 weeks</TableHead>
              <TableHead className="text-right">Total Buligs</TableHead>
              <TableHead className="text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground py-6">Loading harvest records...</TableCell>
              </TableRow>
            )}
            {!loading && filteredRecords.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="text-center text-muted-foreground py-6">No harvest records found.</TableCell>
              </TableRow>
            )}
            {!loading && filteredRecords.map((r) => (
              <TableRow key={r.id} className="h-12">
                <TableCell>
                  <div>{r.date || "Unavailable"}</div>
                  <div className="text-xs text-muted-foreground">Recorded: {formatHarvestRecordedAt(r.createdAt)}</div>
                </TableCell>
                <TableCell className="whitespace-normal break-words font-medium">{r.beneficiary}</TableCell>
                <TableCell className="whitespace-normal break-words">{r.harvester}</TableCell>
                <TableCell className="text-right tabular-nums">{r.w11}</TableCell>
                <TableCell className="text-right tabular-nums">{r.w12}</TableCell>
                <TableCell className="text-right tabular-nums">{r.w13}</TableCell>
                <TableCell className="text-right tabular-nums">{r.w14}</TableCell>
                <TableCell className="text-right tabular-nums"><strong>{r.total}</strong></TableCell>
                <TableCell className="text-center">
                  <ActionCell onView={() => onView(r)} onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pager count={filteredRecords.length} total={records.length} />
      </CardContent>
    </Card>
  );
}

function ProductionBoxesPanel({ records, loading, onView, onEdit, onDelete }: {
  records: ProductionRecord[];
  loading: boolean;
  onView: (record: ProductionRecord) => void;
  onEdit: (record: ProductionRecord) => void;
  onDelete: (record: ProductionRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const filteredRecords = records.filter((record) => matchesProductionBoxRecordSearch(record, search));

  return (
    <Card className="mt-3">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-base flex items-center gap-2 text-emerald-700">
          <Boxes className="h-4 w-4" />Production Boxes
        </CardTitle>
      </CardHeader>
      <CardContent>
        <TableToolbar search={search} onSearch={setSearch} />
        <Table className="table-fixed min-w-[1120px]">
          <colgroup>
            <col className="w-[21%]" />
            <col className="w-[12%]" />
            <col className="w-[24%]" />
            <col className="w-[8%]" />
            <col className="w-[8%]" />
            <col className="w-[8%]" />
            <col className="w-[10%]" />
            <col className="w-[9%]" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="whitespace-normal">Production Record No.</TableHead>
              <TableHead>Date</TableHead>
              <TableHead>Beneficiary Name</TableHead>
              <TableHead className="text-right">Class A</TableHead>
              <TableHead className="text-right">Class B</TableHead>
              <TableHead className="text-right">Special</TableHead>
              <TableHead className="text-right">Total Boxes</TableHead>
              <TableHead className="text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground py-6">Loading production records...</TableCell>
              </TableRow>
            )}
            {!loading && filteredRecords.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-muted-foreground py-6">No production records found.</TableCell>
              </TableRow>
            )}
            {!loading && filteredRecords.map((r) => {
              const classATotal = r.classA_big + r.classA_small + r.classA_cp;
              const classBTotal = r.classB_big + r.classB_small + r.classB_cp;
              const totalBoxes = totalProductionBoxes(r);

              return (
                <TableRow key={r.id} className="h-12">
                  <TableCell className="whitespace-normal break-all font-mono text-xs">
                    {formatProductionBoxRecordReference(r.recordNo, r.id)}
                  </TableCell>
                  <TableCell>{r.date}</TableCell>
                  <TableCell className="whitespace-normal break-words font-medium">{r.beneficiary}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-emerald-700">{classATotal}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-amber-700">{classBTotal}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-violet-700">{r.special}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-slate-900">{totalBoxes}</TableCell>
                  <TableCell className="text-center">
                    <ProductionActionCell onView={() => onView(r)} onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <Pager count={filteredRecords.length} total={records.length} />
      </CardContent>
    </Card>
  );
}

function TableToolbar({ search, onSearch }: { search?: string; onSearch?: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-2 mb-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-2 text-sm">
        Show
        <Select defaultValue="10"><SelectTrigger className="w-20 h-8"><SelectValue /></SelectTrigger>
          <SelectContent>{["10", "25", "50"].map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent>
        </Select>
        entries
      </div>
      <div className="relative w-full sm:w-auto">
        <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
        <Input
          placeholder="Search records..."
          className="pl-8 w-full h-9 sm:w-64"
          {...(onSearch ? { value: search ?? "", onChange: (event: React.ChangeEvent<HTMLInputElement>) => onSearch(event.target.value) } : {})}
        />
      </div>
    </div>
  );
}

function Pager({ count = 5, total = 5 }: { count?: number; total?: number }) {
  return (
    <div className="flex flex-col gap-2 mt-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-muted-foreground text-sm">Showing {count ? 1 : 0} to {count} of {total} entries</span>
      <div className="flex gap-1">
        <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="sm" className="h-8 w-8 p-0 bg-emerald-600 hover:bg-emerald-700">1</Button>
        <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

function SearchableSelect({ value, options, placeholder, searchPlaceholder, emptyMessage, loading, onChange, onOpen }: {
  value: string;
  options: string[];
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
  loading?: boolean;
  onChange: (value: string) => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const uniqueOptions = Array.from(new Set(options.map((option) => option.trim()).filter(Boolean)));
  const filteredOptions = uniqueOptions.filter((option) => option.toLowerCase().includes(query.toLowerCase().trim()));

  React.useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  const openList = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      setQuery("");
      onOpen?.();
    }
  };

  return (
    <div className="relative" ref={containerRef}>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          onClick={openList}
          className="h-9 w-full justify-between bg-white px-3 font-normal"
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+0.25rem)] z-[120] rounded-md border bg-white p-2 shadow-lg">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={searchPlaceholder}
            className="h-9"
            autoFocus
          />
          <div className="mt-2 max-h-56 overflow-y-auto">
            {loading && filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">Refreshing list...</div>
            ) : filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">{emptyMessage}</div>
            ) : (
              filteredOptions.map((option) => (
                <button
                  type="button"
                  key={option}
                  className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-emerald-50"
                  onClick={() => {
                    onChange(option);
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <Check className={cn("h-4 w-4", option === value ? "opacity-100" : "opacity-0")} />
                  <span>{option}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface BeneficiaryOption {
  id: number;
  name: string;
  code: string;
}

function BeneficiarySelect({ value, options, placeholder, searchPlaceholder, emptyMessage, loading, onChange, onOpen }: {
  value: number | null;
  options: BeneficiaryOption[];
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
  loading?: boolean;
  onChange: (option: BeneficiaryOption) => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const selected = options.find((option) => option.id === value);
  const filteredOptions = options.filter((option) => `${option.name} ${option.code}`.toLowerCase().includes(query.toLowerCase().trim()));

  React.useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <Button
        type="button"
        variant="outline"
        role="combobox"
        aria-expanded={open}
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) {
            setQuery("");
            onOpen?.();
          }
        }}
        className="h-9 w-full justify-between bg-white px-3 font-normal"
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected?.name || placeholder}</span>
        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
      </Button>
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+0.25rem)] z-[120] rounded-md border bg-white p-2 shadow-lg">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} className="h-9" autoFocus />
          <div className="mt-2 max-h-56 overflow-y-auto">
            {loading && filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">Refreshing list...</div>
            ) : filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">{emptyMessage}</div>
            ) : filteredOptions.map((option) => (
              <button
                type="button"
                key={option.id}
                className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-emerald-50"
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                  setQuery("");
                }}
              >
                <Check className={cn("h-4 w-4 shrink-0", option.id === value ? "opacity-100" : "opacity-0")} />
                <span className="min-w-0 flex-1 truncate">{option.name}</span>
                {option.code && <span className="shrink-0 text-xs text-muted-foreground">{option.code}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface HarvesterOption {
  id: number | null;
  name: string;
  code: string;
  label?: string;
}

function HarvesterSelect({ value, options, placeholder, searchPlaceholder, emptyMessage, loading, onChange, onOpen }: {
  value: number | null;
  options: HarvesterOption[];
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
  loading?: boolean;
  onChange: (option: HarvesterOption) => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const selected = options.find((option) => option.id === value);
  const filteredOptions = options.filter((option) => `${option.name} ${option.code} ${option.label ?? ""}`.toLowerCase().includes(query.toLowerCase().trim()));

  React.useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <Button
        type="button"
        variant="outline"
        role="combobox"
        aria-expanded={open}
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) {
            setQuery("");
            onOpen?.();
          }
        }}
        className="h-9 w-full justify-between bg-white px-3 font-normal"
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>{selected?.label ?? selected?.name ?? placeholder}</span>
        <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
      </Button>
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+0.25rem)] z-[120] rounded-md border bg-white p-2 shadow-lg">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlaceholder} className="h-9" autoFocus />
          <div className="mt-2 max-h-56 overflow-y-auto">
            {loading && filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">Refreshing list...</div>
            ) : filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-sm text-muted-foreground">{emptyMessage}</div>
            ) : filteredOptions.map((option, index) => (
              <button
                type="button"
                key={option.id === null ? `historical-${index}` : option.id}
                className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-emerald-50"
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                  setQuery("");
                }}
              >
                <Check className={cn("h-4 w-4 shrink-0", option.id === value ? "opacity-100" : "opacity-0")} />
                <span className="min-w-0 flex-1 truncate">{option.label ?? option.name}</span>
                {option.code && <span className="shrink-0 text-xs text-muted-foreground">{option.code}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function getBeneficiaryOptions(sourceRows: any[]): BeneficiaryOption[] {
  return sourceRows
    .filter(isActiveMasterRow)
    .map((row) => ({
      id: Number(row.id),
      name: formatBeneficiaryDisplayName(row.name ?? row.full_name ?? row.beneficiary_name ?? row.beneficiary ?? ""),
      code: String(row.code ?? row.beneficiary_code ?? "").trim(),
    }))
    .filter((option) => Number.isInteger(option.id) && option.id > 0 && option.name.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code) || a.id - b.id);
}

function withExistingBeneficiary(options: BeneficiaryOption[], record?: HarvestRecord | ProductionRecord | null): BeneficiaryOption[] {
  if (!record?.beneficiaryId || options.some((option) => option.id === record.beneficiaryId)) {
    return options;
  }

  return [...options, {
    id: record.beneficiaryId,
    name: formatBeneficiaryDisplayName(record.beneficiary),
    code: "",
  }];
}

function getHarvesterOptions(sourceRows: any[]): HarvesterOption[] {
  return sourceRows
    .filter(isActiveMasterRow)
    .map((row) => ({
      id: Number(row.id),
      name: formatStructuredPersonName({
        name: row.name,
        full_name: row.full_name,
        first_name: row.first_name,
        middle_name: row.middle_name,
        last_name: row.last_name,
      }),
      code: String(row.code ?? "").trim(),
    }))
    .filter((option) => option.id !== null && Number.isInteger(option.id) && option.id > 0 && option.code.length > 0 && option.name.trim().length > 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code) || (a.id ?? 0) - (b.id ?? 0));
}

function withExistingHarvester(options: HarvesterOption[], record?: HarvestRecord | null): HarvesterOption[] {
  if (!record) {
    return options;
  }

  if (record.harvesterId === null) {
    return [{
      id: null,
      name: record.harvester,
      code: "",
      label: record.harvester
        ? `${record.harvester} (saved historical name — not linked)`
        : "No linked Harvester (historical record)",
    }, ...options];
  }

  const matchingOption = options.find((option) => option.id === record.harvesterId);
  const existingOption: HarvesterOption = {
    id: record.harvesterId,
    name: record.harvester,
    code: matchingOption?.code ?? "",
    label: matchingOption ? record.harvester : `${record.harvester} (existing selection — not active)`,
  };

  return [existingOption, ...options.filter((option) => option.id !== record.harvesterId)];
}

function isActiveMasterRow(row: any) {
  return row?.active === undefined || row.active === true || row.active === 1 || row.active === "1";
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

function mapHarvestRecord(record: any): HarvestRecord {
  const date = record.harvest_date || record.date || "";
  return {
    id: Number(record.id),
    date,
    createdAt: record.created_at == null ? null : String(record.created_at),
    beneficiaryId: record.beneficiary_id == null ? null : Number(record.beneficiary_id),
    beneficiary: record.beneficiary_name || record.beneficiary || "",
    harvesterId: record.harvester_id == null ? null : Number(record.harvester_id),
    harvester: record.harvester_name || record.harvester || "",
    w11: Number(record.buligs_11_weeks ?? record.w11 ?? 0),
    w12: Number(record.buligs_12_weeks ?? record.w12 ?? 0),
    w13: Number(record.buligs_13_weeks ?? record.w13 ?? 0),
    w14: Number(record.buligs_14_weeks ?? record.w14 ?? 0),
    total: Number(record.total_buligs ?? record.total ?? 0),
  };
}

function mapProductionRecord(record: any): ProductionRecord {
  const date = record.production_date || record.packing_date || record.harvest_date || record.date || todayLocalDate();
  return {
    id: Number(record.id),
    recordNo: record.record_no == null ? null : String(record.record_no),
    date,
    createdAt: record.created_at == null ? null : String(record.created_at),
    beneficiaryId: record.beneficiary_id == null ? null : Number(record.beneficiary_id),
    beneficiary: record.beneficiary_name || record.beneficiary || "",
    classA_big: Number(record.class_a_big_hands ?? record.classA_big ?? 0),
    classA_small: Number(record.class_a_small_hands ?? record.classA_small ?? 0),
    classA_cp: Number(record.class_a_cps ?? record.classA_cp ?? 0),
    classB_big: Number(record.class_b_big_hands ?? record.classB_big ?? 0),
    classB_small: Number(record.class_b_small_hands ?? record.classB_small ?? 0),
    classB_cp: Number(record.class_b_cps ?? record.classB_cp ?? 0),
    special: getProductionBoxSpecialProductQuantity(record),
  };
}

function userAuditPayload(user: User) {
  const id = Number(user.id);
  return {
    ...(Number.isFinite(id) ? { user_id: id } : {}),
    user_name: user.name,
  };
}

function toHarvestPayload(record: HarvestRecord, user: User): HarvestRecordInput {
  return {
    beneficiary_id: Number(record.beneficiaryId),
    beneficiary_name: record.beneficiary.trim(),
    harvester_id: record.harvesterId,
    buligs_11_weeks: record.w11,
    buligs_12_weeks: record.w12,
    buligs_13_weeks: record.w13,
    buligs_14_weeks: record.w14,
    ...userAuditPayload(user),
  };
}

function toProductionPayload(record: ProductionRecord, user: User, includeProductionDate: boolean): ProductionBoxRecordInput {
  return {
    ...(includeProductionDate ? { production_date: parseDateInput(record.date) } : {}),
    beneficiary_id: Number(record.beneficiaryId),
    beneficiary_name: record.beneficiary.trim(),
    class_a_big_hands: record.classA_big,
    class_a_small_hands: record.classA_small,
    class_a_cps: record.classA_cp,
    class_b_big_hands: record.classB_big,
    class_b_small_hands: record.classB_small,
    class_b_cps: record.classB_cp,
    special_product: record.special,
    edit_reason: record.editReason?.trim(),
    ...userAuditPayload(user),
  };
}

function ActionCell({ onView, onEdit, onDelete }: { onView: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center justify-center gap-1 whitespace-nowrap">
      <button
        type="button"
        onClick={onView}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-100 text-sky-700 hover:bg-sky-200"
        title="View"
        aria-label="View harvest record"
      >
        <Eye className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-amber-100 text-amber-700 hover:bg-amber-200"
        title="Edit"
        aria-label="Edit record"
      >
        <Edit className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-red-100 text-red-700 hover:bg-red-200"
        title="Delete Harvest Record"
        aria-label="Delete harvest record"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function ProductionActionCell({ onView, onEdit, onDelete }: { onView: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center justify-center gap-1 whitespace-nowrap">
      <button
        type="button"
        onClick={onView}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-100 text-sky-700 hover:bg-sky-200"
        title="View"
        aria-label="View production record"
      >
        <Eye className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-amber-100 text-amber-700 hover:bg-amber-200"
        title="Edit"
        aria-label="Edit production record"
      >
        <Edit className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-red-100 text-red-700 hover:bg-red-200"
        title="Delete Production Record"
        aria-label="Delete Production Record"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function nextId<T extends { id: number }>(records: T[]) {
  return records.length ? Math.max(...records.map((record) => record.id)) + 1 : 1;
}

function formatDateLabel(value: string) {
  return formatSystemDate(value);
}

function parseHarvestRecordedAt(value: string | null) {
  if (!value) return null;

  const timestamp = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? value
    : `${value.replace(" ", "T")}+08:00`;
  const date = new Date(timestamp.replace(/(\.\d{3})\d+/, "$1"));

  return Number.isNaN(date.getTime()) ? null : date;
}

function formatHarvestRecordedAt(value: string | null) {
  const date = parseHarvestRecordedAt(value);
  if (!date) return "Unavailable";

  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(date);
}

function getHarvestRecordedDate(value: string | null) {
  const date = parseHarvestRecordedAt(value);
  if (!date) return null;

  const dateParts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Manila",
  }).formatToParts(date);
  const year = dateParts.find((part) => part.type === "year")?.value;
  const month = dateParts.find((part) => part.type === "month")?.value;
  const day = dateParts.find((part) => part.type === "day")?.value;

  return year && month && day ? `${year}-${month}-${day}` : null;
}

function getHarvestDateOnly(value: string) {
  return value.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
}

function parseDateInput(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return todayLocalDate();
  return formatLocalDate(date);
}

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function todayLocalDate() {
  return todaySystemDate();
}

function HarvestDetailsDialog({ record, onOpenChange }: {
  record: HarvestRecord | null;
  onOpenChange: (open: boolean) => void;
}) {
  const recordedDate = getHarvestRecordedDate(record?.createdAt ?? null);
  const harvestDate = getHarvestDateOnly(record?.date ?? "");
  const hasDateDiscrepancy = Boolean(recordedDate && harvestDate && recordedDate !== harvestDate);
  const hasRecordedAtWithoutHarvestDate = Boolean(recordedDate && !harvestDate);

  return (
    <Dialog open={!!record} onOpenChange={onOpenChange}>
      <DialogContent className="production-clerk-cursor-scope w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="border-b border-slate-200 pb-4 pr-8 text-left">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <ClipboardList className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <DialogTitle className="text-lg font-semibold text-slate-900">Harvest Record Details</DialogTitle>
              <p className="text-sm text-slate-500">Harvest and maturity summary</p>
            </div>
          </div>
        </DialogHeader>
        {record && (
          <div className="space-y-4">
            <section className="space-y-3 rounded-md border border-emerald-100 bg-emerald-50/70 p-4" aria-labelledby="harvest-information-heading">
              <DetailSectionHeading id="harvest-information-heading">Record Information</DetailSectionHeading>
              <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Beneficiary</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">{record.beneficiary}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Harvester</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">{record.harvester}</p>
                </div>
                {recordedDate && !hasDateDiscrepancy && !hasRecordedAtWithoutHarvestDate ? (
                  <div className="min-w-0 sm:col-span-2">
                    <p className="text-xs font-medium text-slate-500">Harvest Date &amp; Time</p>
                    <p className="mt-1 break-words text-sm font-semibold text-slate-900">{formatHarvestRecordedAt(record.createdAt)}</p>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500">Harvest Date</p>
                      <p className="mt-1 break-words text-sm font-semibold text-slate-900">{record.date || "Unavailable"}</p>
                    </div>
                    {recordedDate && (
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-500">Recorded At</p>
                        <p className="mt-1 break-words text-sm font-semibold text-slate-900">{formatHarvestRecordedAt(record.createdAt)}</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>

            <section className="space-y-3 rounded-md border border-slate-200 bg-white p-4" aria-labelledby="buligs-by-age-heading">
              <DetailSectionHeading id="buligs-by-age-heading">Buligs by Maturity Age</DetailSectionHeading>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: "11 weeks", value: record.w11 },
                  { label: "12 weeks", value: record.w12 },
                  { label: "13 weeks", value: record.w13 },
                  { label: "14 weeks", value: record.w14 },
                ].map((item) => (
                  <div key={item.label} className="min-h-16 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
                    <p className="text-xs font-medium text-slate-500">{item.label}</p>
                    <p className="mt-1 text-xl font-semibold leading-none tabular-nums text-slate-900">{item.value}</p>
                  </div>
                ))}
              </div>
            </section>

            <div className="flex items-center justify-between gap-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3.5">
              <p className="text-sm font-semibold text-emerald-900">Total Buligs</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700">{record.total}</p>
            </div>
          </div>
        )}
        <div className="flex justify-end border-t border-slate-200 pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProductionDetailsDialog({ record, onOpenChange }: {
  record: ProductionRecord | null;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={!!record} onOpenChange={onOpenChange}>
      <DialogContent className="production-clerk-cursor-scope w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="border-b border-slate-200 pb-4 pr-8 text-left">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Boxes className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <DialogTitle className="text-lg font-semibold text-slate-900">Production Record Details</DialogTitle>
              <p className="text-sm text-slate-500">Production quantity summary</p>
            </div>
          </div>
        </DialogHeader>
        {record && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 rounded-md border border-emerald-100 bg-emerald-50/70 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-emerald-800">Beneficiary</p>
                <p className="mt-1 break-words text-lg font-semibold text-slate-900">{record.beneficiary}</p>
                <div className="mt-3 min-w-0">
                  <p className="text-xs font-medium text-slate-500">Production Record Reference</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">
                    {formatProductionBoxRecordReference(record.recordNo, record.id)}
                  </p>
                </div>
              </div>
              <div className="min-w-0 space-y-3 border-t border-emerald-200 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                <div>
                  <p className="text-xs font-medium text-slate-500">Production Date</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">{record.date}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Date &amp; Time Recorded</p>
                  <p className="mt-1 break-words text-sm font-semibold text-slate-900">{formatProductionRecordCreatedAt(record.createdAt)}</p>
                </div>
              </div>
            </div>

            <DetailGroup title="Class A Boxes" tone="emerald">
              <DetailValueCard label="Big Hands" value={record.classA_big} className="border-emerald-100 bg-white/80" />
              <DetailValueCard label="Small Hands" value={record.classA_small} className="border-emerald-100 bg-white/80" />
              <DetailValueCard label="CPs" value={record.classA_cp} className="border-emerald-100 bg-white/80" />
            </DetailGroup>

            <DetailGroup title="Class B Boxes" tone="amber">
              <DetailValueCard label="Big Hands" value={record.classB_big} className="border-amber-100 bg-white/80" />
              <DetailValueCard label="Small Hands" value={record.classB_small} className="border-amber-100 bg-white/80" />
              <DetailValueCard label="CPs" value={record.classB_cp} className="border-amber-100 bg-white/80" />
            </DetailGroup>

            <DetailGroup title="Special Product" tone="violet">
              <DetailValueCard label="Total Boxes / Quantity" value={record.special} className="border-violet-100 bg-white/80" />
            </DetailGroup>

            <div className="flex items-center justify-between gap-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3.5">
              <div>
                <p className="text-sm font-semibold text-emerald-900">Total Production</p>
                <p className="text-xs text-emerald-800/80">Class A, Class B, and Special Product</p>
              </div>
              <p className="text-2xl font-bold tabular-nums text-emerald-700">{totalProductionBoxes(record)}</p>
            </div>
          </div>
        )}
        <div className="flex justify-end border-t border-slate-200 pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DetailSectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return <h3 id={id} className="text-sm font-semibold text-slate-900">{children}</h3>;
}

function DetailValueCard({ label, value, className }: { label: string; value: string | number; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-md border border-slate-200 bg-slate-50 p-3.5", className)}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

function DetailGroup({ title, tone, children }: { title: string; tone: "emerald" | "amber" | "violet"; children: React.ReactNode }) {
  const toneStyles = {
    emerald: "border-emerald-200 bg-emerald-50/70 text-emerald-800",
    amber: "border-amber-200 bg-amber-50/80 text-amber-800",
    violet: "border-violet-200 bg-violet-50/70 text-violet-800",
  };

  return (
    <section className={cn("space-y-3 rounded-md border p-4", toneStyles[tone])}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>
    </section>
  );
}

function HarvestDialog({ open, onOpenChange, record, beneficiaryOptions, harvesterOptions, refreshingOptions, onRefreshOptions, onSave }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record?: HarvestRecord | null;
  beneficiaryOptions: BeneficiaryOption[];
  harvesterOptions: HarvesterOption[];
  refreshingOptions?: boolean;
  onRefreshOptions?: () => void;
  onSave: (record: HarvestRecord) => void | Promise<void>;
}) {
  const [form, setForm] = useState<HarvestRecord>({
    id: record?.id ?? 0,
    date: record?.date ?? "",
    createdAt: record?.createdAt ?? null,
    beneficiaryId: record?.beneficiaryId ?? null,
    beneficiary: record?.beneficiary ?? "",
    harvesterId: record?.harvesterId ?? null,
    harvester: record?.harvester ?? "",
    w11: record?.w11 ?? 0,
    w12: record?.w12 ?? 0,
    w13: record?.w13 ?? 0,
    w14: record?.w14 ?? 0,
    total: record?.total ?? 0,
  });
  const [isSaving, setIsSaving] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    setIsSaving(false);
    setForm({
      id: record?.id ?? 0,
      date: record?.date ?? "",
      createdAt: record?.createdAt ?? null,
      beneficiaryId: record?.beneficiaryId ?? null,
      beneficiary: record?.beneficiary ?? "",
      harvesterId: record?.harvesterId ?? null,
      harvester: record?.harvester ?? "",
      w11: record?.w11 ?? 0,
      w12: record?.w12 ?? 0,
      w13: record?.w13 ?? 0,
      w14: record?.w14 ?? 0,
      total: record?.total ?? 0,
    });
  }, [open, record]);

  const updateCount = (key: "w11" | "w12" | "w13" | "w14", value: string) => {
    const next = { ...form, [key]: Math.max(0, Number(value) || 0) };
    next.total = next.w11 + next.w12 + next.w13 + next.w14;
    setForm(next);
  };

  const submit = async () => {
    if (isSaving) return;
    if (form.beneficiaryId === null || (form.harvesterId === null && !record)) {
      toast.error("Select a registered beneficiary and harvester.");
      return;
    }
    try {
      setIsSaving(true);
      await onSave({ ...form });
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save harvest record.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !isSaving && onOpenChange(nextOpen)}>
      <DialogContent className="production-clerk-cursor-scope w-[calc(100vw-1rem)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Plus className="h-5 w-5" />{record ? "Edit Harvest Record" : "New Harvest Record"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Beneficiary Name <span className="text-red-500">*</span></Label>
              <BeneficiarySelect
                value={form.beneficiaryId}
                options={withExistingBeneficiary(beneficiaryOptions, record)}
                placeholder="Select beneficiary"
                searchPlaceholder="Search beneficiaries..."
                emptyMessage="No beneficiary found."
                loading={refreshingOptions}
                onOpen={onRefreshOptions}
                onChange={(beneficiary) => setForm({ ...form, beneficiaryId: beneficiary.id, beneficiary: beneficiary.name })}
              />
            </div>
            <div className="space-y-1">
              <Label>Harvester Name <span className="text-red-500">*</span></Label>
              <HarvesterSelect
                value={form.harvesterId}
                options={withExistingHarvester(harvesterOptions, record)}
                placeholder="Select harvester"
                searchPlaceholder="Search harvesters..."
                emptyMessage="No harvester found."
                loading={refreshingOptions}
                onOpen={onRefreshOptions}
                onChange={(harvester) => setForm({ ...form, harvesterId: harvester.id, harvester: harvester.name })}
              />
            </div>
          </div>

          <div className="border rounded-md p-4 space-y-3 bg-slate-50">
            <Label className="text-base">Number of Buligs by Age</Label>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label className="text-sm text-muted-foreground">11 weeks</Label>
                <Input type="number" value={form.w11 || ""} onChange={(e) => updateCount("w11", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm text-muted-foreground">12 weeks</Label>
                <Input type="number" value={form.w12 || ""} onChange={(e) => updateCount("w12", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm text-muted-foreground">13 weeks</Label>
                <Input type="number" value={form.w13 || ""} onChange={(e) => updateCount("w13", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm text-muted-foreground">14 weeks</Label>
                <Input type="number" value={form.w14 || ""} onChange={(e) => updateCount("w14", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={submit} disabled={isSaving}>
              {isSaving ? (
                <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Saving</>
              ) : (
                <><Save className="h-4 w-4 mr-1" />Save Record</>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProductionBoxesDialog({ open, onOpenChange, record, beneficiaryOptions, existingRecords, onViewExisting, refreshingOptions, onRefreshOptions, onSave, correctionMode = false, correctionContext }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record?: ProductionRecord | null;
  beneficiaryOptions: BeneficiaryOption[];
  existingRecords?: ProductionRecord[];
  onViewExisting?: (record: ProductionRecord) => void;
  refreshingOptions?: boolean;
  onRefreshOptions?: () => void;
  onSave: (record: ProductionRecord) => void | Promise<void>;
  correctionMode?: boolean;
  correctionContext?: { slipNo: string; financeReason: string; beneficiaryName: string };
}) {
  const blank = (): ProductionRecord => ({
    id: record?.id ?? 0,
    recordNo: record?.recordNo ?? null,
    date: record?.date ?? "",
    createdAt: record?.createdAt ?? null,
    beneficiaryId: record?.beneficiaryId ?? null,
    beneficiary: record?.beneficiary ?? "",
    classA_big: record?.classA_big ?? 0,
    classA_small: record?.classA_small ?? 0,
    classA_cp: record?.classA_cp ?? 0,
    classB_big: record?.classB_big ?? 0,
    classB_small: record?.classB_small ?? 0,
    classB_cp: record?.classB_cp ?? 0,
    special: record?.special ?? 0,
    editReason: "",
  });
  const [form, setForm] = useState<ProductionRecord>(blank);
  const [isSaving, setIsSaving] = useState(false);
  const [possibleDuplicates, setPossibleDuplicates] = useState<ProductionRecord[]>([]);

  React.useEffect(() => {
    if (open) {
      setIsSaving(false);
      setForm(blank());
      setPossibleDuplicates([]);
    }
  }, [open, record]);

  const setNumber = (key: keyof ProductionRecord, value: string) => {
    setForm({ ...form, [key]: Math.max(0, Number(value) || 0) });
  };
  const quantityInputValue = (quantity: number): number | "" => correctionMode ? quantity : quantity || "";

  const submit = async () => {
    if (isSaving) return;
    if (!correctionMode && form.beneficiaryId === null) {
      toast.error("Select a registered beneficiary.");
      return;
    }
    if (record && !form.editReason?.trim()) {
      toast.error(correctionMode ? "Correction reason is required." : "Reason for editing is required.");
      return;
    }

    if (!record) {
      const matches = findPossibleProductionDuplicates(existingRecords ?? [], form.beneficiaryId, todaySystemDate());
      if (matches.length > 0) {
        setPossibleDuplicates(matches);
        return;
      }
    }

    try {
      setIsSaving(true);
      await onSave({ ...form });
      onOpenChange(false);
    } catch (error) {
      if (error instanceof DuplicateProductionRecordError) {
        setPossibleDuplicates(error.possibleDuplicates.map(mapProductionRecord));
        return;
      }

      toast.error(error instanceof Error ? error.message : "Unable to save production record.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !isSaving && onOpenChange(nextOpen)}>
      <DialogContent className="production-clerk-cursor-scope w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-700">
            <Plus className="h-5 w-5" />{correctionMode ? "Correct Flagged Production Record" : record ? "Edit Production Boxes Record" : "New Production Boxes Record"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {correctionMode && correctionContext && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <p><span className="font-medium">Payroll:</span> {correctionContext.slipNo} · {correctionContext.beneficiaryName}</p>
              <p><span className="font-medium">Finance correction remarks:</span> {correctionContext.financeReason}</p>
              <p className="text-xs text-amber-900">Beneficiary and production date are locked. Only the flagged record quantities can be corrected here.</p>
            </div>
          )}

          {correctionMode ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label>Harvest Beneficiary</Label>
                <div className="flex min-h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">{form.beneficiary || correctionContext?.beneficiaryName || "Unavailable"}</div>
              </div>
              <div className="space-y-1">
                <Label>Production Date</Label>
                <div className="flex min-h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700">{form.date || "Unavailable"}</div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label>Harvest Beneficiary <span className="text-red-500">*</span></Label>
                <BeneficiarySelect
                  value={form.beneficiaryId}
                  options={withExistingBeneficiary(beneficiaryOptions, record)}
                  placeholder="Select beneficiary"
                  searchPlaceholder="Search beneficiaries..."
                  emptyMessage="No beneficiary found."
                  loading={refreshingOptions}
                  onOpen={onRefreshOptions}
                  onChange={(beneficiary) => {
                    setForm({ ...form, beneficiaryId: beneficiary.id, beneficiary: beneficiary.name });
                    setPossibleDuplicates([]);
                  }}
                />
              </div>
              <div className="space-y-1">
                {record ? (
                  <>
                    <Label>Production Date <span className="text-red-500">*</span></Label>
                    <DateInput value={parseDateInput(form.date)} onChange={(e) => {
                      setForm({ ...form, date: formatDateLabel(e.target.value) });
                      setPossibleDuplicates([]);
                    }} />
                  </>
                ) : (
                  <>
                    <Label>Production Record Reference</Label>
                    <div className="flex min-h-9 items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-sm text-slate-600">
                      Generated automatically after saving
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="border rounded-md p-4 space-y-3 bg-emerald-50">
            <Label className="text-base text-emerald-700">Class A Boxes</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-sm">Big Hands</Label>
                <Input type="number" value={quantityInputValue(form.classA_big)} onChange={(e) => setNumber("classA_big", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm">Small Hands</Label>
                <Input type="number" value={quantityInputValue(form.classA_small)} onChange={(e) => setNumber("classA_small", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm">CPs</Label>
                <Input type="number" value={quantityInputValue(form.classA_cp)} onChange={(e) => setNumber("classA_cp", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
            </div>
          </div>

          <div className="border rounded-md p-4 space-y-3 bg-amber-50">
            <Label className="text-base text-amber-700">Class B Boxes</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-sm">Big Hands</Label>
                <Input type="number" value={quantityInputValue(form.classB_big)} onChange={(e) => setNumber("classB_big", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm">Small Hands</Label>
                <Input type="number" value={quantityInputValue(form.classB_small)} onChange={(e) => setNumber("classB_small", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
              <div className="space-y-1">
                <Label className="text-sm">CPs</Label>
                <Input type="number" value={quantityInputValue(form.classB_cp)} onChange={(e) => setNumber("classB_cp", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
              </div>
            </div>
          </div>

          <div className="border rounded-md p-4 space-y-3 bg-violet-50">
            <Label className="text-base text-violet-700">Special Product</Label>
            <div className="space-y-1">
              <Label className="text-sm">Total Boxes / Quantity</Label>
              <Input type="number" value={quantityInputValue(form.special)} onChange={(e) => setNumber("special", e.target.value)} placeholder="0" className="bg-white production-clerk-number-input" />
            </div>
          </div>

          {record && (
            <div className="space-y-1">
              <Label>{correctionMode ? "Correction Reason" : "Reason for Editing"} <span className="text-red-500">*</span></Label>
              <Input
                value={form.editReason ?? ""}
                onChange={(event) => setForm({ ...form, editReason: event.target.value })}
                placeholder={correctionMode ? "Explain the correction made to the flagged quantities" : "State why this production record needs correction"}
              />
            </div>
          )}

          {possibleDuplicates.length > 0 && (
            <div role="alert" className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              <div>
                <p className="font-semibold">Duplicate Production Record</p>
                <p className="mt-1 text-amber-900">
                  A Production Boxes record already exists for this beneficiary and production date. Please edit the existing record instead of creating another.
                </p>
              </div>
              <div className="max-h-40 space-y-2 overflow-y-auto">
                {possibleDuplicates.map((duplicate) => (
                  <div key={duplicate.id} className="rounded border border-amber-200 bg-white p-2">
                    <div className="font-medium">
                      {formatProductionBoxRecordReference(duplicate.recordNo, duplicate.id)}
                    </div>
                    <div className="text-xs text-slate-600">
                      {duplicate.beneficiary} · {duplicate.date}
                    </div>
                    <div className="mt-1 text-xs text-slate-700">
                      Class A: {duplicate.classA_big} / {duplicate.classA_small} / {duplicate.classA_cp}
                      <span className="px-1">·</span>
                      Class B: {duplicate.classB_big} / {duplicate.classB_small} / {duplicate.classB_cp}
                      <span className="px-1">·</span>
                      Special: {duplicate.special}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2 h-8 border-amber-300 px-2 text-xs text-amber-900 hover:bg-amber-100"
                      onClick={() => onViewExisting?.(duplicate)}
                    >
                      <Eye className="mr-1 h-3.5 w-3.5" />View Existing Record
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>Cancel</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={submit} disabled={isSaving || possibleDuplicates.length > 0}>
              {isSaving ? (
                <><Loader2 className="h-4 w-4 mr-1 animate-spin" />Saving</>
              ) : (
                <><Save className="h-4 w-4 mr-1" />{correctionMode ? "Save Correction" : "Save Record"}</>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
