import { useEffect, useMemo, useState } from "react";
import { DarbcoLayout, NotificationBellSlot } from "../darbco-layout";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { DateInput } from "../ui/date-input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import {
  LayoutDashboard, ClipboardCheck, ClipboardList, Undo2, History, FileBarChart2, AlertTriangle,
  Search, CheckCircle2, AlertCircle, Eye, Printer, ChevronLeft, ChevronRight, ShieldCheck, Loader2, Plus,
} from "lucide-react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { User } from "../types";
import { toast } from "sonner";
import { useAppData } from "../../lib/app-data-context";
import { preservePayrollReadDetails } from "../../lib/finance-payroll-read-details";
import { PayrollPricingSnapshotDetails } from "../payroll-pricing-snapshot-details";
import { FinanceProductionRecordsSection } from "../finance-production-records";
import { mapPayrollPricingSources, type PayrollPricingSourceSnapshot } from "../../lib/payroll-pricing-snapshots";
import { formatPayrollCurrencyAmount, formatPayrollPricingAmount, formatPayrollQuantity } from "../../lib/payroll-pricing-display";
import { getNetSummaryToneClasses, getNegativeNumericTextClass, getNumericValueTone } from "../../lib/numeric-value-display";
import { getFinanceProductionDateSummary } from "../../lib/finance-production-date-summary";
import {
  getFinanceProductionCheckLabel,
  getFinanceProductionTotal,
  mapFinanceProductionSourceDetails,
  type FinanceProductionSourceDetail,
} from "../../lib/finance-production-details";
import { mapProductionRecordReference } from "../../lib/finance-production-reference";
import { fetchAppData, returnPayrollSlipForCorrection, validatePayrollSlip, type AppNotification } from "../../lib/api";
import { currentPayrollPeriodLabel, currentSystemDateTime, databaseDateKey, formatDatabaseDateTime, formatSystemDate, formatSystemDateTime } from "../../lib/date-time";
import { usePersistentState } from "../../lib/use-persistent-state";
import { filterFinancePayrollRecords, getFinancePayrollStatusLabel } from "../../lib/finance-payroll-filters";
import {
  buildFinanceAssessmentPayload,
  confirmFinanceMatchedDecisionChange,
  FINANCE_ASSESSMENT_AREAS,
  FINANCE_REVIEW_SECTIONS,
  getFinanceAssessmentIssue,
  requestFinanceAssessmentDecisionChange,
  type FinanceAssessmentDecision,
  type FinanceAssessmentPayload,
  type FinanceAssessmentKey,
  type FinanceProductionSourceTarget,
  type FinanceDiscrepancyDraft,
  type FinanceReviewSectionId,
} from "../../lib/finance-assessment";
import {
  getFinanceNavigationTarget,
  getFinancePayrollTab,
  getFinanceSidebarActiveId,
  isFinancePayrollPageId,
} from "../../lib/finance-officer-navigation";
import { getPayrollManagerReturnSlipId } from "../../lib/payroll-manager-return-notification";

interface Props { user: User; onLogout: () => void }

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { id: "payroll-management", label: "Payroll Management", icon: <ClipboardList className="h-4 w-4" /> },
  { id: "reports", label: "Reports", icon: <FileBarChart2 className="h-4 w-4" /> },
];

type FoStatus = "Submitted to Finance" | "Returned for Correction" | "Validated by Finance" | "Pending Manager Approval" | "Approved";

interface MaterialCredit {
  id: number; date: string; material: string; qty: number; unit: string; unitPrice: number; remainingBalance: number; status: string;
}
interface OtherDeduction { type: string; amount: number }

interface ProductionSource {
  classA: number; classB: number; special: number;
  categories: Record<string, number>;
}

interface FinancialReconciliation {
  status: "matched" | "mismatch";
  message: string;
  calculatedGrossAmount: number;
  outstandingCreditBalance: number;
  calculatedTotalDeductions: number;
  calculatedNetAmount: number;
  exactGrossAmount: string | null;
  grossRoundingAdjustment: string | null;
  calculatedGrossAmountExact: string | null;
  outstandingCreditBalanceExact: string | null;
  calculatedTotalDeductionsExact: string | null;
  calculatedNetAmountExact: string | null;
  pricingMode: "seven_rate" | "legacy_three_rate";
  categorySubtotals: Record<string, number>;
  errors: string[];
}

interface FoSlip {
  dbId?: number;
  slipNo: string;
  productionRecordId: string;
  beneficiaryId: string;
  beneficiaryName: string;
  beneficiaryCode: string | null;
  payrollPeriod: string;
  harvestDate: string;
  preparedBy: string;
  dateSubmitted: string;
  status: FoStatus;
  // Payroll record values
  grossAmount: number | null;
  totalDeductions: number | null;
  netAmount: number | null;
  grossAmountExact: string | null;
  totalDeductionsExact: string | null;
  netAmountExact: string | null;
  pricingCalculationRuleId: string | null;
  pricingSources: PayrollPricingSourceSnapshot[];
  classA: number; classB: number; special: number;
  classAPrice?: number; classBPrice?: number; specialPrice?: number;
  categoryQuantities: Record<string, number>;
  categoryRates: Record<string, number | null>;
  materialCredits: MaterialCredit[];
  creditDeduction: number;
  creditDeductionExact: string | null;
  laborDescription: string; laborAmount: number; laborRemarks: string; laborEncodedBy: string; laborDateEncoded: string;
  prevBalance: number;
  previousBalanceExact: string | null;
  laborAmountExact: string | null;
  otherDeductionsExact: string | null;
  otherDeductions: OtherDeduction[];
  // Source-of-truth from Production Clerk (for verification)
  productionSource: ProductionSource;
  productionSourceDetails: FinanceProductionSourceDetail[];
  productionReconciliationStatus: "matched" | "mismatch";
  productionReconciliationMessage: string;
  financialReconciliation: FinancialReconciliation;
  returnReason?: { category: string; reason: string; remarks?: string; returnedBy: string; dateReturned: string };
}

interface ValidationActivity {
  id: number;
  slipNo: string;
  beneficiaryName: string;
  payrollPeriod: string;
  action: "Validated" | "Returned";
  account: string;
  timestamp: string;
  remarks: string;
}

const SEED: FoSlip[] = [];

function financeStatus(row: any): FoStatus | null {
  if (row.approval_status === "Approved") return "Approved";
  if (row.approval_status === "Pending Manager Approval") return "Pending Manager Approval";
  if (row.validation_status === "Validated") return "Pending Manager Approval";
  if (row.validation_status === "Returned for Correction") return "Returned for Correction";
  if (row.validation_status === "Submitted for Validation") return "Submitted to Finance";
  return null;
}

function mapPayrollSlip(row: any): FoSlip | null {
  const status = financeStatus(row);
  if (!status) return null;

  const classA = Number(row.class_a_boxes ?? 0);
  const classB = Number(row.class_b_boxes ?? 0);
  const special = Number(row.special_boxes ?? row.special_product_boxes ?? 0);
  const sourceReconciliation = row.production_reconciliation ?? {};
  const sourceQuantities = sourceReconciliation.source_quantities ?? {};
  const financial = sourceReconciliation.financial ?? {};
  const creditDeduction = Number(row.credit_deduction ?? row.material_deduction ?? 0);
  const previousBalance = Number(row.previous_balance ?? 0);
  const laborAmount = Number(row.labor_cost ?? 0);
  const otherDeductionAmount = Number(row.other_deductions ?? 0);
  const savedOtherDeductions = (Array.isArray(row.deductions) ? row.deductions : [])
    .map((deduction: any) => ({
      type: String(deduction.deduction_type ?? deduction.type ?? "Other Authorized Deduction"),
      amount: Number(deduction.amount ?? 0),
    }))
    .filter((deduction) => deduction.amount > 0);

  return {
    dbId: Number(row.id) || undefined,
    slipNo: String(row.slip_no ?? row.id),
    productionRecordId: mapProductionRecordReference(row),
    beneficiaryId: String(row.beneficiary_id ?? ""),
    beneficiaryName: row.beneficiary_name ?? "",
    beneficiaryCode: String(row.beneficiary_code ?? "").trim() || null,
    payrollPeriod: row.payroll_period ?? "",
    harvestDate: String(row.harvest_date ?? "").slice(0, 10),
    preparedBy: row.prepared_by_name ?? String(row.prepared_by ?? ""),
    dateSubmitted: formatDatabaseDateTime(row.submitted_at ?? row.created_at),
    status,
    grossAmount: row.gross_amount == null && row.gross_income == null ? null : Number(row.gross_amount ?? row.gross_income),
    totalDeductions: row.total_deductions == null ? null : Number(row.total_deductions),
    netAmount: row.net_amount == null && row.net_income == null ? null : Number(row.net_amount ?? row.net_income),
    grossAmountExact: row.gross_amount == null && row.gross_income == null ? null : String(row.gross_amount ?? row.gross_income),
    totalDeductionsExact: row.total_deductions == null ? null : String(row.total_deductions),
    netAmountExact: row.net_amount == null && row.net_income == null ? null : String(row.net_amount ?? row.net_income),
    pricingCalculationRuleId: row.pricing_calculation_rule_id == null ? null : String(row.pricing_calculation_rule_id),
    pricingSources: mapPayrollPricingSources(row.pricing_sources, sourceReconciliation.source_records),
    classA,
    classB,
    special,
    classAPrice: Number(row.class_a_price ?? 0),
    classBPrice: Number(row.class_b_price ?? 0),
    categoryQuantities: Object.fromEntries([
      "class_a_big_hands", "class_a_small_hands", "class_a_cps",
      "class_b_big_hands", "class_b_small_hands", "class_b_cps",
    ].map((key) => [key, Number(sourceQuantities[key] ?? 0)])),
    categoryRates: Object.fromEntries([
      "class_a_big_hands", "class_a_small_hands", "class_a_cps",
      "class_b_big_hands", "class_b_small_hands", "class_b_cps",
    ].map((key) => [key, row[`${key}_price`] == null ? null : Number(row[`${key}_price`])])),
    specialPrice: Number(row.special_price ?? 0),
    materialCredits: (Array.isArray(financial.credit_transactions) ? financial.credit_transactions : []).map((credit: any) => ({
      id: Number(credit.id),
      date: String(credit.credit_date ?? "").slice(0, 10),
      material: String(credit.material_name ?? "Material credit"),
      qty: Number(credit.quantity ?? 0),
      unit: String(credit.unit ?? ""),
      unitPrice: Number(credit.unit_cost ?? 0),
      remainingBalance: Number(credit.remaining_balance ?? 0),
      status: String(credit.status ?? "Pending"),
    })),
    creditDeduction,
    creditDeductionExact: row.credit_deduction == null && row.material_deduction == null ? null : String(row.credit_deduction ?? row.material_deduction),
    laborDescription: laborAmount > 0 ? "Payroll labor cost" : "No labor cost recorded",
    laborAmount,
    laborRemarks: "",
    laborEncodedBy: row.prepared_by_name ?? String(row.prepared_by ?? ""),
    laborDateEncoded: databaseDateKey(row.submitted_at ?? row.created_at),
    prevBalance: previousBalance,
    previousBalanceExact: row.previous_balance == null ? null : String(row.previous_balance),
    laborAmountExact: row.labor_cost == null ? null : String(row.labor_cost),
    otherDeductionsExact: row.other_deductions == null ? null : String(row.other_deductions),
    otherDeductions: savedOtherDeductions.length > 0
      ? savedOtherDeductions
      : otherDeductionAmount > 0
        ? [{ type: "Other Approved Deductions", amount: otherDeductionAmount }]
        : [],
    productionSource: {
      classA: Number(sourceQuantities.class_a_boxes ?? 0),
      classB: Number(sourceQuantities.class_b_boxes ?? 0),
      special: Number(sourceQuantities.special_boxes ?? 0),
      categories: Object.fromEntries([
        "class_a_big_hands", "class_a_small_hands", "class_a_cps",
        "class_b_big_hands", "class_b_small_hands", "class_b_cps",
      ].map((key) => [key, Number(sourceQuantities[key] ?? 0)])),
    },
    productionSourceDetails: mapFinanceProductionSourceDetails(sourceReconciliation.source_records),
    productionReconciliationStatus: sourceReconciliation.status === "matched" ? "matched" : "mismatch",
    productionReconciliationMessage: String(sourceReconciliation.message ?? "Independent production source details are unavailable."),
    financialReconciliation: {
      status: financial.status === "matched" ? "matched" : "mismatch",
      message: String(financial.message ?? "Independent financial reconciliation is unavailable."),
      calculatedGrossAmount: Number(financial.calculated_gross_amount ?? 0),
      outstandingCreditBalance: Number(financial.outstanding_credit_balance ?? 0),
      calculatedTotalDeductions: Number(financial.calculated_total_deductions ?? 0),
      calculatedNetAmount: Number(financial.calculated_net_amount ?? 0),
      exactGrossAmount: financial.exact_gross_php == null ? null : String(financial.exact_gross_php),
      grossRoundingAdjustment: financial.gross_rounding_adjustment_php == null ? null : String(financial.gross_rounding_adjustment_php),
      calculatedGrossAmountExact: financial.calculated_gross_amount == null ? null : String(financial.calculated_gross_amount),
      outstandingCreditBalanceExact: financial.outstanding_credit_balance == null ? null : String(financial.outstanding_credit_balance),
      calculatedTotalDeductionsExact: financial.calculated_total_deductions == null ? null : String(financial.calculated_total_deductions),
      calculatedNetAmountExact: financial.calculated_net_amount == null ? null : String(financial.calculated_net_amount),
      pricingMode: financial.pricing_mode === "seven_rate" ? "seven_rate" : "legacy_three_rate",
      categorySubtotals: Object.fromEntries(Object.entries(financial.category_subtotals ?? {}).map(([key, value]) => [key, Number(value)])),
      errors: Array.isArray(financial.errors) ? financial.errors.map(String) : [],
    },
    returnReason: row.return_reason ? {
      category: row.return_category ?? "Correction",
      reason: row.return_reason,
      remarks: row.return_remarks ?? "",
      returnedBy: row.returned_by_name ?? row.validated_by_name ?? "Finance Officer",
      dateReturned: formatDatabaseDateTime(row.returned_at ?? row.validated_at ?? row.updated_at),
    } : undefined,
  };
}

