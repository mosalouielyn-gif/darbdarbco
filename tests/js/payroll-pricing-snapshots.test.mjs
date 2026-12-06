import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const pricingLibrary = await build({
  stdin: {
    contents: `
      export { formatExactPricingAmount, mapPayrollPricingSources } from "./payroll-pricing-snapshots.ts";
      export {
        formatPayrollCurrencyAmount,
        formatPayrollDecimalInput,
        formatPayrollPricingAmount,
        formatPayrollQuantity,
      } from "./payroll-pricing-display.ts";
    `,
    resolveDir: resolve(testDirectory, "../../resources/ts/app/lib"),
    sourcefile: "payroll-pricing-snapshots-test-entry.ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node24",
  write: false,
  logLevel: "silent",
});
const {
  formatExactPricingAmount,
  formatPayrollCurrencyAmount,
  formatPayrollDecimalInput,
  formatPayrollPricingAmount,
  formatPayrollQuantity,
  mapPayrollPricingSources,
} = await import(`data:text/javascript;base64,${Buffer.from(pricingLibrary.outputFiles[0].text).toString("base64")}`);

test("maps immutable per-harvest pricing values without converting decimals to numbers", () => {
  const [source] = mapPayrollPricingSources([{
    source_table: "production_box_records",
    source_record_id: 27,
    source_production_date: "2026-12-02",
    version_id: "rate-version-a",
    effective_date: "2026-12-02",
    usd_to_php_rate_snapshot: "63.47850000",
    class_a_big_hands_quantity: 2,
    class_a_big_hands_usd_price_snapshot: "2.000000",
    class_a_big_hands_php_unit_rate_snapshot: "126.95700000000000",
    class_a_big_hands_php_earnings: "253.91400000000000",
    special_quantity: 1,
    special_usd_price_snapshot: "0.125000",
    special_php_unit_rate_snapshot: "7.93481250000000",
    special_php_earnings: "7.93481250000000",
    source_gross_php: "261.84881250000000",
  }], [{ source_table: "production_box_records", id: 27, record_no: "PBR-27" }]);

  assert.equal(source.sourceReference, "PBR-27");
  assert.equal(source.productionDate, "2026-12-02");
  assert.equal(source.rateVersionId, "rate-version-a");
  assert.equal(source.usdToPhpRate, "63.47850000");
  assert.equal(source.categories.class_a_big_hands.usdPrice, "2.000000");
  assert.equal(source.categories.class_a_big_hands.phpUnitRate, "126.95700000000000");
  assert.equal(source.categories.special_product.quantity, 1);
  assert.equal(source.categories.special_product.phpEarnings, "7.93481250000000");
  assert.equal(source.sourceGrossExact, "261.84881250000000");
});

test("formats exact amounts without redundant zeros or changing saved values", () => {
  assert.equal(formatExactPricingAmount("1234567.12000000", "PHP"), "₱1,234,567.12");
  assert.equal(formatExactPricingAmount("0.000001", "USD"), "$0.000001");
  assert.equal(formatExactPricingAmount("-0.00500000000000", "PHP"), "−₱0.005");
  assert.equal(formatExactPricingAmount(null, "PHP"), "—");
  assert.equal(formatPayrollPricingAmount("6.000000", "USD"), "$6.00");
  assert.equal(formatPayrollPricingAmount("6.250000", "USD"), "$6.25");
  assert.equal(formatPayrollPricingAmount("600.000000000000", "PHP"), "₱600.00");
  assert.equal(formatPayrollPricingAmount("5400.000000000000", "PHP"), "₱5,400.00");
  assert.equal(formatPayrollPricingAmount("0.000000000000", "PHP"), "₱0.00");
  assert.equal(formatPayrollPricingAmount("63.47850000", "PHP"), "₱63.4785");
  assert.equal(formatPayrollPricingAmount("126.95700000000000", "PHP"), "₱126.957");
  assert.equal(formatPayrollPricingAmount("not-a-decimal", "USD"), "—");
  assert.equal(formatPayrollCurrencyAmount(600, "PHP"), "₱600.00");
  assert.equal(formatPayrollCurrencyAmount(0, "PHP"), "₱0.00");
  assert.equal(formatPayrollQuantity("9.000000"), "9");
  assert.equal(formatPayrollQuantity("1234.250000"), "1,234.25");
  assert.equal(formatPayrollQuantity("0.000000"), "0");
  assert.equal(formatPayrollDecimalInput("6.000000"), "6.00");
  assert.equal(formatPayrollDecimalInput("63.47850000"), "63.4785");
});

test("maps the Finance AppData nested source pricing shape", () => {
  const [source] = mapPayrollPricingSources([{
    source_table: "production_box_records",
    id: 42,
    record_no: "PBR-42",
    production_date: "2026-12-09",
    pricing: {
      rate_version_id: "rate-version-b",
      rate_effective_date: "2026-12-09",
      usd_to_php_rate: "64.00000000",
      source_gross_php_exact: "128.00000000000000",
      categories: {
        class_a_big_hands: {
          quantity: 1,
          usd_price: "2.000000",
          php_unit_rate_exact: "128.00000000000000",
          php_earnings_exact: "128.00000000000000",
        },
      },
    },
  }]);

  assert.equal(source.sourceReference, "PBR-42");
  assert.equal(source.productionDate, "2026-12-09");
  assert.equal(source.rateVersionId, "rate-version-b");
  assert.equal(source.usdToPhpRate, "64.00000000");
  assert.equal(source.categories.class_a_big_hands.quantity, 1);
  assert.equal(source.categories.class_a_big_hands.usdPrice, "2.000000");
  assert.equal(source.categories.class_a_big_hands.phpUnitRate, "128.00000000000000");
  assert.equal(source.sourceGrossExact, "128.00000000000000");
});
