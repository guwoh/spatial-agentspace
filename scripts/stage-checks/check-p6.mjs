#!/usr/bin/env node
/**
 * Deterministic P6 gate check runner for Spatial AgentSpace v0.1.
 * Full integration, production smoke, 60s 3-room soak & runtime metrics,
 * offline browser E2E + final screenshots, zero-LLM Control Plane audit,
 * and release documentation verification.
 *
 * Produces fresh:
 *   - artifacts/final/metrics.json
 *   - artifacts/final/overview.png
 *   - artifacts/final/terminal.png
 *   - artifacts/final/narrow.png
 *   - artifacts/final/verification.json
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACTS_FINAL_DIR = path.join(ROOT, 'artifacts/final');
const VERIFICATION_PATH = path.join(ARTIFACTS_FINAL_DIR, 'verification.json');
const METRICS_PATH = path.join(ARTIFACTS_FINAL_DIR, 'metrics.json');

const REQUIRED_DOCS = ['README.md', 'RELEASE_NOTES.md', 'docs/RUNBOOK.md'];
const REQUIRED_SCREENSHOTS = [
  'artifacts/final/overview.png',
  'artifacts/final/terminal.png',
  'artifacts/final/narrow.png',
];

const FORBIDDEN_LLM_PACKAGES = [
  'openai',
  '@anthropic-ai/sdk',
  '@google/genai',
  '@google/generative-ai',
  'langchain',
  '@langchain/core',
  'ai',
  'ollama',
];

const FORBIDDEN_LLM_ENDPOINTS = [
  /https?:\/\/api\.openai\.com/i,
  /https?:\/\/api\.anthropic\.com/i,
  /https?:\/\/generativelanguage\.googleapis\.com/i,
];

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function runStep(id, argv, options = {}) {
  const { jsonReportPath = null } = options;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p6] >>> ${id}: ${argv.join(' ')}\n`);
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - t0;
  const exitCode = res.status ?? (res.error ? 127 : 1);
  const passed = exitCode === 0 && !res.error;

  let testSummary = null;
  if (jsonReportPath && fs.existsSync(jsonReportPath)) {
    try {
      const report = JSON.parse(fs.readFileSync(jsonReportPath, 'utf8'));
      testSummary = {
        numTotalTestSuites: report.numTotalTestSuites ?? 0,
        numPassedTestSuites: report.numPassedTestSuites ?? 0,
        numTotalTests: report.numTotalTests ?? 0,
        numPassedTests: report.numPassedTests ?? 0,
        numFailedTests: report.numFailedTests ?? 0,
      };
    } catch {
      testSummary = null;
    }
  }

  process.stdout.write(
    `[check:p6] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
  );

  return {
    id,
    command: argv,
    startedAt,
    finishedAt,
    durationMs,
    exitCode,
    passed,
    error: res.error ? res.error.message : null,
    ...(testSummary ? { tests: testSummary } : {}),
  };
}

function walkSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function auditZeroLlmControlPlane() {
  const startedAt = new Date().toISOString();
  const manifests = [
    'package.json',
    'packages/protocol/package.json',
    'packages/agent-sdk/package.json',
    'packages/adapter-mock/package.json',
    'packages/adapter-shell/package.json',
    'packages/adapter-gemini/package.json',
    'packages/adapter-claude/package.json',
    'packages/adapter-codex/package.json',
    'apps/engine/package.json',
    'apps/dashboard/package.json',
  ];
  const violations = [];
  for (const rel of manifests) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
    const allDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {}),
      ...(pkg.optionalDependencies ?? {}),
    };
    for (const depName of Object.keys(allDeps)) {
      if (FORBIDDEN_LLM_PACKAGES.includes(depName)) {
        violations.push(`manifest:${rel}:${depName}`);
      }
    }
  }

  const sourceDirs = [
    path.join(ROOT, 'apps/engine/src'),
    path.join(ROOT, 'apps/dashboard/src'),
    path.join(ROOT, 'packages/protocol/src'),
    path.join(ROOT, 'packages/agent-sdk/src'),
  ];
  let scannedSourceFiles = 0;
  for (const dir of sourceDirs) {
    for (const file of walkSourceFiles(dir)) {
      scannedSourceFiles += 1;
      const content = fs.readFileSync(file, 'utf8');
      for (const rx of FORBIDDEN_LLM_ENDPOINTS) {
        if (rx.test(content)) {
          violations.push(`source:${path.relative(ROOT, file)}:${rx.source}`);
        }
      }
    }
  }

  const finishedAt = new Date().toISOString();
  return {
    id: 'audit-zero-llm-control-plane',
    command: ['internal:audit-zero-llm-control-plane'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: violations.length === 0 ? 0 : 1,
    passed: violations.length === 0,
    error:
      violations.length === 0
        ? null
        : `Zero-LLM Control Plane violations: ${violations.join(', ')}`,
    checkedManifests: manifests.length,
    scannedSourceFiles,
    violations,
  };
}

function auditOfflineDashboardBundle() {
  const startedAt = new Date().toISOString();
  const indexHtmlPath = path.join(ROOT, 'apps/dashboard/dist/index.html');
  const violations = [];
  if (!fs.existsSync(indexHtmlPath)) {
    violations.push('apps/dashboard/dist/index.html missing');
  } else {
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    if (/\b(?:src|href)\s*=\s*["']https?:\/\//i.test(html)) {
      violations.push('Remote HTTP/HTTPS asset reference in dist/index.html');
    }
  }
  const finishedAt = new Date().toISOString();
  return {
    id: 'audit-offline-dashboard-bundle',
    command: ['internal:audit-offline-dashboard-bundle'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: violations.length === 0 ? 0 : 1,
    passed: violations.length === 0,
    error: violations.length === 0 ? null : violations.join('; '),
    violations,
  };
}

function verifyDocsAndScreenshots(runStartMs) {
  const startedAt = new Date().toISOString();
  const errors = [];
  const docResults = [];
  for (const rel of REQUIRED_DOCS) {
    const full = path.join(ROOT, rel);
    const exists = fs.existsSync(full);
    const bytes = exists ? fs.statSync(full).size : 0;
    if (!exists || bytes < 200) {
      errors.push(`Missing or too-small required doc: ${rel}`);
    }
    docResults.push({ path: rel, exists, bytes });
  }

  const screenshotResults = [];
  for (const rel of REQUIRED_SCREENSHOTS) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) {
      errors.push(`Missing final screenshot: ${rel}`);
      screenshotResults.push({ path: rel, exists: false, bytes: 0, fresh: false });
      continue;
    }
    const stat = fs.statSync(full);
    const buf = fs.readFileSync(full);
    const isPng =
      buf.length > 1024 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;
    const fresh = stat.mtimeMs >= runStartMs - 1000;
    if (!isPng) errors.push(`Invalid PNG: ${rel}`);
    if (!fresh) errors.push(`Stale PNG: ${rel}`);
    screenshotResults.push({
      path: rel,
      exists: true,
      bytes: buf.length,
      isPng,
      fresh,
      mtime: new Date(stat.mtimeMs).toISOString(),
    });
  }

  const finishedAt = new Date().toISOString();
  return {
    id: 'verify-docs-and-screenshots',
    command: ['internal:verify-docs-and-screenshots'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: errors.length === 0 ? 0 : 1,
    passed: errors.length === 0,
    error: errors.length === 0 ? null : errors.join('; '),
    docs: docResults,
    screenshots: screenshotResults,
  };
}

function main() {
  const runStartMs = Date.now();
  const startedAt = new Date().toISOString();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p6-report-'));
  const vitestReport = path.join(tmpDir, 'vitest.json');

  const checks = [];
  let allPassed = true;

  const steps = [
    { id: 'build', argv: ['npm', 'run', 'build'] },
    { id: 'typecheck', argv: ['npm', 'run', 'typecheck'] },
    {
      id: 'test-vitest-all',
      argv: [
        'npx',
        'vitest',
        'run',
        'packages',
        'apps',
        'tests/integration',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${vitestReport}`,
      ],
      jsonReportPath: vitestReport,
    },
    {
      id: 'production-smoke-and-soak',
      argv: [process.execPath, 'scripts/stage-checks/measure-metrics.mjs'],
    },
  ];

  for (const step of steps) {
    const res = runStep(step.id, step.argv, {
      jsonReportPath: step.jsonReportPath ?? null,
    });
    checks.push(res);
    if (!res.passed) {
      allPassed = false;
      break;
    }
  }

  const llmAudit = auditZeroLlmControlPlane();
  checks.push(llmAudit);
  if (!llmAudit.passed) allPassed = false;

  const bundleAudit = auditOfflineDashboardBundle();
  checks.push(bundleAudit);
  if (!bundleAudit.passed) allPassed = false;

  const docsAndShots = verifyDocsAndScreenshots(runStartMs);
  checks.push(docsAndShots);
  if (!docsAndShots.passed) allPassed = false;

  let metricsSummary = null;
  if (fs.existsSync(METRICS_PATH)) {
    try {
      const m = JSON.parse(fs.readFileSync(METRICS_PATH, 'utf8'));
      metricsSummary = {
        passed: m.passed,
        soakDurationMs: m.soak?.soakDurationMs ?? null,
        p95LatencyMs: m.soak?.stateDeltaLatency?.p95Ms ?? null,
        peakRssMiB: m.soak?.engineMemory?.peakRssMiB ?? null,
        burstSnapshotBytes: m.soak?.burstRingBuffer?.snapshotBytesAfterBurst ?? null,
        cleanShutdown: m.shutdown?.cleanShutdown ?? false,
      };
    } catch {
      metricsSummary = null;
    }
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });

  const vitestCheck = checks.find((c) => c.id === 'test-vitest-all');
  const finishedAt = new Date().toISOString();
  const artifact = {
    schemaVersion: 1,
    phase: 'P6',
    title: 'Full integration, production smoke, release',
    startedAt,
    finishedAt,
    passed: allPassed,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    acceptanceIdsCovered: ['A12', 'A17', 'A18', 'A19', 'A20'],
    metricsArtifact: 'artifacts/final/metrics.json',
    metricsSummary,
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: checks.filter((c) => !c.passed).length,
      vitestSuites: vitestCheck?.tests?.numTotalTestSuites ?? 0,
      vitestTests: vitestCheck?.tests?.numTotalTests ?? 0,
      vitestPassedTests: vitestCheck?.tests?.numPassedTests ?? 0,
      zeroLlmControlPlane: llmAudit.passed,
      offlineDashboardBundle: bundleAudit.passed,
      docsAndScreenshotsVerified: docsAndShots.passed,
    },
    checks,
  };

  atomicWriteJson(VERIFICATION_PATH, artifact);

  if (!allPassed) {
    process.stderr.write('[check:p6] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p6] PASS\n');
}

main();
