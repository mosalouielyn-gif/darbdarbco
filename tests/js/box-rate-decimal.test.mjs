import assert from "node:assert/strict";
import test from "node:test";
import {
  formatDecimalString,
  isPositiveDecimalWithinPrecision,
  multiplyDecimalStrings,
} from "../../resources/ts/app/lib/box-rate-decimal.ts";

test("accepts positive decimal strings within the configured precision", () => {
  assert.equal(isPositiveDecimalWithinPrecision("63.47850001", 10, 8), true);
  assert.equal(isPositiveDecimalWithinPrecision("2.123456", 12, 6), true);
  assert.equal(isPositiveDecimalWithinPrecision("2", 12, 6), true);
});

test("rejects zero, signs, exponent notation, and excess precision", () => {
  for (const value of ["0", "0.000000", "-0.01", "+1", "1e2", "1.1234567", "1234567890123"]) {
    assert.equal(isPositiveDecimalWithinPrecision(value, 12, 6), false, value);
  }
});

test("multiplies decimal strings exactly and retains their combined scale", () => {
  assert.equal(multiplyDecimalStrings("2.00", "63.4785"), "126.957000");
  assert.equal(multiplyDecimalStrings("1.50", "63.00"), "94.5000");
  assert.equal(multiplyDecimalStrings("123456789012.123456", "63.47850001"), "7836851782540.64669181723456");
  assert.equal(multiplyDecimalStrings("2.5", "63"), "157.5");
  assert.equal(multiplyDecimalStrings("1.2e2", "63"), null);
});

test("groups the integer part without converting decimal strings to floating point", () => {
  assert.equal(formatDecimalString("123456789012.123456"), "123,456,789,012.123456");
  assert.equal(formatDecimalString("126.957000"), "126.957000");
});