function mapFinancePayrollSlips(rows: any[]): FoSlip[] {
  return rows.map(mapPayrollSlip).filter((slip): slip is FoSlip => slip !== null);
}

function mapValidationActivity(row: any): ValidationActivity | null {
  if (row.module !== "Payroll") return null;
  if (row.action !== "Validated" && row.action !== "Returned") return null;
  return {
    id: Number(row.id) || Date.now(),
    slipNo: String(row.details ?? "").match(/payroll slip ([^ ]+)/i)?.[1] ?? "Payroll Slip",
    beneficiaryName: "",
    payrollPeriod: "",
    action: row.action,
    account: row.user_name ?? "Finance Officer",
    timestamp: formatDatabaseDateTime(row.created_at),
    remarks: row.details ?? "",
  };
}

function compute(s: FoSlip) {
  const priceA = s.classAPrice ?? 0;
  const priceB = s.classBPrice ?? 0;
  const priceSpecial = s.specialPrice ?? 0;
  const categoryKeys = ["class_a_big_hands", "class_a_small_hands", "class_a_cps", "class_b_big_hands", "class_b_small_hands", "class_b_cps"];
  const hasSevenRates = categoryKeys.every((key) => s.categoryRates[key] !== null && s.categoryRates[key] !== undefined);
  const categorySubtotals = Object.fromEntries(categoryKeys.map((key) => [key, (s.categoryQuantities[key] ?? 0) * (s.categoryRates[key] ?? 0)]));
  const subSpecial = s.special * priceSpecial;
  const subA = hasSevenRates
    ? categorySubtotals.class_a_big_hands + categorySubtotals.class_a_small_hands + categorySubtotals.class_a_cps
    : s.classA * priceA;
  const subB = hasSevenRates
    ? categorySubtotals.class_b_big_hands + categorySubtotals.class_b_small_hands + categorySubtotals.class_b_cps
    : s.classB * priceB;
  const gross = subA + subB + subSpecial;
  const matTotal = s.creditDeduction;
  const otherTotal = s.otherDeductions.reduce((sum, d) => sum + d.amount, 0);
  const isManagerPriced = s.pricingCalculationRuleId !== null;
  const totalDed = isManagerPriced
    ? Number(s.totalDeductionsExact ?? s.totalDeductions ?? 0)
    : matTotal + s.laborAmount + s.prevBalance + otherTotal;
  const savedGross = isManagerPriced ? Number(s.grossAmountExact ?? s.grossAmount ?? 0) : gross;
  const net = isManagerPriced ? Number(s.netAmountExact ?? s.netAmount ?? 0) : savedGross - totalDed;
  return { priceA, priceB, priceSpecial, subA, subB, subSpecial, gross: savedGross, matTotal, otherTotal, totalDed, net, hasSevenRates, categorySubtotals };
}

function statusClass(s: FoStatus): string {
  switch (s) {
    case "Submitted to Finance": return "bg-slate-100 text-slate-700";
    case "Returned for Correction": return "bg-red-100 text-red-800";
    case "Validated by Finance": return "bg-amber-100 text-amber-800";
    case "Pending Manager Approval": return "bg-sky-100 text-sky-800";
    case "Approved": return "bg-emerald-100 text-emerald-800";
  }
}
function StatusBadge({ s }: { s: FoStatus }) {
  return <Badge className={statusClass(s)}>{getFinancePayrollStatusLabel(s)}</Badge>;
}

function isFinanceValidated(status: FoStatus) {
  return status === "Validated by Finance" || status === "Pending Manager Approval" || status === "Approved";
}

function canFinanceAct(status: FoStatus) {
  return status === "Submitted to Finance";
}

