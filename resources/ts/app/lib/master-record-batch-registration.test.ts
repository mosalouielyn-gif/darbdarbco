import assert from "node:assert/strict";
import test from "node:test";
import {
  createMasterRecordRegistrationEntry,
  hasMasterRecordRegistrationChanges,
  mapMasterRecordBatchValidationErrors,
  removeMasterRecordRegistrationEntry,
  toMasterRecordBatchEntryInputs,
  validateMasterRecordRegistrationEntries,
} from "./master-record-batch-registration.ts";

function completeEntry(key: string, code: string, middleName = ""): ReturnType<typeof createMasterRecordRegistrationEntry> {
  return {
    ...createMasterRecordRegistrationEntry(key),
    code,
    firstName: "Louie Lyn",
    middleName,
    lastName: "Mosa",
    contactNumber: "09120000001",
    address: "Tagum City",
  };
}

test("starts with one clean row and refuses to remove its last row", () => {
  const firstEntry = createMasterRecordRegistrationEntry("entry-1");

  assert.equal(hasMasterRecordRegistrationChanges([firstEntry]), false);
  assert.deepEqual(removeMasterRecordRegistrationEntry([firstEntry], firstEntry.key), [firstEntry]);

  const secondEntry = createMasterRecordRegistrationEntry("entry-2");
  assert.equal(hasMasterRecordRegistrationChanges([firstEntry, secondEntry]), true);
  assert.deepEqual(removeMasterRecordRegistrationEntry([firstEntry, secondEntry], secondEntry.key), [firstEntry]);
});

test("validates required codes, duplicate codes, saved codes, and preserves numeric-looking identifiers", () => {
  const entries = [
    completeEntry("first", "0007", "C"),
    completeEntry("second", "0007", "C."),
    completeEntry("third", "123"),
    completeEntry("blank", "   "),
  ];
  const errors = validateMasterRecordRegistrationEntries(entries, ["123"]);

  assert.equal(errors.first.code, "This code is duplicated in this batch.");
  assert.equal(errors.second.code, "This code is duplicated in this batch.");
  assert.equal(errors.third.code, "This code is already assigned.");
  assert.equal(errors.blank.code, "Code is required.");
});

test("accepts empty, C, and C. middle initials but marks multi-letter values invalid", () => {
  const validEntries = [completeEntry("empty", "B-1"), completeEntry("initial", "B-2", "C"), completeEntry("period", "B-3", "C.")];
  assert.deepEqual(validateMasterRecordRegistrationEntries(validEntries, []), {});

  const invalidEntry = completeEntry("invalid", "B-4", "Carlos");
  assert.match(validateMasterRecordRegistrationEntries([invalidEntry], []).invalid.middle_name ?? "", /one alphabetic letter/);
});

test("builds backend entries with canonical initials and retains leading zeroes and status", () => {
  const payload = toMasterRecordBatchEntryInputs([
    completeEntry("one", "0007", "c"),
    { ...completeEntry("two", "00123", ""), active: false },
  ]);

  assert.deepEqual(payload, [
    {
      code: "0007",
      first_name: "Louie Lyn",
      middle_name: "C.",
      last_name: "Mosa",
      contact_number: "09120000001",
      address: "Tagum City",
      active: true,
    },
    {
      code: "00123",
      first_name: "Louie Lyn",
      middle_name: null,
      last_name: "Mosa",
      contact_number: "09120000001",
      address: "Tagum City",
      active: false,
    },
  ]);
});

test("maps indexed Laravel validation errors to the matching row and field", () => {
  const entries = [completeEntry("first", "B-1"), completeEntry("second", "B-2")];
  const mapped = mapMasterRecordBatchValidationErrors({
    "entries.1.middle_name": ["Middle Initial must contain one letter."],
    "entries.0.code": ["This code is already assigned."],
  }, entries, "Unable to register.");

  assert.equal(mapped.errors.first.code, "This code is already assigned.");
  assert.equal(mapped.errors.second.middle_name, "Middle Initial must contain one letter.");
  assert.equal(mapped.generalError, "Review the highlighted entries and try again.");

  const unmapped = mapMasterRecordBatchValidationErrors({ entries: ["Batch validation failed."] }, entries, "Batch validation failed.");
  assert.equal(unmapped.generalError, "Batch validation failed.");
});
