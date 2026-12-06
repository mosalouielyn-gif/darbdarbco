interface ParsedDecimal {
  coefficient: bigint;
  scale: number;
}

function parseDecimal(value: string): ParsedDecimal | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);

  if (!match) {
    return null;
  }

  const fraction = match[2] ?? "";

  return {
    coefficient: BigInt(`${match[1]}${fraction}`),
    scale: fraction.length,
  };
}

export function isPositiveDecimalWithinPrecision(
  value: string,
  maxWholeDigits: number,
  maxFractionDigits: number,
): boolean {
  if (!new RegExp(`^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${maxFractionDigits}})?$`).test(value)) {
    return false;
  }

  const parsed = parseDecimal(value);

  return parsed !== null && parsed.coefficient > 0n;
}

export function multiplyDecimalStrings(left: string, right: string): string | null {
  const leftDecimal = parseDecimal(left);
  const rightDecimal = parseDecimal(right);

  if (!leftDecimal || !rightDecimal) {
    return null;
  }

  const scale = leftDecimal.scale + rightDecimal.scale;
  const product = (leftDecimal.coefficient * rightDecimal.coefficient).toString();

  if (scale === 0) {
    return product;
  }

  const paddedProduct = product.padStart(scale + 1, "0");
  const decimalPosition = paddedProduct.length - scale;

  return `${paddedProduct.slice(0, decimalPosition)}.${paddedProduct.slice(decimalPosition)}`;
}

export function formatDecimalString(value: string): string {
  const [whole, fraction] = value.split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  return fraction === undefined ? groupedWhole : `${groupedWhole}.${fraction}`;
}