export function FinanceOfficerDashboard({ user, onLogout }: Props) {
  const { data } = useAppData();
  const [active, setActive] = usePersistentState("darbco.financeOfficer.active", "dashboard");
  const payrollManagementActive = isFinancePayrollPageId(active);
  const [slips, setSlips] = useState<FoSlip[]>(mapFinancePayrollSlips(data?.payrollSlips ?? []));
  const [reviewSlip, setReviewSlip] = useState<FoSlip | null>(null);
  const [reviewReadOnly, setReviewReadOnly] = useState(false);
  const [validationActivities, setValidationActivities] = useState<ValidationActivity[]>((data?.auditLogs ?? []).map(mapValidationActivity).filter(Boolean) as ValidationActivity[]);

  useEffect(() => {
    setSlips(mapFinancePayrollSlips(data?.payrollSlips ?? []));
    setValidationActivities((data?.auditLogs ?? []).map(mapValidationActivity).filter(Boolean) as ValidationActivity[]);
  }, [data?.payrollSlips, data?.auditLogs]);

  const openReview = (slip: FoSlip, readOnly = false) => {
    setReviewReadOnly(readOnly);
    setReviewSlip(slip);
  };
  const openNotificationDestination = async (notification: AppNotification): Promise<boolean> => {
    const isManagerReturn = notification.type.endsWith("PayrollReturnedByManager");
    let payrollSlipId: number | null = null;

    if (isManagerReturn) {
      payrollSlipId = getPayrollManagerReturnSlipId(notification);
    } else if (notification.type.endsWith("PayrollSubmittedForValidation")
      && notification.data.status === "Submitted for Validation") {
      const submittedSlipId = Number(notification.data.payroll_slip_id);
      payrollSlipId = Number.isSafeInteger(submittedSlipId) && submittedSlipId > 0 ? submittedSlipId : null;
    }

    if (payrollSlipId === null) return false;

    const latestData = await fetchAppData("finance_officer");
    const latestSlips = mapFinancePayrollSlips(latestData.payrollSlips ?? []);
    const pendingSlip = latestSlips.find((slip) => slip.dbId === payrollSlipId && slip.status === "Submitted to Finance");
    if (!pendingSlip) return false;

    setSlips(latestSlips);
    setActive("pending");
    openReview(pendingSlip);

    return true;
  };
  const closeReview = () => {
    setReviewSlip(null);
    setReviewReadOnly(false);
  };

  const validate = async (slipNo: string, assessment: Extract<FinanceAssessmentPayload, { overall_result: "Matched" }>) => {
    const slip = slips.find((item) => item.slipNo === slipNo);
    if (!slip) return;
    try {
      const saved = await validatePayrollSlip(slip.dbId ?? slip.slipNo, {
        ...assessment,
        remarks: "Payroll validated and forwarded to Manager approval.",
      });
      const mapped = mapPayrollSlip(saved);
      if (!mapped) throw new Error("The payroll slip was saved with an unsupported validation status.");
      const updatedSlip = preservePayrollReadDetails(mapped, slip);
      setSlips((cur) => cur.map((s) => s.slipNo === slipNo ? updatedSlip : s));
      setValidationActivities((current) => [
        {
          id: Date.now(),
          slipNo: slip.slipNo,
          beneficiaryName: slip.beneficiaryName,
          payrollPeriod: slip.payrollPeriod,
          action: "Validated",
          account: user.name,
          timestamp: formatSystemDateTime(),
          remarks: "Payroll validated and forwarded to Manager approval.",
        },
        ...current,
      ]);
      toast.success(`${slipNo} validated and forwarded to Manager`);
      closeReview();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to validate payroll slip.");
    }
  };

  const returnSlip = async (slipNo: string, payload: FinanceAssessmentPayload) => {
    if (payload.overall_result !== "Not Matched") return;
    const slip = slips.find((item) => item.slipNo === slipNo);
    if (!slip) return;
    try {
      const saved = await returnPayrollSlipForCorrection(slip.dbId ?? slip.slipNo, payload);
      const mappedSlip = mapPayrollSlip(saved);
      if (!mappedSlip) throw new Error("The payroll slip was saved with an unsupported validation status.");
      setSlips((cur) => cur.map((s) => s.slipNo === slipNo ? preservePayrollReadDetails(mappedSlip, slip) : s));
      setValidationActivities((current) => [
        {
          id: Date.now(),
          slipNo: slip.slipNo,
          beneficiaryName: slip.beneficiaryName,
          payrollPeriod: slip.payrollPeriod,
          action: "Returned",
          account: user.name,
          timestamp: formatSystemDateTime(),
          remarks: mappedSlip.returnReason?.reason ?? payload.discrepancies
            .map(({ key, reason }) => `${FINANCE_ASSESSMENT_AREAS.find((area) => area.key === key)?.label ?? key}: ${reason}`)
            .join("; "),
        },
        ...current,
      ]);
      toast.success(`${slipNo} returned to Payroll Personnel`);
      closeReview();
    } catch (error) {
      throw error;
    }
  };

  return (
    <DarbcoLayout user={user} onLogout={onLogout} navItems={NAV} active={getFinanceSidebarActiveId(active)} onChange={(navItemId) => setActive(getFinanceNavigationTarget(navItemId))} onNotificationNavigate={openNotificationDestination}>
      {active === "dashboard" && <Dashboard slips={slips} activities={validationActivities} goTo={setActive} onReview={(slip) => openReview(slip)} />}
      {payrollManagementActive && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="flex items-center gap-2"><ClipboardCheck className="h-6 w-6 text-emerald-700" />Payroll Management</h1>
              <p className="text-muted-foreground">Validate submitted payrolls, review completed validations, and access payroll history.</p>
            </div>
            <NotificationBellSlot />
          </div>
          <Tabs value={getFinancePayrollTab(active)} onValueChange={setActive}>
            <div className="overflow-x-auto pb-1">
              <TabsList aria-label="Finance Officer payroll sections" className="grid w-full min-w-[720px] max-w-none grid-cols-4 items-stretch gap-2 rounded-none bg-transparent p-0">
                <TabsTrigger value="pending" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Pending Validation</TabsTrigger>
                <TabsTrigger value="validated" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Validated Payrolls</TabsTrigger>
                <TabsTrigger value="returned" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Returned Payrolls</TabsTrigger>
                <TabsTrigger value="history" className="h-10 min-h-10 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-center text-slate-900 transition-colors hover:bg-slate-50 data-[state=active]:border-emerald-600 data-[state=active]:bg-emerald-600 data-[state=active]:text-white">Payroll History</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="pending">
              <SlipList title="Pending Validation" slips={slips} filter={(slip) => slip.status === "Submitted to Finance"} onReview={(slip) => openReview(slip)} showPageHeader={false} />
            </TabsContent>
            <TabsContent value="validated">
              <SlipList title="Validated Payrolls" slips={slips} filter={(slip) => slip.status === "Validated by Finance" || slip.status === "Pending Manager Approval"} onReview={(slip) => openReview(slip, true)} actionLabel="View Payroll" description="Validated payrolls forwarded for manager action." showPageHeader={false} />
            </TabsContent>
            <TabsContent value="returned">
              <SlipList title="Returned Payrolls" slips={slips} filter={(slip) => slip.status === "Returned for Correction"} onReview={(slip) => openReview(slip, true)} actionLabel="View Payroll" description="Payroll slips returned to Payroll Personnel for correction and resubmission." showPageHeader={false} />
            </TabsContent>
            <TabsContent value="history">
              <SlipList title="Payroll History" slips={slips} filter={() => true} onReview={(slip) => openReview(slip, true)} actionLabel="View Payroll" description="View payroll records for history and reference." showPageHeader={false} />
            </TabsContent>
          </Tabs>
        </div>
      )}
      {active === "reports" && <Reports user={user} slips={slips} activities={validationActivities} />}

      <ValidationDetailsDialog
        slip={reviewSlip}
        readOnly={reviewReadOnly}
        onClose={closeReview}
        onValidate={validate}
        onReturn={returnSlip}
      />
    </DarbcoLayout>
  );
}

