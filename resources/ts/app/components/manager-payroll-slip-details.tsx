import type { ReactNode } from "react";
import {
  formatPayrollPricingAmount,
  formatPayrollQuantity,
  hasNonZeroPayrollPricingAmount,
} from "../lib/payroll-pricing-display";
import { getNetSummaryToneClasses, getNegativeNumericTextClass } from "../lib/numeric-value-display";
import {
  PAYROLL_PRICING_CATEGORIES,
  type PayrollPricingSourceSnapshot,
} from "../lib/payroll-pricing-snapshots";
import { Badge } from "./ui/badge";
import { DialogTitle } from "./ui/dialog";

export interface ManagerPayrollSlipDetailsData {
  slipNumber: string;
  beneficiaryName: string;
  beneficiaryId: string;
  payrollDate: string;
  payrollPeriod: string;
  preparedBy: string;
  validatedBy: string;
  validatedAt: string;
  validationResult: string;
  status: string;
  correctionsResolved: boolean;
  correctionHistory: Array<{
    action: string;
    actor: string;
    date: string;
    details: string;
  }>;
  pricingRuleId: string | null;
  pricingSources: PayrollPricingSourceSnapshot[];
  exactGross: string | null;
  roundingAdjustment: string | null;
  savedGross: string | null;
  savedDeductions: string | null;
  savedNet: string | null;
  categoryQuantities: Record<string, number>;
  categoryRates: Record<string, string | null>;
  classABoxes: number;
  classBBoxes: number;
  specialBoxes: number;
  classARate: string | null;
  classBRate: string | null;
  specialRate: string | null;
  laborCost: string | null;
  laborDescription?: string | null;
  laborRemarks?: string | null;
  materialCreditDeduction: string | null;
  materialCredits: Array<{
    id: number;
    material: string;
    quantity: number;
    unit: string;
    date: string;
    amount: string | null;
  }>;
  calculationApprovalOnly: boolean;
  remainingOutstandingMaterialCreditBalance: string | null;
  previousBalance: string | null;
  otherDeductions: string | null;
  otherDeductionItems: Array<{
    type: string;
    reference: string | null;
    description: string | null;
    amount: string;
  }>;
}

const CATEGORY_GROUPS = [
  {
    label: "Class A",
    keys: ["class_a_big_hands", "class_a_small_hands", "class_a_cps"],
    labels: ["Big Hands", "Small Hands", "CPs"],
  },
  {
    label: "Class B",
    keys: ["class_b_big_hands", "class_b_small_hands", "class_b_cps"],
    labels: ["Big Hands", "Small Hands", "CPs"],
  },
] as const;

function displayMoney(value: string | null | undefined, currency: "PHP" | "USD" = "PHP"): ReactNode {
  const formattedValue = formatPayrollPricingAmount(value, currency);

  return <span className={getNegativeNumericTextClass(formattedValue)}>{formattedValue}</span>;
}

function displayQuantity(value: number): ReactNode {
  const formattedValue = Number.isSafeInteger(value) ? formatPayrollQuantity(value) : "—";

  return <span className={getNegativeNumericTextClass(formattedValue)}>{formattedValue}</span>;
}

export function getManagerPayrollApprovalBlockReason(slip: ManagerPayrollSlipDetailsData, demoApprovalEnabled = false): string | null {
  const isProvisionalSettlement = slip.pricingRuleId?.toLowerCase().includes("provisional") ?? false;
  if (slip.status !== "Awaiting Manager Approval") {
    return null;
  }

  if (Number(slip.savedNet ?? 0) < 0) {
    return demoApprovalEnabled
      ? null
      : "Negative-net payroll approval is available only for calculation review in the authorized test environment.";
  }

  if (!isProvisionalSettlement) {
    return null;
  }

  if (!demoApprovalEnabled) {
    return "Settlement policy approval is required.";
  }

  return null;
}

