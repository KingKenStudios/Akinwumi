import { readFile } from "node:fs/promises";

const BLOCKING_SEVERITIES = ["critical", "high"];

export function evaluateNpmAudit(report) {
  const counts = report?.metadata?.vulnerabilities;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
    throw new Error("NPM_AUDIT_REPORT_MISSING_SEVERITY_COUNTS");
  }

  const summary = {};
  for (const severity of ["critical", "high", "moderate", "low", "info"]) {
    const count = counts[severity];
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`NPM_AUDIT_INVALID_${severity.toUpperCase()}_COUNT`);
    }
    summary[severity] = count;
  }

  const blocking = BLOCKING_SEVERITIES
    .filter((severity) => summary[severity] > 0)
    .map((severity) => ({ severity, count: summary[severity] }));

  return { summary, blocking, passed: blocking.length === 0 };
}

async function main() {
  const reportPath = process.argv[2];
  if (!reportPath) {
    throw new Error("USAGE: node scripts/ci/audit-threshold.mjs npm-audit.json");
  }

  const report = JSON.parse(await readFile(reportPath, "utf8"));
  const result = evaluateNpmAudit(report);
  console.log(JSON.stringify(result, null, 2));

  if (!result.passed) {
    throw new Error("DEPENDENCY_AUDIT_BLOCKED: remediate critical/high production vulnerabilities before merge.");
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
