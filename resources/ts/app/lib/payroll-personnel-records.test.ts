import assert from "node:assert/strict";
import test from "node:test";
import { filterPayrollPersonnelRecords, filterPayrollPersonnelTableRecords, filterPayrollPreparationAvailabilityRows, getPayrollPersonnelRecordTab, paginatePayrollPersonnelRecords, type PayrollPersonnelRecordStatus } from "./payroll-personnel-records.ts";

const records = [
  { id: 1, validationStatus: "Draft", approvalStatus: "Pending Approval" },
  { id: 2, validationStatus: "Submitted for Validation", approvalStatus: "Pending Approval" },
  { id: 3, validationStatus: "Returned for Correction", approvalStatus: "Pending Approval" },
  { id: 4, validationStatus: "Validated", approvalStatus: "Approved" },
  { id: 5, validationStatus: "Returned for Correction", approvalStatus: "Approved" },
  { id: 6, validationStatus: "Validated", approvalStatus: "Pending Manager Approval" },
  { id: 7, validationStatus: "Submitted for Validation", approvalStatus: "Pending Approval", returnCategory: "Manager Review" },
  { id: 8, validationStatus: "Submitted for Validation", approvalStatus: "Pending Approval", returnCategory: "Other Deductions" },
];

test("separates draft, submitted, returned, and approved payroll slips by current workflow status", () => {
  assert.deepEqual(filterPayrollPersonnelRecords(records, "prepare").map((record) => record.id), [1]);
  assert.deepEqual(filterPayrollPersonnelRecords(records, "submitted").map((record) => record.id), [2, 6, 7, 8]);
  assert.deepEqual(filterPayrollPersonnelRecords(records, "returned").map((record) => record.id), [3]);
  assert.deepEqual(filterPayrollPersonnelRecords(records, "history").map((record) => record.id), [4, 5]);
  const tabRecords = ["prepare", "submitted", "returned", "history"]
    .flatMap((tab) => filterPayrollPersonnelRecords(records, tab as "prepare" | "submitted" | "returned" | "history"));
  assert.equal(new Set(tabRecords.map((record) => record.id)).size, tabRecords.length);
  assert.equal(getPayrollPersonnelRecordTab(records[6]), "submitted");
  assert.equal(getPayrollPersonnelRecordTab(records[2]), "returned");
  assert.equal(getPayrollPersonnelRecordTab(records[3]), "history");
});

test("resubmitted slips leave the returned list and appear there again if returned later", () => {
  const returnedSlip = records[2];
  const resubmittedSlip = { ...returnedSlip, validationStatus: "Submitted for Validation" };
  const returnedAgainSlip = { ...resubmittedSlip, validationStatus: "Returned for Correction" };

  assert.deepEqual(filterPayrollPersonnelRecords([resubmittedSlip], "returned"), []);
  assert.deepEqual(filterPayrollPersonnelRecords([returnedAgainSlip], "returned"), [returnedAgainSlip]);
});

test("tracks a payroll through Finance validation, Manager review, and final approval", () => {
  let payroll: PayrollPersonnelRecordStatus = { validationStatus: "Draft", approvalStatus: "Pending Approval" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "prepare");

  payroll = { ...payroll, validationStatus: "Submitted for Validation" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "submitted");

  payroll = { ...payroll, validationStatus: "Returned for Correction" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "returned");

  payroll = { ...payroll, validationStatus: "Submitted for Validation" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "submitted");

  payroll = { ...payroll, validationStatus: "Validated", approvalStatus: "Pending Manager Approval" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "submitted");

  payroll = { ...payroll, validationStatus: "Submitted for Validation", approvalStatus: "Pending Approval", returnCategory: "Manager Review" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "submitted");

  payroll = { ...payroll, validationStatus: "Validated", approvalStatus: "Pending Manager Approval" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "submitted");

  payroll = { ...payroll, approvalStatus: "Approved" };
  assert.equal(getPayrollPersonnelRecordTab(payroll), "history");
});

test("searches submitted slips by slip number, beneficiary, and period and filters by period", () => {
  const submitted = [
    { slipNo: "BP-001", beneficiary: "Ana Santos", period: "December 1-15, 2026" },
    { slipNo: "BP-002", beneficiary: "Louie Mosa", period: "December 16-31, 2026" },
  ];

  assert.deepEqual(filterPayrollPersonnelTableRecords(submitted, "louie", "all-period", true), [submitted[1]]);
  assert.deepEqual(filterPayrollPersonnelTableRecords(submitted, "december 16", "all-period", true), [submitted[1]]);
  assert.deepEqual(filterPayrollPersonnelTableRecords(submitted, "", "December 1-15, 2026", true), [submitted[0]]);
});

test("paginates submitted payroll records without duplicates between pages", () => {
  const submitted = Array.from({ length: 12 }, (_, index) => ({ id: index + 1 }));
  const firstPage = paginatePayrollPersonnelRecords(submitted, 1, 10);
  const secondPage = paginatePayrollPersonnelRecords(submitted, 2, 10);

  assert.deepEqual(firstPage.map((record) => record.id), Array.from({ length: 10 }, (_, index) => index + 1));
  assert.deepEqual(secondPage.map((record) => record.id), [11, 12]);
});

test("excludes returned slips from preparation availability without hiding other saved slips", () => {
  const rows = [
    { beneficiary_id: 1, available_record_count: 0, requires_review: false, existing_slips: [{ id: 11, validation_status: "Returned for Correction" }] },
    { beneficiary_id: 2, available_record_count: 0, requires_review: false, existing_slips: [
      { id: 21, validation_status: "Returned for Correction" },
      { id: 22, validation_status: "Draft" },
    ] },
    { beneficiary_id: 3, available_record_count: 0, requires_review: false, existing_slips: [] },
  ];

  assert.deepEqual(filterPayrollPreparationAvailabilityRows(rows), [
    { beneficiary_id: 2, available_record_count: 0, requires_review: false, existing_slips: [{ id: 22, validation_status: "Draft" }] },
    { beneficiary_id: 3, available_record_count: 0, requires_review: false, existing_slips: [] },
  ]);
});

test("keeps submitted and approved slips out of preparation without hiding new eligible production", () => {
  const rows = [
    { beneficiary_id: 1, available_record_count: 0, requires_review: false, existing_slips: [{ id: 11, validation_status: "Submitted for Validation", approval_status: "Pending Approval" }] },
    { beneficiary_id: 2, available_record_count: 2, requires_review: false, existing_slips: [{ id: 21, validation_status: "Validated", approval_status: "Approved" }] },
  ];

  assert.deepEqual(filterPayrollPreparationAvailabilityRows(rows), [
    { beneficiary_id: 2, available_record_count: 2, requires_review: false, existing_slips: [] },
  ]);
});