export function ManagerPayrollSlipDetailsHeader({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0 space-y-1">
        <DialogTitle className="text-base">Payroll Slip — {slip.slipNumber}</DialogTitle>
        <p className="break-words text-sm text-slate-600">{slip.beneficiaryName}</p>
        <div><StatusBadge status={slip.status} /></div>
      </div>
      <div className="grid min-w-0 grid-cols-3 gap-2 lg:w-[min(58%,620px)]">
        <HeaderAmount label="Gross Income" value={slip.savedGross} />
        <HeaderAmount label="Total Deductions" value={slip.savedDeductions} tone="deduction" />
        <HeaderAmount label="Net Pay" value={slip.savedNet} tone="net" />
      </div>
    </div>
  );
}

function exactDecimalParts(value: string | null): { coefficient: bigint; scale: number } | null {
  if (value === null) return null;

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return null;

  const fraction = match[3] ?? "";
  const coefficient = BigInt(`${match[1]}${match[2]}${fraction}`);

  return { coefficient, scale: fraction.length };
}

function sumExactDecimalStrings(values: Array<string | null>): string | null {
  const parts = values.map(exactDecimalParts);
  if (parts.length === 0 || parts.some((part) => part === null)) return null;

  const scale = Math.max(...parts.map((part) => part?.scale ?? 0));
  const sum = parts.reduce((total, part) => {
    const multiplier = 10n ** BigInt(scale - (part?.scale ?? 0));
    return total + (part?.coefficient ?? 0n) * multiplier;
  }, 0n);
  const negative = sum < 0n;
  const absolute = negative ? -sum : sum;
  const digits = absolute.toString().padStart(scale + 1, "0");
  const decimal = scale > 0
    ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
    : digits;

  return `${negative ? "-" : ""}${decimal}`;
}

function multiplyExactDecimalByQuantity(value: string | null, quantity: number): string | null {
  const part = exactDecimalParts(value);
  if (!part || !Number.isSafeInteger(quantity) || quantity < 0) return null;

  const product = part.coefficient * BigInt(quantity);
  const negative = product < 0n;
  const absolute = negative ? -product : product;
  const digits = absolute.toString().padStart(part.scale + 1, "0");
  const decimal = part.scale > 0
    ? `${digits.slice(0, -part.scale)}.${digits.slice(-part.scale)}`
    : digits;

  return `${negative ? "-" : ""}${decimal}`;
}

export function ManagerPayrollSlipDetails({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
      <section className="rounded-md border border-slate-200 px-4 py-3" aria-label="Payroll information and finance validation">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Payroll Information</h2>
          <span className="text-xs font-medium text-slate-500">Finance validation: <span className="text-slate-700">{slip.validationResult}</span></span>
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
          <SlipField label="Beneficiary" value={slip.beneficiaryName} />
          <SlipField label="Beneficiary ID" value={slip.beneficiaryId} />
          <SlipField label="Payroll Period" value={slip.payrollPeriod} />
          <SlipField label="Payroll Date" value={slip.payrollDate} />
          <SlipField label="Prepared By" value={slip.preparedBy} />
          <SlipField label="Validated By" value={slip.validatedBy} />
          <SlipField label="Date Validated" value={slip.validatedAt} />
        </dl>
        {slip.calculationApprovalOnly && (
          <div role="status" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            This negative-net payroll was approved for calculation review only. No financial settlement was recorded.
            {slip.remainingOutstandingMaterialCreditBalance !== null && Number(slip.remainingOutstandingMaterialCreditBalance) > 0 && (
              <span className="ml-1">Outstanding material credits remain unpaid: {displayMoney(slip.remainingOutstandingMaterialCreditBalance)}.</span>
            )}
          </div>
        )}
      </section>

      {slip.pricingRuleId ? (
        slip.pricingSources.length > 0 ? (
          <EarningsBreakdown slip={slip} />
        ) : (
          <section className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="status">
            Saved per-harvest pricing snapshots are unavailable for this USD-priced payroll.
          </section>
        )
      ) : (
        <LegacyEarningsBreakdown slip={slip} />
      )}

      <DeductionDetails slip={slip} />

      <CorrectionHistory slip={slip} />
    </div>
  );
}

