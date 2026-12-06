import type { PayrollPricingPreview } from "./api";

export interface PayrollPricingSummaryDisplay {
  exactGrossPhp: string;
  grossRoundingAdjustmentPhp: string;
  grossPhp: string;
  creditDeductionPhp: string;
  previousBalancePhp: string;
  laborCostPhp: string;
  otherDeductionsPhp: string;
  totalDeductionsPhp: string;
  netPhp: string;
}

export type PayrollPricingSummaryDisplayResult =
  | { summary: PayrollPricingSummaryDisplay; error: "" }
  | { summary: null; error: string };

type SettlementBase = Pick<
  PayrollPricingPreview["settlement"],
  | "exact_gross_php"
  | "gross_rounding_adjustment_php"
  | "gross_php"
  | "credit_deduction_php"
  | "previous_balance_php"
>;

const MAX_PAYROLL_CENTS = 999_999_999_999n;

function parseMoneyCents(value: string): bigint | null {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());

  if (!match) {
    return null;
  }

  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));

  return cents <= MAX_PAYROLL_CENTS ? cents : null;
}

function formatMoneyCents(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function buildPayrollPricingSummaryDisplay(
  base: SettlementBase,
  laborCostInput: string,
  otherDeductionItems: Array<{ amount: string }>,
): PayrollPricingSummaryDisplayResult {
  const grossCents = parseMoneyCents(base.gross_php);
  const creditCents = parseMoneyCents(base.credit_deduction_php);
  const previousBalanceCents = parseMoneyCents(base.previous_balance_php);
  const laborCostCents = parseMoneyCents(laborCostInput.trim() === "" ? "0" : laborCostInput);
  const otherDeductionCents = otherDeductionItems.map((item) => parseMoneyCents(item.amount));

  if (
    grossCents === null
    || creditCents === null
    || previousBalanceCents === null
    || laborCostCents === null
    || otherDeductionCents.some((amount) => amount === null)
  ) {
    return {
      summary: null,
      error: "Enter valid PHP amounts with up to 10 whole digits and 2 decimal places to update the summary.",
    };
  }

  const otherCents = otherDeductionCents.reduce((sum, amount) => sum + (amount ?? 0n), 0n);
  const totalDeductionsCents = creditCents + previousBalanceCents + laborCostCents + otherCents;
  const netCents = grossCents - totalDeductionsCents;

  if (totalDeductionsCents > MAX_PAYROLL_CENTS || netCents > MAX_PAYROLL_CENTS || netCents < -MAX_PAYROLL_CENTS) {
    return {
      summary: null,
      error: "The current deductions exceed the supported payroll amount range.",
    };
  }

  return {
    summary: {
      exactGrossPhp: base.exact_gross_php,
      grossRoundingAdjustmentPhp: base.gross_rounding_adjustment_php,
      grossPhp: formatMoneyCents(grossCents),
      creditDeductionPhp: formatMoneyCents(creditCents),
      previousBalancePhp: formatMoneyCents(previousBalanceCents),
      laborCostPhp: formatMoneyCents(laborCostCents),
      otherDeductionsPhp: formatMoneyCents(otherCents),
      totalDeductionsPhp: formatMoneyCents(totalDeductionsCents),
      netPhp: formatMoneyCents(netCents),
    },
    error: "",
  };
}
