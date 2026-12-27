import assert from "node:assert/strict";
import test from "node:test";
import { evaluateNpmAudit } from "./audit-threshold.mjs";

const report = (overrides = {}) => ({
  metadata: {
    vulnerabilities: {
      info: 0,
      low: 0,
      moderate: 0,
      high: 0,
      critical: 0,
      total: 0,
      ...overrides
    }
  }
});

test("clean production audit passes", () => {
  const result = evaluateNpmAudit(report({ moderate: 2, low: 1, total: 3 }));
  assert.equal(result.passed, true);
  assert.deepEqual(result.blocking, []);
});

test("critical and high production findings block", () => {
  const result = evaluateNpmAudit(report({ critical: 1, high: 2, total: 3 }));
  assert.equal(result.passed, false);
  assert.deepEqual(result.blocking, [
    { severity: "critical", count: 1 },
    { severity: "high", count: 2 }
  ]);
});

test("missing severity counts fail closed", () => {
  assert.throws(
    () => evaluateNpmAudit({ metadata: {} }),
    /NPM_AUDIT_REPORT_MISSING_SEVERITY_COUNTS/
  );
});

test("invalid or negative severity counts fail closed", () => {
  assert.throws(
    () => evaluateNpmAudit(report({ high: "1" })),
    /NPM_AUDIT_INVALID_HIGH_COUNT/
  );
  assert.throws(
    () => evaluateNpmAudit(report({ critical: -1 })),
    /NPM_AUDIT_INVALID_CRITICAL_COUNT/
  );
});

test("non-object audit reports fail closed", () => {
  assert.throws(
    () => evaluateNpmAudit(null),
    /NPM_AUDIT_REPORT_MISSING_SEVERITY_COUNTS/
  );
});
