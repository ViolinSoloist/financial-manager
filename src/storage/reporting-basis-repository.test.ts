import { describe, expect, it } from "vitest";
import {
  defaultReportingBasis,
  isReportingBasis,
  loadReportingBasis,
  loadStoredReportingBasis,
  reportingBasisStorageKey,
  ReportingBasisStorageError,
  saveReportingBasis,
} from "./reporting-basis-repository";
import type { KeyValueStorage } from "./transaction-repository";

class MemoryStorage implements KeyValueStorage {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe("reporting basis repository", () => {
  it("defaults to cash and persists either reporting mode", () => {
    const storage = new MemoryStorage();
    expect(loadReportingBasis(storage)).toBe(defaultReportingBasis);
    expect(loadStoredReportingBasis(storage)).toBeNull();

    saveReportingBasis("accrual", storage);

    expect(loadReportingBasis(storage)).toBe("accrual");
    expect(storage.getItem(reportingBasisStorageKey)).toContain(
      '"schemaVersion":1',
    );
  });

  it("rejects incompatible or malformed values while preserving them", () => {
    const storage = new MemoryStorage();
    storage.setItem(reportingBasisStorageKey, '{"schemaVersion":1,"basis":"mixed"}');

    expect(() => loadReportingBasis(storage)).toThrow(
      ReportingBasisStorageError,
    );
    expect(storage.getItem(reportingBasisStorageKey)).toBe(
      '{"schemaVersion":1,"basis":"mixed"}',
    );
    expect(isReportingBasis("mixed")).toBe(false);
  });
});
