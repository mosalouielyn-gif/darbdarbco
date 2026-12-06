import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFinanceAssessmentPayload,
  confirmFinanceMatchedDecisionChange,
  FINANCE_ASSESSMENT_AREAS,
  FINANCE_REVIEW_SECTIONS,
  getFinanceAssessmentIssue,
  requestFinanceAssessmentDecisionChange,
  type FinanceDiscrepancyDraft,
} from "./finance-assessment.ts";

test("requires an explicit overall decision without a separate review confirmation", () => {
  assert.equal(getFinanceAssessmentIssue("", []), "Select Matched or Not Matched before continuing.");
  assert.equal(getFinanceAssessmentIssue("Matched", []), null);
  assert.equal(buildFinanceAssessmentPayload("", []), null);
});

test("matched validation sends only the consolidated overall result", () => {
  assert.deepEqual(buildFinanceAssessmentPayload("Matched", []), {
    overall_result: "Matched",
  });
  assert.equal(buildFinanceAssessmentPayload("Matched", [{ key: "labor", reason: "Stale correction." }]), null);
  assert.equal(getFinanceAssessmentIssue("Matched", [{ key: "labor", reason: "Stale correction." }]), "Confirm clearing correction details before validating a matched payroll.");
});

test("switching to Matched asks before discarding entered corrections and confirmation clears the current assessment", () => {
  const currentState = {
    decision: "Not Matched" as const,
    discrepancies: [
      { key: "labor" as const, reason: "Review labor cost." },
      {
        key: "production" as const,
        reason: "Correct the selected source record.",
        sourceRecords: [{ source_table: "production_box_records" as const, source_record_id: 12 }],
      },
    ],
    showErrors: true,
  };

  const transition = requestFinanceAssessmentDecisionChange(currentState, "Matched");
  assert.equal(transition.requiresConfirmation, true);
  assert.deepEqual(transition.state, currentState);

  assert.deepEqual(confirmFinanceMatchedDecisionChange(), {
    decision: "Matched",
    discrepancies: [],
    showErrors: false,
  });
});

test("switching decisions repeatedly clears empty drafts and starts a fresh Not Matched assessment", () => {
  const initialNotMatched = requestFinanceAssessmentDecisionChange({
    decision: "Matched",
    discrepancies: [],
    showErrors: false,
  }, "Not Matched");

  assert.equal(initialNotMatched.requiresConfirmation, false);
  assert.deepEqual(initialNotMatched.state, {
    decision: "Not Matched",
    discrepancies: [{ key: "", reason: "" }],
    showErrors: true,
  });

  const matched = requestFinanceAssessmentDecisionChange(initialNotMatched.state, "Matched");
  assert.equal(matched.requiresConfirmation, false);
  assert.deepEqual(matched.state, {
    decision: "Matched",
    discrepancies: [],
    showErrors: false,
  });

  const nextNotMatched = requestFinanceAssessmentDecisionChange(matched.state, "Not Matched");
  assert.deepEqual(nextNotMatched.state, initialNotMatched.state);
});

test("not matched submissions require areas and nonblank reasons, then trim each reason", () => {
  assert.equal(getFinanceAssessmentIssue("Not Matched", []), "Select at least one correction area.");
  assert.equal(getFinanceAssessmentIssue("Not Matched", [{ key: "", reason: "No area selected." }]), "Choose a valid correction area for each item.");
  assert.equal(getFinanceAssessmentIssue("Not Matched", [{ key: "production", reason: "   " }]), "Enter correction remarks for Production Record.");
  assert.equal(getFinanceAssessmentIssue("Not Matched", [{ key: "production", reason: "Quantity mismatch." }]), "Select at least one production record to correct.");
  assert.deepEqual(buildFinanceAssessmentPayload("Not Matched", [
    {
      key: "production",
      reason: "  Box totals differ.  ",
      sourceRecords: [{ source_table: "production_box_records", source_record_id: 12 }],
    },
    { key: "labor", reason: "Labor cost needs review." },
  ]), {
    overall_result: "Not Matched",
    discrepancies: [
      {
        key: "production",
        reason: "Box totals differ.",
        source_records: [{ source_table: "production_box_records", source_record_id: 12 }],
      },
      { key: "labor", reason: "Labor cost needs review." },
    ],
  });
});

test("rejects repeated discrepancy areas and maps every selectable discrepancy to a review section", () => {
  assert.equal(getFinanceAssessmentIssue("Not Matched", [
    { key: "production", reason: "Source totals differ.", sourceRecords: [{ source_table: "production_box_records", source_record_id: 11 }] },
    { key: "production", reason: "Repeated area.", sourceRecords: [{ source_table: "production_box_records", source_record_id: 12 }] },
  ]), "Each correction area can be selected only once.");

  assert.equal(FINANCE_REVIEW_SECTIONS.length, 7);
  assert.deepEqual(FINANCE_REVIEW_SECTIONS.map((section) => section.label), [
    "Payroll Overview", "Production Records", "Earnings", "Material Credits",
    "Labor Cost", "Other Deductions", "Payroll Summary",
  ]);
  assert.deepEqual(FINANCE_ASSESSMENT_AREAS, [
    { key: "payroll_information", label: "Payroll Information", sectionId: "beneficiary" },
    { key: "production", label: "Production Record", sectionId: "production" },
    { key: "labor", label: "Labor Cost", sectionId: "labor" },
    { key: "other", label: "Other Deductions", sectionId: "other-deductions" },
  ]);
  assert.ok(FINANCE_ASSESSMENT_AREAS.every((area) => FINANCE_REVIEW_SECTIONS.some((section) => section.id === area.sectionId)));
});

test("rejects discrepancy identifiers outside the existing backend categories", () => {
  assert.equal(getFinanceAssessmentIssue("Not Matched", [
    { key: "unrecognized-area", reason: "Needs review." },
  ] as unknown as FinanceDiscrepancyDraft[]), "Choose a valid correction area for each item.");
});
