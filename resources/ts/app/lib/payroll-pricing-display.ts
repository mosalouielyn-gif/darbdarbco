export function formatPayrollPricingAmount(
  value: string | null | undefined,
  currency: "PHP" | "USD",
): string {
  if (value == null || value.trim() === "") {
    return "—";
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  const symbol = currency === "USD" ? "$" : "₱";

  if (!match) {
    return "—";
  }

  const digits = `${match[2]}${match[3] ?? ""}`;
  const isNegative = match[1] === "-" && /[1-9]/.test(digits);
  const whole = match[2]
    .replace(/^0+(?=\d)/, "")
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let fraction = (match[3] ?? "").replace(/0+$/, "");

  if (fraction.length < 2) {
    fraction = fraction.padEnd(2, "0");
  }

  return `${isNegative ? "−" : ""}${symbol}${whole}.${fraction}`;
}

export function formatPayrollCurrencyAmount(
  value: string | number | null | undefined,
  currency: "PHP" | "USD",
): string {
  if (typeof value === "number") {
    return formatPayrollCurrencyNumber(value, currency);
  }

  return formatPayrollPricingAmount(value, currency);
}

export function formatPayrollCurrencyNumber(
  value: number | null | undefined,
  currency: "PHP" | "USD",
): string {
  if (value == null || !Number.isFinite(value)) {
    return "—";
  }

  const symbol = currency === "USD" ? "$" : "₱";
  const amount = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(value));
  const sign = value < 0 ? "−" : "";

  return `${sign}${symbol}${amount}`;
}

export function formatPayrollQuantity(value: string | number | null | undefined): string {
  if (value == null || (typeof value === "string" && value.trim() === "")) {
    return "—";
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    return "—";
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());

  if (!match) {
    return "—";
  }

  const whole = match[2]
    .replace(/^0+(?=\d)/, "")
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const isNegative = match[1] === "-" && /[1-9]/.test(`${match[2]}${match[3] ?? ""}`);

  return `${isNegative ? "−" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function formatPayrollDecimalInput(value: string | null | undefined): string {
  if (value == null || value.trim() === "") {
    return "";
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());

  if (!match) {
    return value;
  }

  const fraction = (match[3] ?? "").replace(/0+$/, "").padEnd(2, "0");
  const isNegative = match[1] === "-" && /[1-9]/.test(`${match[2]}${match[3] ?? ""}`);

  return `${isNegative ? "-" : ""}${match[2].replace(/^0+(?=\d)/, "")}.${fraction}`;
}

export function hasNonZeroPayrollPricingAmount(value: string | null | undefined): boolean {
  if (value == null || value.trim() === "") {
    return false;
  }

  const match = /^-?(\d+)(?:\.(\d+))?$/.exec(value.trim());

  if (!match) {
    return true;
  }

  return /[1-9]/.test(`${match[1]}${match[2] ?? ""}`);
}