function EarningsBreakdown({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  return (
    <section className="space-y-3" aria-label="Earnings Breakdown">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Earnings Breakdown</h2>
      </div>

      <div className="space-y-2">
        {slip.pricingSources.map((source, sourceIndex) => (
          <article key={`${source.sourceTable ?? "source"}:${source.sourceRecordId ?? sourceIndex}`} className="overflow-hidden rounded-md border border-slate-200">
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-slate-50 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block break-words text-sm font-medium text-slate-900">
                  {source.sourceReference || `${source.sourceTable ?? "Production source"} #${source.sourceRecordId ?? "—"}`}
                </span>
                <span className="block text-xs text-slate-500">Production date: {source.productionDate ?? "Unavailable"}</span>
              </span>
              <span className="shrink-0 text-right text-xs text-slate-600">
                <span className="block text-slate-500">Exchange Rate</span>
                <span className="tabular-nums text-slate-800">1 USD = {displayMoney(source.usdToPhpRate, "PHP")}</span>
              </span>
            </header>

            <div className="border-t border-slate-100 px-2 py-2 sm:px-3">
              <div className="w-full overflow-x-auto">
                <table className="w-full min-w-[640px] table-fixed border-collapse text-xs sm:text-sm" aria-label={`Earnings for ${source.sourceReference ?? `source ${source.sourceRecordId ?? sourceIndex + 1}`}`}>
                  <colgroup>
                    <col className="w-[30%] sm:w-[34%]" />
                    <col className="w-[12%]" />
                    <col className="w-[17%]" />
                    <col className="w-[18%]" />
                    <col className="w-[23%] sm:w-[19%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] text-slate-500 sm:text-xs">
                      <th scope="col" className="px-1.5 py-2 text-left font-medium sm:px-2">Category</th>
                      <th scope="col" className="px-1 py-2 text-right font-medium sm:px-2">Quantity</th>
                      <th scope="col" className="px-1 py-2 text-right font-medium sm:px-2">USD / Box</th>
                      <th scope="col" className="px-1 py-2 text-right font-medium sm:px-2">PHP / Box</th>
                      <th scope="col" className="px-1 py-2 text-right font-medium sm:px-2">PHP Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {CATEGORY_GROUPS.map((group) => {
                      const categoryRows = group.keys.map((key, index) => source.categories[key as keyof typeof source.categories]);
                      const classTotal = sumExactDecimalStrings(categoryRows.map((category) => category.phpEarnings));
                      const totalQuantity = formatPayrollQuantity(categoryRows.reduce((sum, category) => sum + BigInt(category.quantity), 0n).toString());

                      return (
                        <FragmentGroup key={group.label} label={group.label}>
                          {group.keys.map((key, index) => {
                            const category = source.categories[key as keyof typeof source.categories];
                            return (
                              <tr key={key} className="border-b border-slate-100 last:border-b-0">
                                <th scope="row" className="break-words px-1.5 py-1.5 text-left font-normal text-slate-700 sm:px-2">{group.labels[index]}</th>
                                <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayQuantity(category.quantity)}</td>
                                <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayMoney(category.usdPrice, "USD")}</td>
                                <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayMoney(category.phpUnitRate)}</td>
                                <td className="px-1 py-1.5 text-right font-medium tabular-nums text-slate-900 sm:px-2">{displayMoney(category.phpEarnings)}</td>
                              </tr>
                            );
                          })}
                          <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold">
                            <th scope="row" className="px-1.5 py-1.5 text-left text-slate-800 sm:px-2">{group.label} Subtotal</th>
                            <td className="px-1 py-1.5 text-right tabular-nums text-slate-800 sm:px-2">{totalQuantity}</td>
                            <td className="px-1 py-1.5 text-right text-slate-400 sm:px-2">—</td>
                            <td className="px-1 py-1.5 text-right text-slate-400 sm:px-2">—</td>
                            <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayMoney(classTotal)}</td>
                          </tr>
                        </FragmentGroup>
                      );
                    })}
                    {(() => {
                      const special = source.categories.special_product;
                      return (
                        <tr className="border-b border-slate-100">
                          <th scope="row" className="break-words px-1.5 py-1.5 text-left font-normal text-slate-700 sm:px-2">Special Product</th>
                          <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayQuantity(special.quantity)}</td>
                          <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayMoney(special.usdPrice, "USD")}</td>
                          <td className="px-1 py-1.5 text-right tabular-nums text-slate-900 sm:px-2">{displayMoney(special.phpUnitRate)}</td>
                          <td className="px-1 py-1.5 text-right font-medium tabular-nums text-slate-900 sm:px-2">{displayMoney(special.phpEarnings)}</td>
                        </tr>
                      );
                    })()}
                  </tbody>
                  <tfoot>
                    <tr className="bg-emerald-50/70 font-semibold">
                      <th scope="row" colSpan={4} className="px-1.5 py-2 text-left text-emerald-900 sm:px-2">Harvest Gross</th>
                      <td className="px-1 py-2 text-right tabular-nums text-emerald-900 sm:px-2">{displayMoney(source.sourceGrossExact)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="mt-2 flex items-center justify-between gap-4 rounded-md bg-slate-50 px-2.5 py-2 text-sm">
                <span className="font-medium text-slate-700">Total Production</span>
                <span className="tabular-nums font-semibold text-slate-900">
                  {formatPayrollQuantity(String(Object.values(source.categories).reduce((total, category) => total + category.quantity, 0)))}
                </span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function FragmentGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <tr className="bg-slate-50 text-slate-700">
        <th colSpan={5} className="px-1.5 py-1.5 text-left font-semibold sm:px-2">{label}</th>
      </tr>
      {children}
    </>
  );
}

