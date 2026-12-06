import { ChevronRight } from "lucide-react";

export type PayrollCorrectionDiscrepancy = {
  key: string;
  reason: string;
  sourceRecords?: Array<{
    sourceTable: string;
    sourceRecordId: number;
    sourceReference: string;
    status: string;
    sourceCorrectionReason?: string | null;
    correctedByName?: string | null;
  }>;
};

const discrepancyLabels: Record<string, string> = {
  beneficiary: "Beneficiary Information",
  payroll_information: "Payroll Information",
  production: "Production Record",
  classification: "Product Classification",
  prices: "Pricing Information",
  gross: "Gross Income",
  credits: "Material Credit Deductions",
  labor: "Labor Cost",
  other: "Other Deductions",
  deductions: "Total Deductions",
  net: "Net Income",
};

const sectionIds = {
  beneficiary: "payroll-correction-beneficiary-section",
  production: "payroll-correction-production-section",
  earnings: "payroll-correction-earnings-section",
  credits: "payroll-correction-credits-section",
  labor: "payroll-correction-labor-section",
  other: "payroll-correction-other-section",
  summary: "payroll-correction-summary-section",
} as const;

export function getPayrollCorrectionDiscrepancyLabel(key: string): string {
  return discrepancyLabels[key] ?? key.replace(/_/g, " ");
}

export function getPayrollCorrectionSectionId(key: string, managerUsdMode: boolean): string | null {
  switch (key) {
    case "beneficiary":
    case "payroll_information":
      return sectionIds.beneficiary;
    case "production":
    case "classification":
      return sectionIds.production;
    case "prices":
      return managerUsdMode ? sectionIds.production : sectionIds.earnings;
    case "gross":
      return managerUsdMode ? sectionIds.summary : sectionIds.earnings;
    case "credits":
      return sectionIds.credits;
    case "labor":
      return sectionIds.labor;
    case "other":
      return sectionIds.other;
    case "deductions":
    case "net":
      return sectionIds.summary;
    default:
      return null;
  }
}

export function getSourceCorrectionStatusLabel(status: string): string {
  switch (status) {
    case "awaiting_correction": return "Needs Review";
    case "source_updated": return "Source Updated · Payroll refresh required";
    case "pending_verification": return "Payroll Refreshed · Revalidation required";
    case "verified": return "Source Verified";
    default: return "Needs Review";
  }
}

function getCorrectionStatus(discrepancy: PayrollCorrectionDiscrepancy): string {
  if (discrepancy.key !== "production" || !discrepancy.sourceRecords?.length) {
    return "Needs Review";
  }

  const statuses = discrepancy.sourceRecords.map((source) => source.status);

  if (statuses.includes("awaiting_correction")) return "Awaiting Correction";
  if (statuses.includes("source_updated")) return "Source Updated · Payroll refresh required";
  if (statuses.includes("pending_verification")) return "Payroll Refreshed · Revalidation Required";
  if (statuses.includes("verified")) return "Source Verified";

  return "Needs Review";
}

function SourceCorrectionTargets({ discrepancy, showClerkNote = true }: {
  discrepancy: PayrollCorrectionDiscrepancy;
  showClerkNote?: boolean;
}) {
  if (discrepancy.key !== "production" || !discrepancy.sourceRecords?.length) return null;

  return (
    <ul className="mt-1 space-y-1 border-l border-amber-300 pl-2 text-xs text-amber-900">
      {discrepancy.sourceRecords.map((source) => (
        <li key={`${source.sourceTable}:${source.sourceRecordId}`} className="break-words">
          <span className="font-medium">{source.sourceReference}</span>
          {source.status && <span> · {getSourceCorrectionStatusLabel(source.status)}</span>}
          {showClerkNote && source.sourceCorrectionReason && <span className="block">Production Clerk note: {source.sourceCorrectionReason}</span>}
        </li>
      ))}
    </ul>
  );
}

export function PayrollCorrectionSummary({
  discrepancies,
  activeKey,
  managerUsdMode,
  onNavigate,
}: {
  discrepancies: PayrollCorrectionDiscrepancy[];
  activeKey: string | null;
  managerUsdMode: boolean;
  onNavigate: (discrepancy: PayrollCorrectionDiscrepancy) => void;
}) {
  return (
    <section aria-label="Required corrections" className="mt-2 text-amber-950">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Required Corrections</h3>
        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold" aria-live="polite">
          {discrepancies.length} {discrepancies.length === 1 ? "pending correction" : "pending corrections"}
        </span>
      </div>
      <ul className="mt-1 divide-y divide-amber-200/80">
        {discrepancies.map((discrepancy, index) => {
          const isActive = activeKey === discrepancy.key;
          const sectionId = getPayrollCorrectionSectionId(discrepancy.key, managerUsdMode);

          return (
            <li key={`${discrepancy.key}-${index}`}>
              <button
                type="button"
                aria-label={`Review ${getPayrollCorrectionDiscrepancyLabel(discrepancy.key)}`}
                aria-current={isActive ? "location" : undefined}
                disabled={!sectionId}
                onClick={() => onNavigate(discrepancy)}
                className={`flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 disabled:cursor-default disabled:opacity-70 ${isActive ? "bg-amber-100/80" : "hover:bg-amber-50/70"}`}
              >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium">{getPayrollCorrectionDiscrepancyLabel(discrepancy.key)}</span>
                  <span className="text-xs text-amber-800">{getCorrectionStatus(discrepancy)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-amber-800">
                  {sectionId ? "Review" : "Section unavailable"}
                  {sectionId && <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function PayrollCorrectionSectionNotice({
  sectionId,
  discrepancies,
  activeKey,
  managerUsdMode,
}: {
  sectionId: string;
  discrepancies: PayrollCorrectionDiscrepancy[];
  activeKey: string | null;
  managerUsdMode: boolean;
}) {
  const sectionDiscrepancies = discrepancies.filter(
    (discrepancy) => getPayrollCorrectionSectionId(discrepancy.key, managerUsdMode) === sectionId,
  );

  if (sectionDiscrepancies.length === 0) {
    return null;
  }

  return (
    <aside aria-label="Correction remarks for this section" className="mb-3 border-l-2 border-amber-400 bg-amber-50/50 px-3 py-2 text-amber-950">
      <ul className="space-y-2">
        {sectionDiscrepancies.map((discrepancy, index) => {
          const isActive = activeKey === discrepancy.key;

          return (
            <li
              key={`${discrepancy.key}-${index}`}
              aria-current={isActive ? "location" : undefined}
              className={`break-words text-xs ${isActive ? "font-medium" : ""}`}
            >
              <span className="font-semibold">{getPayrollCorrectionDiscrepancyLabel(discrepancy.key)}:</span>{" "}
              <span className="whitespace-pre-wrap break-words">{discrepancy.reason || "No correction remarks were saved for this area."}</span>
              <SourceCorrectionTargets discrepancy={discrepancy} showClerkNote={false} />
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
