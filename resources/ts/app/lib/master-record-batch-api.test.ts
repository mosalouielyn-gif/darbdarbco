import assert from "node:assert/strict";
import test from "node:test";
import {
  BatchRegistrationApiError,
  createBeneficiaryBatch,
  createHarvesterMasterRecordBatch,
  type MasterRecordBatchEntryInput,
} from "./api.ts";

type MockRequest = {
  input: RequestInfo | URL;
  init?: RequestInit;
};

async function withMockedApi(
  status: number,
  responsePayload: unknown,
  run: (requests: MockRequest[]) => Promise<void>,
): Promise<void> {
  const requests: MockRequest[] = [];
  const originalFetch = globalThis.fetch;
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { querySelector: () => ({ content: "mock-csrf-token" }) },
  });
  globalThis.fetch = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify(responsePayload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await run(requests);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalDocument) {
      Object.defineProperty(globalThis, "document", originalDocument);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
  }
}

const entry = (code: string): MasterRecordBatchEntryInput => ({
  code,
  first_name: "Louie Lyn",
  middle_name: "C.",
  last_name: "Mosa",
  contact_number: "09120000001",
  address: "Tagum City",
  active: true,
});

test("posts one beneficiary batch request and returns its saved records", async () => {
  const savedRecord = {
    id: 1,
    code: "0007",
    name: "Louie Lyn C. Mosa",
    first_name: "Louie Lyn",
    middle_name: "C.",
    last_name: "Mosa",
    active: true,
  };

  await withMockedApi(201, { created_count: 1, records: [savedRecord] }, async (requests) => {
    const result = await createBeneficiaryBatch([entry("0007")]);

    assert.equal(requests.length, 1);
    assert.equal(String(requests[0].input), "/api/beneficiaries/batch");
    assert.equal(requests[0].init?.method, "POST");
    assert.equal(requests[0].init?.credentials, "same-origin");
    assert.equal(new Headers(requests[0].init?.headers).get("X-CSRF-TOKEN"), "mock-csrf-token");
    assert.deepEqual(JSON.parse(String(requests[0].init?.body)), { entries: [entry("0007")] });
    assert.deepEqual(result, { created_count: 1, records: [savedRecord] });
  });
});

test("posts one non-login Harvester master-record batch with all entries", async () => {
  await withMockedApi(201, { created_count: 2, records: [] }, async (requests) => {
    const entries = [entry("0007"), entry("00123")];
    await createHarvesterMasterRecordBatch(entries);

    assert.equal(requests.length, 1);
    assert.equal(String(requests[0].input), "/api/harvester-master-records/batch");
    assert.equal(requests[0].init?.method, "POST");
    assert.deepEqual(JSON.parse(String(requests[0].init?.body)), { entries });
    assert.equal(String(requests[0].input).includes("/users"), false);
  });
});

test("preserves indexed server validation errors from a rejected batch", async () => {
  await withMockedApi(422, {
    message: "The given data was invalid.",
    errors: { "entries.1.code": ["This code has already been taken."] },
  }, async () => {
    await assert.rejects(
      createHarvesterMasterRecordBatch([entry("A-1"), entry("A-1")]),
      (error: unknown) => {
        assert.ok(error instanceof BatchRegistrationApiError);
        assert.equal(error.message, "The given data was invalid.");
        assert.deepEqual(error.validationErrors, { "entries.1.code": ["This code has already been taken."] });
        return true;
      },
    );
  });
});
