import type { MasterRecordBatchEntryInput } from "./api";
import { composeCanonicalFullName, isValidMiddleInitial, normalizeMiddleInitial } from "./structured-person-name.ts";

export type MasterRecordRegistrationField = "code" | "first_name" | "middle_name" | "last_name" | "contact_number" | "address" | "active" | "row";

export interface MasterRecordRegistrationEntry {
  key: string;
  code: string;
  firstName: string;
  middleName: string;
  lastName: string;
  contactNumber: string;
  address: string;
  active: boolean;
}

export type MasterRecordRegistrationErrors = Record<string, Partial<Record<MasterRecordRegistrationField, string>>>;

export function createMasterRecordRegistrationEntry(key: string): MasterRecordRegistrationEntry {
  return {
    key,
    code: "",
    firstName: "",
    middleName: "",
    lastName: "",
    contactNumber: "",
    address: "",
    active: true,
  };
}

export function hasMasterRecordRegistrationChanges(entries: MasterRecordRegistrationEntry[]): boolean {
  return entries.length > 1 || entries.some((entry) =>
    Boolean(entry.code || entry.firstName || entry.middleName || entry.lastName || entry.contactNumber || entry.address || !entry.active));
}

export function removeMasterRecordRegistrationEntry(
  entries: MasterRecordRegistrationEntry[],
  entryKey: string,
): MasterRecordRegistrationEntry[] {
  if (entries.length <= 1) return entries;

  return entries.filter((entry) => entry.key !== entryKey);
}

export function validateMasterRecordRegistrationEntries(
  entries: MasterRecordRegistrationEntry[],
  existingCodes: string[],
): MasterRecordRegistrationErrors {
  const errors: MasterRecordRegistrationErrors = {};
  const indexesByCode = new Map<string, string[]>();
  const savedCodes = new Set(existingCodes.map((code) => code.trim()));

  entries.forEach((entry) => {
    const code = entry.code.trim();
    if (!code) {
      errors[entry.key] = { ...errors[entry.key], code: "Code is required." };
    } else {
      const entryKeys = indexesByCode.get(code) ?? [];
      entryKeys.push(entry.key);
      indexesByCode.set(code, entryKeys);
      if (savedCodes.has(code)) {
        errors[entry.key] = { ...errors[entry.key], code: "This code is already assigned." };
      }
    }

    if (!entry.firstName.trim()) {
      errors[entry.key] = { ...errors[entry.key], first_name: "First Name is required." };
    }
    if (!isValidMiddleInitial(entry.middleName)) {
      errors[entry.key] = { ...errors[entry.key], middle_name: "Enter one alphabetic letter, optionally followed by a period." };
    }
    if (!entry.lastName.trim()) {
      errors[entry.key] = { ...errors[entry.key], last_name: "Last Name is required." };
    }

    const fullName = composeCanonicalFullName(entry.firstName, normalizeMiddleInitial(entry.middleName), entry.lastName);
    if (Array.from(fullName).length > 120) {
      errors[entry.key] = { ...errors[entry.key], last_name: "The combined name must not exceed 120 characters." };
    }
  });

  indexesByCode.forEach((entryKeys) => {
    if (entryKeys.length > 1) {
      entryKeys.forEach((entryKey) => {
        errors[entryKey] = { ...errors[entryKey], code: "This code is duplicated in this batch." };
      });
    }
  });

  return errors;
}

export function toMasterRecordBatchEntryInputs(
  entries: MasterRecordRegistrationEntry[],
): MasterRecordBatchEntryInput[] {
  return entries.map((entry) => ({
    code: entry.code.trim(),
    first_name: entry.firstName.trim(),
    middle_name: normalizeMiddleInitial(entry.middleName) || null,
    last_name: entry.lastName.trim(),
    contact_number: entry.contactNumber.trim(),
    address: entry.address.trim(),
    active: entry.active,
  }));
}

export function mapMasterRecordBatchValidationErrors(
  validationErrors: Record<string, string[]>,
  entries: MasterRecordRegistrationEntry[],
  fallbackMessage: string,
): { errors: MasterRecordRegistrationErrors; generalError: string } {
  const errors: MasterRecordRegistrationErrors = {};
  let mappedErrorCount = 0;

  Object.entries(validationErrors).forEach(([path, messages]) => {
    const match = /^entries\.(\d+)(?:\.(code|first_name|middle_name|last_name|contact_number|address|active))?$/.exec(path);
    const message = Array.isArray(messages) ? messages[0] : "";
    const entry = match ? entries[Number(match[1])] : undefined;
    if (!entry || !message) return;

    const field = (match?.[2] as MasterRecordRegistrationField | undefined) ?? "row";
    errors[entry.key] = { ...errors[entry.key], [field]: message };
    mappedErrorCount += 1;
  });

  return {
    errors,
    generalError: mappedErrorCount > 0 ? "Review the highlighted entries and try again." : fallbackMessage,
  };
}