function Dashboard({ slips, activities, goTo, onReview }: { slips: FoSlip[]; activities: ValidationActivity[]; goTo: (id: string) => void; onReview: (s: FoSlip) => void }) {
  const periods = Array.from(new Set(slips.map((s) => s.payrollPeriod)));
  const [selectedPeriod, setSelectedPeriod] = useState(periods[0] ?? "all");
  const pending = slips.filter((s) => s.status === "Submitted to Finance");
  const validated = slips.filter((s) => s.status === "Validated by Finance" || s.status === "Pending Manager Approval");
  const returned = slips.filter((s) => s.status === "Returned for Correction");
  const pendingMgr = slips.filter((s) => s.status === "Pending Manager Approval");
  const approved = slips.filter((s) => s.status === "Approved");
  const validatedForPeriod = slips.filter((s) => isFinanceValidated(s.status) && (selectedPeriod === "all" || s.payrollPeriod === selectedPeriod));
  const validatedAmount = validatedForPeriod.reduce((sum, slip) => sum + compute(slip).net, 0);
  const recentActivities = activities.slice(0, 5);
  const currentPeriod = currentPayrollPeriodLabel();

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="flex items-center gap-2"><ShieldCheck className="h-6 w-6 text-emerald-700" />Finance Officer Dashboard</h1>
        <div className="flex items-center gap-3 text-muted-foreground"><span>{formatSystemDate()} • Period: {currentPeriod}</span><NotificationBellSlot /></div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <Kpi color="violet" label="Pending Validation" value={String(pending.length)} sub="Awaiting review" onClick={() => goTo("pending")} />
        <Kpi color="amber" label="Validated Payrolls" value={String(validated.length)} sub="Forwarded to Manager" onClick={() => goTo("validated")} />
        <Kpi color="red" label="Returned for Correction" value={String(returned.length)} sub="Sent back to Payroll" onClick={() => goTo("returned")} />
        <Kpi color="sky" label="Pending Manager Approval" value={String(pendingMgr.length)} sub="With Manager" onClick={() => goTo("validated")} />
        <Kpi color="emerald" label="Approved Payrolls" value={String(approved.length)} sub="Final approval done" onClick={() => goTo("history")} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-4">
        <Card>
          <CardHeader className="flex flex-col items-start justify-between gap-3 pb-2 sm:flex-row">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-emerald-700" />Validated Payroll Amount
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-1">Net income total for payrolls already validated by Finance.</p>
            </div>
            <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
              <SelectTrigger className="h-9 w-full sm:w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Payroll Periods</SelectItem>
                {periods.map((period) => (
                  <SelectItem key={period} value={period}>{period}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            <div className={`break-words text-2xl font-bold text-emerald-700 sm:text-3xl ${getNegativeNumericTextClass(validatedAmount)}`}>{formatPayrollCurrencyAmount(validatedAmount, "PHP")}</div>
            <div className="mt-1 text-sm text-muted-foreground">
              {validatedForPeriod.length} validated payroll{validatedForPeriod.length === 1 ? "" : "s"} included
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <History className="h-4 w-4 text-emerald-700" />Recent Validation Activities
            </CardTitle>
          </CardHeader>
          <CardContent>
            {recentActivities.length === 0 ? (
              <div className="rounded-md border bg-slate-50 p-3 text-sm text-muted-foreground">
                No validation activities recorded yet.
              </div>
            ) : (
              <div className="space-y-3">
                {recentActivities.map((activity) => (
                  <div key={activity.id} className="grid grid-cols-1 gap-2 rounded-md border bg-white p-3 md:grid-cols-[130px_1fr]">
                    <div>
                      <Badge className={activity.action === "Validated" ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}>
                        {activity.action}
                      </Badge>
                      <div className="mt-2 text-xs text-muted-foreground">{activity.timestamp}</div>
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{activity.slipNo} - {activity.beneficiaryName}</div>
                      <div className="text-xs text-muted-foreground">{activity.payrollPeriod}</div>
                      <div className="mt-1 text-sm text-muted-foreground">{activity.remarks}</div>
                      <div className="mt-1 text-xs text-muted-foreground">By {activity.account}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2"><ClipboardList className="h-4 w-4 text-emerald-700" />Payroll Slips for Validation</CardTitle>
        </CardHeader>
        <CardContent>
          <SlipTable slips={pending} onReview={onReview} />
        </CardContent>
      </Card>
    </div>
  );
}

function Kpi({ color, label, value, sub, onClick }: { color: string; label: string; value: string; sub: string; onClick?: () => void }) {
  const map: Record<string, string> = {
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    violet: "bg-violet-100 text-violet-700",
    red: "bg-red-100 text-red-700",
    sky: "bg-sky-100 text-sky-700",
  };
  return (
    <Card onClick={onClick} className={onClick ? "cursor-pointer hover:border-emerald-400 hover:shadow transition" : ""}>
      <CardContent className="p-4">
        <div className={`inline-flex h-9 w-9 rounded-full items-center justify-center ${map[color]}`}><ClipboardCheck className="h-4 w-4" /></div>
        <div className="mt-2 text-muted-foreground text-xs">{label}</div>
        <div className={`text-xl ${getNegativeNumericTextClass(value)}`}>{value}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}

function SlipList({ title, slips, filter, onReview, actionLabel = "Review Payroll", description = "Review beneficiary payroll slips submitted by the Payroll Personnel.", showPageHeader = true }: {
  title: string;
  slips: FoSlip[];
  filter: (s: FoSlip) => boolean;
  onReview: (s: FoSlip) => void;
  actionLabel?: string;
  description?: string;
  showPageHeader?: boolean;
}) {
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("all");
  const [status, setStatus] = useState("all");
  const periodOptions = Array.from(new Set([currentPayrollPeriodLabel(), ...slips.map((slip) => slip.payrollPeriod).filter(Boolean)]));

  const scopedSlips = slips.filter(filter);
  const filtered = filterFinancePayrollRecords(scopedSlips, { search, payrollPeriod: period, status });

  return (
    <div className="space-y-4">
      {showPageHeader && (
        <div>
          <h1 className="flex items-center gap-2"><ClipboardList className="h-6 w-6 text-emerald-700" />{title}</h1>
          <p className="text-muted-foreground">{description}</p>
        </div>
      )}

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_14rem_13rem]">
            <div className="relative min-w-0">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search beneficiary or payroll slip..." className="h-9 w-full pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Payroll Periods</SelectItem>
                {periodOptions.map((option) => (
                  <SelectItem key={option} value={option}>{option}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="Submitted to Finance">Pending</SelectItem>
                <SelectItem value="Returned for Correction">Returned for Correction</SelectItem>
                <SelectItem value="Validated by Finance">Validated by Finance</SelectItem>
                <SelectItem value="Pending Manager Approval">Pending Manager Approval</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <SlipTable slips={filtered} onReview={onReview} actionLabel={actionLabel} />

          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">Showing {filtered.length} of {slips.filter(filter).length} slips</span>
            <div className="flex gap-1">
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronLeft className="h-4 w-4" /></Button>
              <Button size="sm" className="h-8 w-8 p-0 bg-emerald-600 hover:bg-emerald-700">1</Button>
              <Button variant="outline" size="sm" className="h-8 w-8 p-0"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function SlipTable({ slips, onReview, actionLabel = "Review Payroll" }: { slips: FoSlip[]; onReview: (s: FoSlip) => void; actionLabel?: string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Payroll Slip No.</TableHead><TableHead>Beneficiary</TableHead>
          <TableHead>Harvest Date</TableHead><TableHead>Payroll Period</TableHead>
          <TableHead>Gross Income</TableHead><TableHead>Total Deductions</TableHead>
          <TableHead>Net Income</TableHead><TableHead>Status</TableHead><TableHead>Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {slips.length === 0 && (
          <TableRow><TableCell colSpan={9} className="text-muted-foreground text-center">No payroll slips to display.</TableCell></TableRow>
        )}
        {slips.map((s) => {
          const c = compute(s);
          return (
            <TableRow key={s.slipNo}>
              <TableCell>{s.slipNo}</TableCell>
              <TableCell>{s.beneficiaryId} — {s.beneficiaryName}</TableCell>
              <TableCell>{s.harvestDate}</TableCell>
              <TableCell className="text-xs">{s.payrollPeriod}</TableCell>
              <TableCell>{formatPayrollCurrencyAmount(c.gross, "PHP")}</TableCell>
              <TableCell className="text-red-600">−{formatPayrollCurrencyAmount(c.totalDed, "PHP")}</TableCell>
              <TableCell><strong>{formatPayrollCurrencyAmount(c.net, "PHP")}</strong></TableCell>
              <TableCell><StatusBadge s={s.status} /></TableCell>
              <TableCell>
                <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 h-8" onClick={() => onReview(s)}>
                  <Eye className="h-3.5 w-3.5 mr-1" />{actionLabel}
                </Button>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function ValidationDetailsDialog({ slip, readOnly = false, onClose, onValidate, onReturn }: {
  slip: FoSlip | null;
  readOnly?: boolean;
  onClose: () => void;
  onValidate: (slipNo: string, assessment: Extract<FinanceAssessmentPayload, { overall_result: "Matched" }>) => void | Promise<void>;
  onReturn: (slipNo: string, assessment: Extract<FinanceAssessmentPayload, { overall_result: "Not Matched" }>) => void | Promise<void>;
}) {
  const [showReturn, setShowReturn] = useState(false);
  const [showDiscardCorrections, setShowDiscardCorrections] = useState(false);
  const [retRemarks, setRetRemarks] = useState("");
  const [returning, setReturning] = useState(false);
  const [validating, setValidating] = useState(false);
  const [activeSection, setActiveSection] = useState<FinanceReviewSectionId>("beneficiary");
  const [decision, setDecision] = useState<FinanceAssessmentDecision>("");
  const [discrepancies, setDiscrepancies] = useState<FinanceDiscrepancyDraft[]>([]);
  const [showAssessmentErrors, setShowAssessmentErrors] = useState(false);
  const c = useMemo(() => slip ? compute(slip) : null, [slip]);

  useEffect(() => {
    setActiveSection("beneficiary");
    setDecision("");
    setDiscrepancies([]);
    setShowAssessmentErrors(false);
    setShowReturn(false);
    setShowDiscardCorrections(false);
    setRetRemarks("");
  }, [slip?.slipNo]);

  if (!slip || !c) return null;
  const financeCanAct = !readOnly && canFinanceAct(slip.status);
  const productionDateSummary = getFinanceProductionDateSummary(
    slip.productionSourceDetails.map(({ productionDate }) => productionDate),
    slip.harvestDate,
  );
  const productionDateValue = productionDateSummary.startDate
    ? `${formatSystemDate(productionDateSummary.startDate)}${productionDateSummary.endDate ? ` – ${formatSystemDate(productionDateSummary.endDate)}` : ""}`
    : "—";
  const independentChecksMatched = slip.productionReconciliationStatus === "matched"
    && slip.financialReconciliation.status === "matched";
  const assessmentIssue = getFinanceAssessmentIssue(decision, discrepancies);
  const resetAssessment = () => {
    setDecision("");
    setDiscrepancies([]);
    setShowAssessmentErrors(false);
    setShowReturn(false);
    setShowDiscardCorrections(false);
    setRetRemarks("");
  };

  const applyAssessmentState = (nextState: {
    decision: FinanceAssessmentDecision;
    discrepancies: FinanceDiscrepancyDraft[];
    showErrors: boolean;
  }) => {
    setDecision(nextState.decision);
    setDiscrepancies(nextState.discrepancies);
    setShowAssessmentErrors(nextState.showErrors);
  };

  const selectAssessmentDecision = (nextDecision: FinanceAssessmentDecision) => {
    const transition = requestFinanceAssessmentDecisionChange({
      decision,
      discrepancies,
      showErrors: showAssessmentErrors,
    }, nextDecision);
    if (transition.requiresConfirmation) {
      setShowDiscardCorrections(true);
      return;
    }

    applyAssessmentState(transition.state);
  };

  const confirmMatchedAssessment = () => {
    applyAssessmentState(confirmFinanceMatchedDecisionChange());
    setShowDiscardCorrections(false);
    setShowReturn(false);
    setRetRemarks("");
  };

  const closeAndReset = () => {
    if (returning || validating) return;
    resetAssessment();
    onClose();
  };

  const handleSectionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (currentIndex + 1) % FINANCE_REVIEW_SECTIONS.length;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + FINANCE_REVIEW_SECTIONS.length) % FINANCE_REVIEW_SECTIONS.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = FINANCE_REVIEW_SECTIONS.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextSection = FINANCE_REVIEW_SECTIONS[nextIndex];
    setActiveSection(nextSection.id);
    document.getElementById(`finance-review-tab-${nextSection.id}`)?.focus();
  };

  const addDiscrepancy = () => {
    setDiscrepancies((current) => current.length >= FINANCE_ASSESSMENT_AREAS.length
      ? current
      : [...current, { key: "", reason: "" }]);
    setShowAssessmentErrors(true);
  };

  const updateDiscrepancyArea = (index: number, key: FinanceAssessmentKey) => {
    setDiscrepancies((current) => current.map((item, itemIndex) => itemIndex === index
      ? { key, reason: "", ...(key === "production" ? { sourceRecords: [] } : {}) }
      : item));
  };

  const updateDiscrepancyReason = (index: number, reason: string) => {
    setDiscrepancies((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, reason } : item));
  };

  const updateDiscrepancySources = (index: number, target: FinanceProductionSourceTarget, selected: boolean) => {
    setDiscrepancies((current) => current.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const sourceRecords = item.sourceRecords ?? [];
      const identity = `${target.source_table}:${target.source_record_id}`;
      return {
        ...item,
        sourceRecords: selected
          ? [...sourceRecords.filter((source) => `${source.source_table}:${source.source_record_id}` !== identity), target]
          : sourceRecords.filter((source) => `${source.source_table}:${source.source_record_id}` !== identity),
      };
    }));
  };

  const removeDiscrepancy = (index: number) => {
    setDiscrepancies((current) => {
      const remaining = current.filter((_, itemIndex) => itemIndex !== index);
      return remaining.length > 0 ? remaining : [{ key: "", reason: "" }];
    });
    setShowAssessmentErrors(true);
  };

  const submitValidation = async () => {
    if (!slip || validating || returning || !financeCanAct) return;
    setShowAssessmentErrors(true);
    const payload = buildFinanceAssessmentPayload(decision, discrepancies);
    if (!payload || payload.overall_result !== "Matched") {
      toast.error(assessmentIssue ?? "Select Matched before validating payroll.");
      return;
    }
    if (!independentChecksMatched) {
      toast.error("Independent production and financial checks must match before validation.");
      return;
    }

    setValidating(true);
    try {
      await onValidate(slip.slipNo, payload);
    } finally {
      setValidating(false);
    }
  };

  const openReturnConfirmation = () => {
    if (!financeCanAct || validating || returning || decision !== "Not Matched") return;
    setShowAssessmentErrors(true);
    const payload = buildFinanceAssessmentPayload(decision, discrepancies);
    if (!payload || payload.overall_result !== "Not Matched") {
      toast.error(assessmentIssue ?? "Complete the correction details before returning payroll.");
      return;
    }
    setShowReturn(true);
  };

  const submitReturn = async () => {
    if (!slip || !financeCanAct || returning || validating) return;
    const payload = buildFinanceAssessmentPayload(decision, discrepancies);
    if (!payload || payload.overall_result !== "Not Matched") {
      setShowAssessmentErrors(true);
      toast.error(assessmentIssue ?? "Complete the correction details before returning payroll.");
      return;
    }

    setReturning(true);
    try {
      await onReturn(slip.slipNo, { ...payload, ...(retRemarks.trim() ? { remarks: retRemarks.trim() } : {}) });
      setShowReturn(false);
      setRetRemarks("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to return payroll slip.");
    } finally {
      setReturning(false);
    }
  };

  const formatAmount = (amount: number | null) => formatPayrollCurrencyAmount(amount, "PHP");
  const isManagerPriced = slip.pricingCalculationRuleId !== null;
  const formatPayrollAmount = (exact: string | null, fallback: number | null) => isManagerPriced
    ? formatPayrollPricingAmount(exact, "PHP")
    : formatAmount(fallback);
  const productionTotal = getFinanceProductionTotal(slip.productionSourceDetails);
  const productionCheckLabel = getFinanceProductionCheckLabel(
    slip.productionReconciliationStatus,
    slip.productionSourceDetails.length > 0,
  );
  const productionCheckClass = productionCheckLabel === "System Check: Passed"
    ? "bg-emerald-100 text-emerald-800"
    : productionCheckLabel === "System Check: Mismatch"
      ? "bg-red-100 text-red-800"
      : "bg-amber-100 text-amber-800";

  return (
    <Dialog open={!!slip} onOpenChange={(open) => !open && closeAndReset()}>
      <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[1320px] h-[92dvh] max-h-[calc(100dvh-2rem)] xl:h-[90dvh] overflow-hidden flex flex-col gap-3">
        <DialogHeader className="shrink-0 space-y-3 border-b pb-4 text-left">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
            <div className="min-w-0 space-y-1">
              <DialogTitle>{readOnly ? "Payroll Details" : "Payroll Validation"}</DialogTitle>
              <p className="break-words text-sm text-muted-foreground">{slip.slipNo} · {slip.beneficiaryName}</p>
              <StatusBadge s={slip.status} />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 xl:min-w-[600px]">
              <SummaryAmount label="Gross Income" value={formatPayrollAmount(slip.grossAmountExact, slip.grossAmount)} />
              <SummaryAmount label="Total Deductions" value={formatPayrollAmount(slip.totalDeductionsExact, slip.totalDeductions)} />
              <SummaryAmount label="Net Income" value={formatPayrollAmount(slip.netAmountExact, slip.netAmount)} netSummary />
            </div>
          </div>
        </DialogHeader>

        <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-hidden lg:grid-cols-[230px_minmax(0,1fr)] lg:grid-rows-1">
          <nav aria-label="Payroll review sections" className="min-w-0 lg:min-h-0 lg:max-h-full lg:overflow-y-auto">
            <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
              {FINANCE_REVIEW_SECTIONS.map((section, index) => {
                const selected = section.id === activeSection;
                const areaCount = decision === "Not Matched"
                  ? FINANCE_ASSESSMENT_AREAS.filter((area) => area.sectionId === section.id && discrepancies.some((item) => item.key === area.key)).length
                  : 0;
                return (
                  <button
                    key={section.id}
                    id={`finance-review-tab-${section.id}`}
                    type="button"
                    aria-current={selected ? "step" : undefined}
                    onClick={() => setActiveSection(section.id)}
                    onKeyDown={(event) => handleSectionKeyDown(event, index)}
                    className={`flex min-h-10 shrink-0 items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors lg:w-full ${selected ? "border-emerald-200 bg-emerald-50 font-medium text-emerald-900" : "border-transparent bg-white text-slate-700 hover:bg-slate-50"}`}
                  >
                    <span>{String.fromCharCode(65 + index)}. {section.label}</span>
                    {areaCount > 0 && <Badge className="h-5 min-w-5 justify-center bg-red-100 px-1 text-red-800">{areaCount}</Badge>}
                  </button>
                );
              })}
            </div>
          </nav>

          <main id="finance-review-panel" aria-label="Payroll details" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
            <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] pb-3 pr-1">
              {/* Section A */}
          {activeSection === "beneficiary" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="A. Payroll Overview">
              <h2 className="text-base font-semibold text-slate-900">Payroll Overview</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Beneficiary Name" value={slip.beneficiaryName || "—"} />
                <Field label="Beneficiary ID" value={slip.beneficiaryCode || slip.beneficiaryId || "—"} />
                <Field label="Payroll Period" value={slip.payrollPeriod || "—"} />
                <Field label={productionDateSummary.label} value={productionDateValue} />
                <Field label="Prepared By" value={slip.preparedBy || "—"} />
                <Field label="Date Submitted" value={slip.dateSubmitted || "—"} />
              </div>
            </section>
          )}

          {/* Section B */}
          {activeSection === "production" && (
            <FinanceProductionRecordsSection
              sourceRecords={slip.productionSourceDetails}
              classATotal={slip.productionSource.classA}
              classBTotal={slip.productionSource.classB}
              specialProductTotal={slip.productionSource.special}
              totalProduction={productionTotal}
              productionCheckLabel={productionCheckLabel}
              productionCheckClass={productionCheckClass}
              reconciliationStatus={slip.productionReconciliationStatus}
              reconciliationMessage={slip.productionReconciliationMessage}
              hasLinkedProductionReference={slip.productionRecordId !== "N/A"}
            />
          )}
          {/* Section C */}
          {activeSection === "earnings" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="C. Earnings Computation">
              <h2 className="text-base font-semibold text-slate-900">Section C — Earnings Verification</h2>
              <div className="space-y-3">
            {isManagerPriced ? (
              slip.pricingSources.length > 0 ? (
                <PayrollPricingSnapshotDetails
                  sources={slip.pricingSources}
                  exactGross={slip.financialReconciliation.exactGrossAmount}
                  roundingAdjustment={slip.financialReconciliation.grossRoundingAdjustment}
                  gross={slip.grossAmountExact}
                  ruleId={slip.pricingCalculationRuleId}
                  presentation="finance"
                />
              ) : (
                <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">Saved per-harvest pricing snapshots are unavailable. Finance validation is blocked until the saved source data can be reconciled.</p>
              )
            ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Classification</TableHead>
                  <TableHead className="text-right">Boxes</TableHead>
                  <TableHead className="text-right">Price/Box</TableHead>
                  <TableHead className="text-right">Subtotal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {c.hasSevenRates ? ([
                  ["class_a_big_hands", "Class A — Big Hands"], ["class_a_small_hands", "Class A — Small Hands"], ["class_a_cps", "Class A — CPs"],
                  ["class_b_big_hands", "Class B — Big Hands"], ["class_b_small_hands", "Class B — Small Hands"], ["class_b_cps", "Class B — CPs"],
                ] as const).map(([key, label]) => (
                  <TableRow key={key}><TableCell>{label}</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.categoryQuantities[key])}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, slip.categoryRates[key] ?? 0)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.categorySubtotals[key])}</TableCell></TableRow>
                )) : <TableRow><TableCell colSpan={4} className="text-amber-700">Legacy three-rate record — rates shown from saved historical fields; correct and resubmit before validation.</TableCell></TableRow>}
                {c.hasSevenRates && <TableRow><TableCell>Class A Total</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.classA)}</TableCell><TableCell /><TableCell className="text-right">{formatPayrollAmount(null, c.subA)}</TableCell></TableRow>}
                {c.hasSevenRates && <TableRow><TableCell>Class B Total</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.classB)}</TableCell><TableCell /><TableCell className="text-right">{formatPayrollAmount(null, c.subB)}</TableCell></TableRow>}
                {!c.hasSevenRates && <><TableRow><TableCell>Class A</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.classA)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.priceA)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.subA)}</TableCell></TableRow><TableRow><TableCell>Class B</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.classB)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.priceB)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.subB)}</TableCell></TableRow></>}
                <TableRow><TableCell>Special Product</TableCell><TableCell className="text-right">{formatPayrollQuantity(slip.special)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.priceSpecial)}</TableCell><TableCell className="text-right">{formatPayrollAmount(null, c.subSpecial)}</TableCell></TableRow>
                <TableRow className="border-t-2">
                  <TableCell colSpan={3}><strong>Gross Income</strong></TableCell>
                  <TableCell className="text-right"><strong className="text-emerald-700">{formatPayrollAmount(null, c.gross)}</strong></TableCell>
                  
                </TableRow>
              </TableBody>
            </Table>
            )}
                        </div>
            </section>
          )}

          {/* Section D */}
          {activeSection === "credits" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="D. Material Credit Deductions">
              <h2 className="text-base font-semibold text-slate-900">Section D — Material Credit Deductions Verification</h2>
              <div className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date Released</TableHead><TableHead>Material</TableHead>
                  <TableHead className="text-right">Quantity</TableHead><TableHead className="text-right">Unit Price</TableHead>
                  <TableHead className="text-right">Total</TableHead><TableHead>Credit Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {slip.materialCredits.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="text-muted-foreground text-center">No material credit deductions.</TableCell></TableRow>
                )}
                {slip.materialCredits.map((m, i) => (
                  <TableRow key={i}>
                    <TableCell>{m.date}</TableCell>
                    <TableCell>{m.material}</TableCell>
                    <TableCell className="text-right">{formatPayrollQuantity(m.qty)} {m.unit}</TableCell>
                    <TableCell className="text-right">{formatPayrollCurrencyAmount(m.unitPrice, "PHP")}</TableCell>
                    <TableCell className="text-right text-red-600">−{formatPayrollCurrencyAmount(m.qty * m.unitPrice, "PHP")}</TableCell>
                    <TableCell><Badge className="bg-amber-100 text-amber-800">{m.status}</Badge></TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t-2">
                  <TableCell colSpan={4}><strong>Material Credit Subtotal</strong></TableCell>
                  <TableCell className="text-right"><strong className="text-red-600">−{formatPayrollCurrencyAmount(c.matTotal, "PHP")}</strong></TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
                        </div>
            </section>
          )}

          {/* Section E */}
          {activeSection === "labor" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="E. Labor Cost">
              <h2 className="text-base font-semibold text-slate-900">Section E — Labor Cost Verification</h2>
              <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              <Field label="Labor Cost Description" value={slip.laborDescription} />
              <Field label="Labor Cost Amount" value={formatPayrollCurrencyAmount(slip.laborAmount, "PHP")} />
              <Field label="Remarks" value={slip.laborRemarks || "—"} />
              <Field label="Encoded By" value={slip.laborEncodedBy} />
              <Field label="Date Encoded" value={slip.laborDateEncoded} />
            </div>
                        </div>
            </section>
          )}

          {/* Section F */}
          {activeSection === "other-deductions" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="F. Other Authorized Deductions">
              <h2 className="text-base font-semibold text-slate-900">Section F — Other Authorized Deductions</h2>
              <div className="space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Deduction Type</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {slip.otherDeductions.length === 0 && (
                  <TableRow><TableCell colSpan={2} className="text-muted-foreground text-center">No other authorized deductions.</TableCell></TableRow>
                )}
                {slip.otherDeductions.map((d, i) => (
                  <TableRow key={i}>
                    <TableCell>{d.type}</TableCell>
                    <TableCell className="text-right text-red-600">−{formatPayrollCurrencyAmount(d.amount, "PHP")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
                        </div>
            </section>
          )}

          {/* Section G */}
          {activeSection === "summary" && (
            <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label="G. Payroll Summary">
              <h2 className="text-base font-semibold text-slate-900">Section G — Payroll Summary</h2>
              <div className="space-y-3">
            <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <div className={`font-semibold ${slip.financialReconciliation.status === "matched" ? "text-emerald-700" : "text-red-700"}`}>System Check: {slip.financialReconciliation.status === "matched" ? "Matched" : "Mismatch Detected"} — Financial Reconciliation</div>
              <div>{slip.financialReconciliation.message}</div>
              {slip.financialReconciliation.errors.length > 0 && (
                <ul className="mt-1 list-disc pl-5">{slip.financialReconciliation.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>
              )}
            </div>
            <Table>
              <TableBody>
                <TableRow><TableCell>Gross Income</TableCell><TableCell className="text-right">{formatPayrollAmount(slip.grossAmountExact, c.gross)}</TableCell></TableRow>
                <TableRow><TableCell>Independently Recalculated Gross</TableCell><TableCell className="text-right">{formatPayrollAmount(slip.financialReconciliation.calculatedGrossAmountExact, slip.financialReconciliation.calculatedGrossAmount)}</TableCell></TableRow>
                <TableRow><TableCell>Material Credit Deductions</TableCell><TableCell className="text-right text-red-600">−{formatPayrollAmount(slip.creditDeductionExact, c.matTotal)}</TableCell></TableRow>
                <TableRow><TableCell>Current Outstanding Credit Balance</TableCell><TableCell className="text-right">{formatPayrollAmount(slip.financialReconciliation.outstandingCreditBalanceExact, slip.financialReconciliation.outstandingCreditBalance)}</TableCell></TableRow>
                <TableRow><TableCell>Labor Cost</TableCell><TableCell className="text-right text-red-600">−{formatPayrollAmount(slip.laborAmountExact, slip.laborAmount)}</TableCell></TableRow>
                <TableRow><TableCell>Previous Unpaid Balance</TableCell><TableCell className="text-right text-red-600">−{formatPayrollAmount(slip.previousBalanceExact, slip.prevBalance)}</TableCell></TableRow>
                <TableRow><TableCell>Other Authorized Deductions</TableCell><TableCell className="text-right text-red-600">−{formatPayrollAmount(slip.otherDeductionsExact, c.otherTotal)}</TableCell></TableRow>
                {slip.otherDeductions.map((d, i) => (
                  <TableRow key={`${d.type}-${i}`} className="text-sm">
                    <TableCell className="pl-8 text-muted-foreground">{d.type}</TableCell>
                    <TableCell className="text-right text-red-600">−{formatPayrollCurrencyAmount(d.amount, "PHP")}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="border-t-2"><TableCell><strong>Total Deductions</strong></TableCell><TableCell className="text-right"><strong className="text-red-600">−{formatPayrollAmount(slip.totalDeductionsExact, c.totalDed)}</strong></TableCell></TableRow>
                <TableRow><TableCell>Independently Recalculated Deductions</TableCell><TableCell className="text-right">−{formatPayrollAmount(slip.financialReconciliation.calculatedTotalDeductionsExact, slip.financialReconciliation.calculatedTotalDeductions)}</TableCell></TableRow>
                <TableRow className={getNetSummaryToneClasses(formatPayrollAmount(slip.netAmountExact, c.net)).container}><TableCell><strong className={getNetSummaryToneClasses(formatPayrollAmount(slip.netAmountExact, c.net)).text}>Net Income</strong></TableCell><TableCell className="text-right"><strong className={getNetSummaryToneClasses(formatPayrollAmount(slip.netAmountExact, c.net)).text}>{formatPayrollAmount(slip.netAmountExact, c.net)}</strong></TableCell></TableRow>
                <TableRow><TableCell>Independently Recalculated Net Income</TableCell><TableCell className="text-right">{formatPayrollAmount(slip.financialReconciliation.calculatedNetAmountExact, slip.financialReconciliation.calculatedNetAmount)}</TableCell></TableRow>
              </TableBody>
            </Table>
                        </div>
            </section>
          )}

            {slip.returnReason && (slip.status === "Returned for Correction" || (slip.status === "Submitted to Finance" && slip.returnReason.category === "Manager Review")) && (
              <div className={`rounded-md border p-3 text-sm ${slip.returnReason.category === "Manager Review" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-red-200 bg-red-50 text-red-800"}`}>
                <div><strong>{slip.returnReason.category === "Manager Review" ? "Returned by Manager for Finance Review" : "Returned for Correction"}</strong>{slip.returnReason.category === "Manager Review" ? null : ` — ${slip.returnReason.category}`}</div>
                <div className="text-xs">{slip.returnReason.reason}</div>
                {slip.returnReason.remarks && <div className="mt-1 text-xs">Remarks: {slip.returnReason.remarks}</div>}
                <div className="mt-1 text-xs text-muted-foreground">Returned by {slip.returnReason.returnedBy} on {slip.returnReason.dateReturned}</div>
              </div>
            )}
            {!readOnly && (
              <section aria-labelledby="finance-overall-assessment-title" className="mx-auto w-full max-w-4xl space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
                <div>
                  <h2 id="finance-overall-assessment-title" className="font-semibold text-slate-900">Final Validation Assessment</h2>
                  <p className="text-sm text-muted-foreground">Choose one overall result after reviewing the payroll sections.</p>
                </div>
                <div role="radiogroup" aria-label="Overall payroll assessment" className="grid gap-2 sm:grid-cols-2">
                  <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${decision === "Matched" ? "border-emerald-500 bg-emerald-50" : "border-slate-200"} ${!financeCanAct ? "cursor-not-allowed opacity-60" : ""}`}>
                    <input type="radio" name="finance-overall-result" value="Matched" checked={decision === "Matched"} disabled={!financeCanAct || returning || validating} onChange={() => selectAssessmentDecision("Matched")} className="mt-1 accent-emerald-600" />
                    <span><span className="block font-medium text-slate-900">Matched</span><span className="block text-sm text-muted-foreground">Payroll details verified.</span></span>
                  </label>
                  <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${decision === "Not Matched" ? "border-red-300 bg-red-50" : "border-slate-200"} ${!financeCanAct ? "cursor-not-allowed opacity-60" : ""}`}>
                    <input type="radio" name="finance-overall-result" value="Not Matched" checked={decision === "Not Matched"} disabled={!financeCanAct || returning || validating} onChange={() => selectAssessmentDecision("Not Matched")} className="mt-1 accent-red-600" />
                    <span><span className="block font-medium text-slate-900">Not Matched</span><span className="block text-sm text-muted-foreground">List the correction areas and explain what needs to be corrected.</span></span>
                  </label>
                </div>

                {decision === "Not Matched" && (
                  <div className="space-y-3 border-t pt-3">
                    <div>
                      <h3 className="text-sm font-semibold">Correction Areas</h3>
                      <p className="text-xs text-muted-foreground">Identify each area that needs correction and explain the issue.</p>
                    </div>
                    <div className="space-y-4">
                      {discrepancies.map((discrepancy, index) => {
                        const area = FINANCE_ASSESSMENT_AREAS.find((item) => item.key === discrepancy.key);
                        const areaFieldId = `finance-discrepancy-area-${index}`;
                        const reasonFieldId = `finance-discrepancy-reason-${index}`;
                        const areaMissing = showAssessmentErrors && !area;
                        const reasonMissing = showAssessmentErrors && !!area && !discrepancy.reason.trim();
                        const productionSources = slip.productionSourceDetails.filter((source): source is FinanceProductionSourceDetail & { sourceTable: FinanceProductionSourceTarget["source_table"]; id: number } => (
                          (source.sourceTable === "production_records" || source.sourceTable === "production_box_records")
                          && typeof source.id === "number"
                          && Number.isSafeInteger(source.id)
                          && (source.id ?? 0) > 0
                        ));
                        const selectedSourceIds = new Set((discrepancy.sourceRecords ?? []).map((source) => `${source.source_table}:${source.source_record_id}`));
                        const sourceMissing = showAssessmentErrors && discrepancy.key === "production" && (discrepancy.sourceRecords?.length ?? 0) === 0;
                        const availableAreas = FINANCE_ASSESSMENT_AREAS.filter((option) => (
                          option.key === discrepancy.key
                          || !discrepancies.some((selected, selectedIndex) => selectedIndex !== index && selected.key === option.key)
                        ));
                        return (
                          <div key={index} className="space-y-4 rounded-md border border-slate-200 bg-white p-4" aria-labelledby={`finance-discrepancy-heading-${index}`}>
                            <h4 id={`finance-discrepancy-heading-${index}`} className="text-sm font-semibold text-slate-900">Correction Details {index + 1}</h4>
                            <div className="max-w-3xl space-y-4">
                              <div className="space-y-2">
                                <Label htmlFor={areaFieldId}>Correction Area <span className="text-red-600">*</span></Label>
                                <Select value={discrepancy.key} onValueChange={(value) => updateDiscrepancyArea(index, value as FinanceAssessmentKey)} disabled={!financeCanAct || returning || validating}>
                                  <SelectTrigger id={areaFieldId} className="w-full" aria-invalid={areaMissing}>
                                    <SelectValue placeholder="Select an area to correct" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {availableAreas.map((option) => <SelectItem key={option.key} value={option.key}>{option.label}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                                {areaMissing && <p className="text-xs text-red-700">Select an area to correct.</p>}
                              </div>
                              <div className="space-y-2">
                                <Label htmlFor={reasonFieldId}>Correction Remarks <span className="text-red-600">*</span></Label>
                                <Textarea id={reasonFieldId} rows={5} className="min-h-32 resize-y" value={discrepancy.reason} disabled={!financeCanAct || !area || returning || validating} aria-invalid={reasonMissing} onChange={(event) => updateDiscrepancyReason(index, event.target.value)} placeholder="Describe what is incorrect and what Payroll Personnel needs to correct." />
                                {reasonMissing && <p className="text-xs text-red-700">Enter correction remarks for this area.</p>}
                              </div>
                              {discrepancy.key === "production" && (
                                <fieldset className="space-y-2" disabled={!financeCanAct || returning || validating}>
                                  <legend className="text-sm font-medium">Production records to correct <span className="text-red-600">*</span></legend>
                                  {productionSources.length === 0 ? (
                                    <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No allocated production records are available to target.</p>
                                  ) : (
                                    <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border border-slate-200 p-3">
                                      {productionSources.map((source) => {
                                        const target: FinanceProductionSourceTarget = {
                                          source_table: source.sourceTable,
                                          source_record_id: source.id,
                                        };
                                        const identity = `${target.source_table}:${target.source_record_id}`;
                                        return (
                                          <label key={identity} className="flex cursor-pointer items-start gap-2 text-sm">
                                            <input
                                              type="checkbox"
                                              className="mt-1 accent-emerald-600"
                                              checked={selectedSourceIds.has(identity)}
                                              onChange={(event) => updateDiscrepancySources(index, target, event.target.checked)}
                                            />
                                            <span>
                                              <span className="block font-medium">{source.recordNo || `${source.sourceTable} #${source.id}`}</span>
                                              <span className="block text-xs text-muted-foreground">{source.productionDate || "Production date unavailable"}</span>
                                            </span>
                                          </label>
                                        );
                                      })}
                                    </div>
                                  )}
                                  {sourceMissing && <p className="text-xs text-red-700">Select at least one production record to correct.</p>}
                                </fieldset>
                              )}
                            </div>
                            <div className="flex flex-wrap justify-end gap-2">
                              <Button type="button" variant="outline" size="sm" disabled={!area || returning || validating} onClick={() => area && setActiveSection(area.sectionId)}>Review section</Button>
                              <Button type="button" variant="ghost" size="sm" disabled={!financeCanAct || returning || validating} onClick={() => removeDiscrepancy(index)}>Remove correction</Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <Button type="button" variant="outline" size="sm" disabled={!financeCanAct || returning || validating || discrepancies.length >= FINANCE_ASSESSMENT_AREAS.length} onClick={addDiscrepancy}>
                      <Plus className="mr-1 h-4 w-4" />Add Correction
                    </Button>

                    <div className="rounded-md bg-slate-50 p-3">
                      <div className="text-sm font-medium">Required Corrections</div>
                      {discrepancies.length === 0 ? <p className="mt-1 text-sm text-muted-foreground">No correction areas selected.</p> : (
                        <ul className="mt-1 space-y-1 text-sm">
                          {discrepancies.map((discrepancy, index) => {
                            const area = FINANCE_ASSESSMENT_AREAS.find((item) => item.key === discrepancy.key);
                            return <li key={index}><span className="font-medium">{area?.label ?? "Choose a correction area"}:</span> {discrepancy.reason.trim() || "Remarks required"}</li>;
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                )}

                {showAssessmentErrors && assessmentIssue && decision !== "Not Matched" && <p role="alert" className="text-sm text-red-700">{assessmentIssue}</p>}
                {financeCanAct && !independentChecksMatched && <p className="text-sm text-red-700">Independent production and financial checks must match before this payroll can be validated. Return it for correction if source data is incomplete or inconsistent.</p>}
              </section>
            )}
            </div>
          </main>
        </div>

        {readOnly ? (
          <div className="z-10 flex shrink-0 justify-end border-t bg-white/95 py-3 backdrop-blur">
            <Button variant="outline" onClick={closeAndReset}>Close</Button>
          </div>
        ) : (
          <div className="z-10 flex shrink-0 flex-col gap-3 border-t bg-white/95 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-muted-foreground">{decision ? `${decision} assessment` : "Assessment required"}{decision === "Not Matched" ? ` · ${discrepancies.length} correction area${discrepancies.length === 1 ? "" : "s"}` : ""}</div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={returning || validating} onClick={() => toast.success("Slip sent to printer")}><Printer className="mr-1 h-4 w-4" />Print</Button>
              <Button variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" disabled={!financeCanAct || decision !== "Not Matched" || discrepancies.length === 0 || assessmentIssue !== null || returning || validating} onClick={openReturnConfirmation}>
                {returning ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1 h-4 w-4" />}Return for Correction
              </Button>
              <Button className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50" disabled={!financeCanAct || decision !== "Matched" || discrepancies.length > 0 || assessmentIssue !== null || !independentChecksMatched || validating || returning} onClick={submitValidation}>
                {validating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1 h-4 w-4" />}Validate Payroll
              </Button>
              <Button variant="outline" disabled={returning || validating} onClick={closeAndReset}>Cancel</Button>
            </div>
          </div>
        )}

        {!readOnly && <Dialog open={showReturn} onOpenChange={(open) => !open && !returning && setShowReturn(false)}>
          <DialogContent className="!max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:!max-w-[640px]">
            <DialogHeader><DialogTitle>Confirm Return for Correction — {slip.slipNo}</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">The payroll will be returned with these correction details:</p>
              <ul className="space-y-2 rounded-md bg-slate-50 p-3 text-sm">
                {discrepancies.map((discrepancy) => {
                  const area = FINANCE_ASSESSMENT_AREAS.find((item) => item.key === discrepancy.key);
                  return <li key={discrepancy.key}><span className="font-medium">{area?.label ?? discrepancy.key}:</span> {discrepancy.reason.trim()}</li>;
                })}
              </ul>
              <div className="space-y-1">
                <Label htmlFor="finance-return-remarks">Additional instructions (optional)</Label>
                <Textarea id="finance-return-remarks" value={retRemarks} disabled={returning} onChange={(event) => setRetRemarks(event.target.value)} placeholder="Optional additional instructions." />
              </div>
              <div className="flex flex-col-reverse gap-2 border-t pt-2 sm:flex-row sm:justify-end [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" disabled={returning} onClick={() => setShowReturn(false)}>Cancel</Button>
                <Button className="bg-red-600 hover:bg-red-700" disabled={returning || validating} onClick={submitReturn}>
                  {returning ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1 h-4 w-4" />}Confirm Return
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>}

        {!readOnly && <Dialog open={showDiscardCorrections} onOpenChange={(open) => !open && setShowDiscardCorrections(false)}>
          <DialogContent className="p-5 sm:max-w-lg sm:p-6">
            <DialogHeader className="space-y-2">
              <DialogTitle className="flex items-center gap-2">
                <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-600" />
                <span>Discard correction details?</span>
              </DialogTitle>
              <DialogDescription>
                Switching to Matched will clear the unsaved correction areas, remarks, and selected production records for this review.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
              <Button variant="outline" className="h-10 w-full whitespace-nowrap sm:w-auto" onClick={() => setShowDiscardCorrections(false)}>Keep Corrections</Button>
              <Button className="h-10 w-full whitespace-nowrap bg-emerald-600 hover:bg-emerald-700 sm:w-auto" onClick={confirmMatchedAssessment}>Discard &amp; Confirm</Button>
            </div>
          </DialogContent>
        </Dialog>}
      </DialogContent>
    </Dialog>
  );
}

function SummaryAmount({ label, value, netSummary = false }: { label: string; value: string; netSummary?: boolean }) {
  const tone = netSummary ? getNetSummaryToneClasses(value) : null;

  return (
    <div className={`min-w-0 rounded-md border border-slate-200 px-3 py-2 ${tone?.container ?? "bg-slate-50"}`}>
      <div className={`text-xs ${tone?.text ?? "text-muted-foreground"}`}>{label}</div>
      <div className={`truncate text-sm font-semibold ${tone?.text ?? `text-slate-900 ${getNegativeNumericTextClass(value)}`}`} title={value}>{value}</div>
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

function canGenerateReports(role: User["role"]) {
  return role === "manager_admin" || role === "finance_officer";
}

function Reports({ user, slips, activities }: { user: User; slips: FoSlip[]; activities: ValidationActivity[] }) {
  const [generatedReport, setGeneratedReport] = useState<ReportDefinition | null>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [reportTypeFilter, setReportTypeFilter] = useState("all");
  const [reportSort, setReportSort] = useState("newest");
  const allowReportGeneration = canGenerateReports(user.role);
  const validatedCount = slips.filter((slip) => isFinanceValidated(slip.status)).length;
  const returnedCount = slips.filter((slip) => slip.status === "Returned for Correction").length;
  const pendingManagerCount = slips.filter((slip) => slip.status === "Pending Manager Approval").length;
  const materialCreditTotal = slips.reduce((sum, slip) => sum + compute(slip).matTotal, 0);
  const laborCostTotal = slips.reduce((sum, slip) => sum + slip.laborAmount, 0);
  const validatedAmount = slips.filter((slip) => isFinanceValidated(slip.status)).reduce((sum, slip) => sum + compute(slip).net, 0);
  const returnedActivities = activities.filter((activity) => activity.action === "Returned").length;

  const reports: ReportDefinition[] = [
    {
      name: "Validated Payroll Register",
      type: "Validated Payroll",
      date: latestFinanceDate(slips.filter((slip) => isFinanceValidated(slip.status)), ["dateSubmitted", "harvestDate"]),
      desc: `${validatedCount} payroll slips validated by Finance.`,
      metric: formatPayrollCurrencyAmount(validatedAmount, "PHP"),
      columns: ["Slip No.", "Beneficiary", "Period", "Net Income", "Status"],
      rows: slips.filter((slip) => isFinanceValidated(slip.status)).map((slip) => [slip.slipNo, slip.beneficiaryName, slip.payrollPeriod, money(compute(slip).net), slip.status]),
    },
    {
      name: "Returned Payroll Register",
      type: "Returned Payroll",
      date: latestFinanceDate(slips.filter((slip) => slip.status === "Returned for Correction"), ["dateSubmitted", "harvestDate"]),
      desc: `${returnedCount} slips currently returned for correction.`,
      metric: `${returnedActivities} return actions`,
      columns: ["Slip No.", "Beneficiary", "Category", "Reason", "Date Returned"],
      rows: slips.filter((slip) => slip.status === "Returned for Correction").map((slip) => [slip.slipNo, slip.beneficiaryName, slip.returnReason?.category ?? "Correction", slip.returnReason?.reason ?? "Returned for correction", slip.returnReason?.dateReturned ?? "-"]),
    },
    {
      name: "Validation Turnaround",
      type: "Validation Activity",
      date: latestFinanceDate(activities, ["timestamp"]),
      desc: "Average time from submission to validation.",
      metric: `${activities.length} activities`,
      columns: ["Slip No.", "Action", "Account", "Timestamp", "Remarks"],
      rows: activities.map((activity) => [activity.slipNo, activity.action, activity.account, activity.timestamp, activity.remarks]),
    },
    {
      name: "Material Credit Audit",
      type: "Material Credit",
      date: latestFinanceDate(slips, ["dateSubmitted", "harvestDate"]),
      desc: "Material credits charged in validated payrolls.",
      metric: formatPayrollCurrencyAmount(materialCreditTotal, "PHP"),
      columns: ["Slip No.", "Beneficiary", "Material", "Amount", "Status"],
      rows: slips.flatMap((slip) => {
        const c = compute(slip);
        if (slip.materialCredits.length === 0 && c.matTotal <= 0) return [];
        return slip.materialCredits.length
          ? slip.materialCredits.map((credit) => [slip.slipNo, slip.beneficiaryName, credit.material, money(credit.qty * credit.unitPrice), credit.status])
          : [[slip.slipNo, slip.beneficiaryName, "Material credit deduction", money(c.matTotal), "Recorded"]];
      }),
    },
    {
      name: "Labor Cost Audit",
      type: "Labor Cost",
      date: latestFinanceDate(slips.filter((slip) => slip.laborAmount > 0), ["laborDateEncoded", "dateSubmitted", "harvestDate"]),
      desc: "Labor cost amounts across validated payrolls.",
      metric: formatPayrollCurrencyAmount(laborCostTotal, "PHP"),
      columns: ["Slip No.", "Beneficiary", "Description", "Amount", "Encoded By"],
      rows: slips.filter((slip) => slip.laborAmount > 0).map((slip) => [slip.slipNo, slip.beneficiaryName, slip.laborDescription, money(slip.laborAmount), slip.laborEncodedBy || "-"]),
    },
    {
      name: "Approval Pipeline Status",
      type: "Approval Pipeline",
      date: latestFinanceDate(slips.filter((slip) => slip.status === "Pending Manager Approval"), ["dateSubmitted", "harvestDate"]),
      desc: "Slips awaiting Manager approval.",
      metric: `${pendingManagerCount} pending`,
      columns: ["Slip No.", "Beneficiary", "Period", "Net Income", "Status"],
      rows: slips.filter((slip) => slip.status === "Pending Manager Approval").map((slip) => [slip.slipNo, slip.beneficiaryName, slip.payrollPeriod, money(compute(slip).net), slip.status]),
    },
  ];
  const reportTypes = Array.from(new Set(reports.map((report) => report.type)));
  const filteredReports = reports
    .filter((report) => reportTypeFilter === "all" || report.type === reportTypeFilter)
    .filter((report) => !dateFrom || !report.date || report.date >= dateFrom)
    .filter((report) => !dateTo || !report.date || report.date <= dateTo)
    .sort((a, b) => sortFinanceReports(a, b, reportSort));

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
        <h1 className="flex items-center gap-2"><FileBarChart2 className="h-6 w-6 text-emerald-700" />Validation Reports</h1>
        <p className="text-muted-foreground">Filter reports by type and date range before previewing or downloading.</p>
        </div>
        <NotificationBellSlot />
      </div>
      {!allowReportGeneration && (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="flex items-start gap-3 p-4 text-sm text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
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
                <TableHead>Summary</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredReports.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground">No reports match the selected filters.</TableCell>
                </TableRow>
              ) : filteredReports.map((report) => (
                <TableRow key={report.name}>
                  <TableCell>
                    <div className="font-medium">{report.name}</div>
                    <div className="text-xs text-muted-foreground">{report.desc}</div>
                  </TableCell>
                  <TableCell><Badge variant="outline">{report.type}</Badge></TableCell>
                  <TableCell>{formatFinanceReportDate(report.date)}</TableCell>
                  <TableCell className="text-right">{report.rows.length}</TableCell>
                  <TableCell className="font-medium text-emerald-700">{report.metric}</TableCell>
                  <TableCell>
                    <Button size="sm" variant="outline" disabled={!allowReportGeneration} onClick={() => allowReportGeneration && setGeneratedReport(report)}>
                      View Report
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <GeneratedReportDialog report={generatedReport} canGenerate={allowReportGeneration} onClose={() => setGeneratedReport(null)} />
    </div>
  );
}

interface ReportDefinition {
  name: string;
  type: string;
  date: string;
  desc: string;
  metric: string;
  columns: string[];
  rows: string[][];
}

function latestFinanceDate(records: any[], keys: string[]) {
  const dates = records
    .flatMap((record) => keys.map((key) => financeDateKey(record?.[key])))
    .filter(Boolean)
    .sort();
  return dates.at(-1) ?? "";
}

function financeDateKey(value: unknown) {
  const raw = String(value ?? "");
  const iso = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return "";
  return new Date(parsed).toISOString().slice(0, 10);
}

function sortFinanceReports<T extends { name: string; type: string; date: string }>(a: T, b: T, sort: string) {
  if (sort === "oldest") return (a.date || "9999-12-31").localeCompare(b.date || "9999-12-31");
  if (sort === "name") return a.name.localeCompare(b.name);
  if (sort === "type") return a.type.localeCompare(b.type) || a.name.localeCompare(b.name);
  return (b.date || "0000-00-00").localeCompare(a.date || "0000-00-00");
}

function formatFinanceReportDate(date: string) {
  return date ? formatSystemDate(date) : "-";
}

function GeneratedReportDialog({ report, canGenerate, onClose }: { report: ReportDefinition | null; canGenerate: boolean; onClose: () => void }) {
  return (
    <Dialog open={!!report} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="!h-[100dvh] !max-h-[100dvh] !w-screen !max-w-none overflow-hidden rounded-none p-0 sm:!max-w-none">
        {report && (
          <>
            <DialogHeader className="border-b px-4 py-3 sm:px-6 sm:py-4">
              <DialogTitle className="flex items-center gap-2 text-emerald-700">
                <FileBarChart2 className="h-5 w-5" />{report.name}
              </DialogTitle>
            </DialogHeader>
            <div className="flex h-[calc(100dvh-73px)] flex-col overflow-hidden px-4 py-4 sm:px-6">
            <div className="flex min-h-0 flex-1 flex-col space-y-4">
              <div className="grid gap-3 rounded-md border bg-slate-50 p-3 text-sm md:grid-cols-3">
                <Field label="Generated At" value={currentSystemDateTime()} />
                <Field label="Summary" value={report.metric} />
                <Field label="Record Count" value={String(report.rows.length)} />
              </div>
              <p className="text-sm text-muted-foreground">{report.desc}</p>
              <FinanceReportPdfPreview report={report} />
              <div className="-mx-4 flex flex-col-reverse gap-2 border-t bg-white px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6 [&>button]:w-full sm:[&>button]:w-auto">
                <Button variant="outline" className="sm:min-w-24" disabled={!canGenerate} onClick={() => canGenerate && printReport(report)}>
                  <Printer className="mr-1.5 h-4 w-4" />Print
                </Button>
                <Button variant="outline" className="sm:min-w-28" disabled={!canGenerate} onClick={() => canGenerate && downloadReportPdf(report)}>
                  Download PDF
                </Button>
                <Button className="bg-emerald-600 hover:bg-emerald-700 sm:min-w-24" onClick={onClose}>Close</Button>
              </div>
            </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function money(value: number) {
  return formatPayrollCurrencyAmount(value, "PHP");
}

function FinanceReportPdfPreview({ report }: { report: ReportDefinition }) {
  const [previewUrl, setPreviewUrl] = useState("");

  useEffect(() => {
    const doc = buildFinanceReportPdf(report);
    const url = URL.createObjectURL(doc.output("blob"));
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [report]);

  return (
    <div className="min-h-0 flex-1 overflow-hidden rounded-md border bg-slate-100">
      {previewUrl ? (
        <iframe
          title={`${report.name} PDF Preview`}
          src={`${previewUrl}#toolbar=1&navpanes=0&zoom=page-width`}
          className="h-full w-full bg-white"
        />
      ) : (
        <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">Preparing PDF preview...</div>
      )}
    </div>
  );
}

function buildFinanceReportPdf(report: ReportDefinition) {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 36;
  const generatedAt = currentSystemDateTime();

  doc.setTextColor(4, 120, 87);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(report.name, margin, 42);

  doc.setDrawColor(5, 150, 105);
  doc.setLineWidth(1.5);
  doc.line(margin, 56, pageWidth - margin, 56);

  doc.setTextColor(71, 85, 105);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(doc.splitTextToSize(report.desc, pageWidth - (margin * 2)), margin, 76);

  const metaTop = 98;
  const gap = 10;
  const boxWidth = (pageWidth - (margin * 2) - (gap * 2)) / 3;
  drawFinancePdfMetaBox(doc, margin, metaTop, boxWidth, "Generated At", generatedAt);
  drawFinancePdfMetaBox(doc, margin + boxWidth + gap, metaTop, boxWidth, "Summary", report.metric);
  drawFinancePdfMetaBox(doc, margin + (boxWidth + gap) * 2, metaTop, boxWidth, "Records", String(report.rows.length));

  autoTable(doc, {
    startY: metaTop + 58,
    head: [report.columns],
    body: report.rows.length ? report.rows : [["No records available for this report.", ...Array(Math.max(0, report.columns.length - 1)).fill("")]],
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
      doc.text(`DARBCO Agri Workflow - ${report.name}`, margin, doc.internal.pageSize.getHeight() - 18);
      doc.text(`Page ${pageNumber}`, pageWidth - margin - 32, doc.internal.pageSize.getHeight() - 18);
    },
  });

  return doc;
}

function drawFinancePdfMetaBox(doc: jsPDF, x: number, y: number, width: number, label: string, value: string) {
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

function downloadReportPdf(report: ReportDefinition) {
  buildFinanceReportPdf(report).save(`${financeReportFileName(report)}.pdf`);
}

function financeReportFileName(report: ReportDefinition) {
  return report.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function printReport(report: ReportDefinition) {
  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) return;

  const tableHeaders = report.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("");
  const tableRows = report.rows.length
    ? report.rows.map((row) => `<tr>${row.map((cell) => `<td${getNumericValueTone(cell) === "negative" ? ' class="negative-value"' : ""}>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${report.columns.length}" class="empty">No records available for this report.</td></tr>`;

  printWindow.document.write(`
    <!doctype html>
    <html>
      <head>
        <title>${escapeHtml(report.name)}</title>
        <style>
          * { box-sizing: border-box; }
          body { font-family: Arial, sans-serif; color: #0f172a; margin: 28px; }
          .header { border-bottom: 2px solid #059669; padding-bottom: 12px; margin-bottom: 18px; }
          h1 { color: #047857; font-size: 22px; margin: 0 0 6px; }
          .desc { color: #475569; margin: 0; }
          .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 18px 0; }
          .box { border: 1px solid #dbe4ee; border-radius: 6px; padding: 10px; }
          .label { color: #64748b; font-size: 11px; margin-bottom: 4px; text-transform: uppercase; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { border-bottom: 1px solid #e2e8f0; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f8fafc; font-weight: 700; }
          .negative-value { color: #b91c1c; }
          .empty { text-align: center; color: #64748b; padding: 24px; }
          @page { margin: 18mm; }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>${escapeHtml(report.name)}</h1>
          <p class="desc">${escapeHtml(report.desc)}</p>
        </div>
        <div class="meta">
          <div class="box"><div class="label">Generated At</div><div>${escapeHtml(currentSystemDateTime())}</div></div>
          <div class="box"><div class="label">Summary</div><div class="${getNumericValueTone(report.metric) === "negative" ? "negative-value" : ""}">${escapeHtml(report.metric)}</div></div>
          <div class="box"><div class="label">Record Count</div><div>${report.rows.length}</div></div>
        </div>
        <table>
          <thead><tr>${tableHeaders}</tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
  printWindow.close();
}

function escapeHtml(value: string) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
