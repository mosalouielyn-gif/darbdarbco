export type NumericDisplayValue = number | string | null | undefined;

export type NumericValueTone = "positive" | "zero" | "negative" | "unknown";

export function getNumericValueTone(value: NumericDisplayValue): NumericValueTone {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "unknown";
    }

    return value < 0 ? "negative" : value > 0 ? "positive" : "zero";
  }

  if (value == null || value.trim() === "") {
    return "unknown";
  }

  const normalized = value
    .trim()
    .replace(/[−﹣－]/g, "-")
    .replace(/[₱$,\s]/g, "")
    .replace(/^(?:PHP|USD)/i, "");
  const match = /^([+-]?)(\d+(?:\.\d+)?)(?:[a-zA-Z%]+)?$/.exec(normalized);

  if (!match) {
    return "unknown";
  }

  const magnitude = Number(match[2]);

  if (!Number.isFinite(magnitude)) {
    return "unknown";
  }

  if (magnitude === 0) {
    return "zero";
  }

  return match[1] === "-" ? "negative" : "positive";
}

export function getNegativeNumericTextClass(value: NumericDisplayValue): string {
  return getNumericValueTone(value) === "negative" ? "!text-red-700" : "";
}

export function getNetSummaryToneClasses(value: NumericDisplayValue): { container: string; text: string } {
  const tone = getNumericValueTone(value);

  if (tone === "negative") {
    return { container: "bg-red-50", text: "text-red-800" };
  }

  if (tone === "zero" || tone === "unknown") {
    return { container: "bg-slate-50", text: "text-slate-700" };
  }

  return { container: "bg-emerald-50", text: "text-emerald-800" };
}