function LegacyEarningsBreakdown({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  const sixRateCategories = PAYROLL_PRICING_CATEGORIES.slice(0, 6);
  const hasSavedCategoryRates = sixRateCategories.every(({ key }) => slip.categoryRates[key] !== null);

  if (hasSavedCategoryRates) {
    return (
      <section className="space-y-3" aria-label="Earnings Breakdown">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Earnings Breakdown</h2>
          <p className="text-xs text-slate-500">Legacy saved PHP rates; no per-harvest USD snapshot is available for this slip.</p>
        </div>
        <LegacyComparisonTable slip={slip} />
      </section>
    );
  }

  return (
    <section className="space-y-3" aria-label="Earnings Breakdown">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Earnings Breakdown</h2>
        <p className="text-xs text-slate-500">Saved historical three-rate PHP pricing.</p>
      </div>
      <div className="overflow-x-auto rounded-md border border-slate-200">
        <table className="w-full table-fixed text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Category</th>
              <th className="px-2 py-2 text-right font-medium">Quantity</th>
              <th className="px-2 py-2 text-right font-medium">USD Rate</th>
              <th className="px-2 py-2 text-right font-medium">PHP Rate</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="border-t border-slate-100">
            <LegacyRow label="Class A" quantity={slip.classABoxes} rate={slip.classARate} />
            <LegacyRow label="Class B" quantity={slip.classBBoxes} rate={slip.classBRate} />
            <LegacyRow label="Special Product" quantity={slip.specialBoxes} rate={slip.specialRate} />
          </tbody>
          <tfoot className="bg-emerald-50/70 font-semibold">
            <tr>
              <th scope="row" colSpan={4} className="px-3 py-2 text-left">Saved Gross</th>
              <td className="px-3 py-2 text-right tabular-nums">{displayMoney(slip.savedGross)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function LegacyComparisonTable({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  return (
    <div className="overflow-x-auto rounded-md border border-slate-200">
      <table className="w-full table-fixed text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="w-[34%] px-1.5 py-2 text-left font-medium sm:px-2">Category</th>
            <th className="w-[12%] px-1 py-2 text-right font-medium sm:px-2">Quantity</th>
            <th className="w-[17%] px-1 py-2 text-right font-medium sm:px-2">USD Rate</th>
            <th className="w-[18%] px-1 py-2 text-right font-medium sm:px-2">PHP Rate</th>
            <th className="w-[19%] px-1 py-2 text-right font-medium sm:px-2">Amount</th>
          </tr>
        </thead>
        <tbody>
          {CATEGORY_GROUPS.map((group) => {
            const rows = group.keys.map((key, index) => ({
              key,
              label: group.labels[index],
              quantity: slip.categoryQuantities[key] ?? 0,
              rate: slip.categoryRates[key] ?? null,
            }));
            const subtotal = sumExactDecimalStrings(rows.map((row) => multiplyExactDecimalByQuantity(row.rate, row.quantity)));
            const quantityTotal = formatPayrollQuantity(rows.reduce((sum, row) => sum + BigInt(row.quantity), 0n).toString());

            return (
              <FragmentGroup key={group.label} label={group.label}>
                {rows.map((row) => (
                  <tr key={row.key} className="border-t border-slate-100">
                    <th scope="row" className="break-words px-1.5 py-1.5 text-left font-normal text-slate-700 sm:px-2">{row.label}</th>
                    <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayQuantity(row.quantity)}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums text-slate-400 sm:px-2">—</td>
                    <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayMoney(row.rate)}</td>
                    <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayMoney(multiplyExactDecimalByQuantity(row.rate, row.quantity))}</td>
                  </tr>
                ))}
                <tr className="border-t border-slate-200 bg-slate-50/70 font-semibold">
                  <th scope="row" className="px-1.5 py-1.5 text-left sm:px-2">{group.label} Subtotal</th>
                  <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{quantityTotal}</td>
                  <td className="px-1 py-1.5 text-right sm:px-2">—</td>
                  <td className="px-1 py-1.5 text-right sm:px-2">—</td>
                  <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayMoney(subtotal)}</td>
                </tr>
              </FragmentGroup>
            );
          })}
          <LegacyRow label="Special Product" quantity={slip.specialBoxes} rate={slip.specialRate} />
        </tbody>
      </table>
    </div>
  );
}

function LegacyRow({ label, quantity, rate }: { label: string; quantity: number; rate: string | null }) {
  return (
    <tr className="border-t border-slate-100">
      <th scope="row" className="break-words px-1.5 py-1.5 text-left font-normal text-slate-700 sm:px-2">{label}</th>
      <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayQuantity(quantity)}</td>
      <td className="px-1 py-1.5 text-right tabular-nums text-slate-400 sm:px-2">—</td>
      <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayMoney(rate)}</td>
      <td className="px-1 py-1.5 text-right tabular-nums sm:px-2">{displayMoney(multiplyExactDecimalByQuantity(rate, quantity))}</td>
    </tr>
  );
}

function DeductionDetails({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  return (
    <section className="space-y-2" aria-label="Deduction details">
      <h2 className="text-base font-semibold text-slate-900">Deduction Details</h2>
      <div className="divide-y divide-slate-100 rounded-md border border-slate-200 px-3">
        <DeductionLine label="Labor Cost" value={slip.laborCost} />
        {(slip.laborDescription || slip.laborRemarks) && (
          <div className="py-2 text-xs text-slate-500">
            {slip.laborDescription && <p>{slip.laborDescription}</p>}
            {slip.laborRemarks && <p>{slip.laborRemarks}</p>}
          </div>
        )}
        {(slip.previousBalance !== null && hasNonZeroPayrollPricingAmount(slip.previousBalance)) && (
          <DeductionLine label="Previous Unpaid Balance" value={slip.previousBalance} />
        )}
        <DeductionLine label="Material Credit Deductions" value={slip.materialCreditDeduction} />
        {slip.calculationApprovalOnly && (
          <p className="py-2 text-xs text-amber-800">
            Material credit deductions are part of the reviewed calculation only and were not posted as a settlement.
          </p>
        )}
        {slip.materialCredits.length > 0 && (
          <details className="border-t border-slate-100 py-2">
            <summary className="cursor-pointer text-sm font-medium text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
              View {slip.materialCredits.length} material credit transaction{slip.materialCredits.length === 1 ? "" : "s"}
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs sm:text-sm" aria-label="Material credit deductions">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="px-2 py-2 text-left font-medium">Material</th>
                    <th className="px-2 py-2 text-right font-medium">Quantity</th>
                    <th className="px-2 py-2 text-left font-medium">Transaction Date</th>
                    <th className="px-2 py-2 text-right font-medium">Deducted Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {slip.materialCredits.map((credit) => (
                    <tr key={credit.id} className="border-b border-slate-100 last:border-b-0">
                      <th scope="row" className="px-2 py-2 text-left font-normal text-slate-700">{credit.material}</th>
                      <td className="px-2 py-2 text-right tabular-nums">{displayQuantity(credit.quantity)}{credit.unit ? ` ${credit.unit}` : ""}</td>
                      <td className="px-2 py-2 text-slate-700">{credit.date || "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{displayMoney(credit.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        <div className="py-2">
          <DeductionLine label="Other Authorized Deductions" value={slip.otherDeductions} />
          {slip.otherDeductionItems.length > 0 && (
            <ul className="mt-1 space-y-1 border-l border-slate-200 pl-3 text-xs text-slate-600">
              {slip.otherDeductionItems.map((item, index) => (
                <li key={`${item.type}-${item.reference ?? index}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-slate-700">{item.type}</span>
                    {item.description && <span> · {item.description}</span>}
                    {item.reference && <span className="text-slate-400"> · {item.reference}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{displayMoney(item.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function CorrectionHistory({ slip }: { slip: ManagerPayrollSlipDetailsData }) {
  if (slip.correctionHistory.length === 0) return null;

  return (
    <details className="rounded-md border border-slate-200">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
        <span>Correction History</span>
        <Badge className={slip.correctionsResolved ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}>
          {slip.correctionsResolved ? "Resolved" : "In progress"}
        </Badge>
      </summary>
      <ol className="space-y-3 border-t border-slate-100 px-3 py-3">
        {slip.correctionHistory.map((entry, index) => (
          <li key={`${entry.action}-${entry.date}-${index}`} className="min-w-0 border-l-2 border-slate-200 pl-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-medium text-slate-800">{entry.action}</p>
              <p className="text-xs text-slate-500">{entry.date}</p>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">{entry.actor || "System"}</p>
            <p className="mt-1 break-words text-sm leading-5 text-slate-700">{entry.details}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function SlipField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`break-words text-sm font-medium text-slate-900 ${getNegativeNumericTextClass(value)}`}>{value || "—"}</dd>
    </div>
  );
}

function DeductionLine({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
      <span className="text-slate-700">{label}</span>
      <span className="shrink-0 tabular-nums text-slate-900">{displayMoney(value)}</span>
    </div>
  );
}

function HeaderAmount({ label, value, tone = "neutral" }: {
  label: string;
  value: string | null;
  tone?: "neutral" | "deduction" | "net";
}) {
  const netTone = tone === "net" ? getNetSummaryToneClasses(value) : null;
  const toneClass = tone === "deduction"
    ? "border-red-100 bg-red-50/70 text-red-700"
    : tone === "net"
      ? `border-slate-200 ${netTone?.container} ${netTone?.text}`
      : "border-slate-200 bg-slate-50 text-slate-900";
  const amountClass = tone === "net" ? netTone?.text : tone === "neutral" ? getNegativeNumericTextClass(value) : "";

  return (
    <div className={`min-w-0 rounded-md border px-2.5 py-2 ${toneClass}`}>
      <p className="text-[11px] leading-4 opacity-80 sm:text-xs">{label}</p>
      <p className={`mt-0.5 break-all text-sm font-semibold tabular-nums sm:text-base ${amountClass}`}>
        {displayMoney(value)}
      </p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const statusClass = status === "Approved"
    ? "bg-emerald-100 text-emerald-800"
    : status === "Returned" || status === "Returned for Correction"
      ? "bg-red-100 text-red-800"
      : status === "Validated" || status === "Awaiting Manager Approval"
        ? "bg-sky-100 text-sky-800"
        : status === "Submitted" || status === "For Finance Validation" || status === "Returned to Finance"
          ? "bg-violet-100 text-violet-800"
          : "bg-slate-100 text-slate-700";

  return <Badge className={statusClass}>{status}</Badge>;
}
