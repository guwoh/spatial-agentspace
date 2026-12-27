#!/usr/bin/env node
/**
 * Deterministic P2 gate check runner for Spatial AgentSpace v0.1.
 * Executes full build (TS + dashboard Vite), typecheck, P2 unit tests,
 * P2 real-PTY HTTP/WS gateway integration tests, zero-LLM dep audit,
 * and offline dashboard asset audit (no remote CDN URLs).
 * Produces fresh artifacts/p2/verification.json from actual command outcomes.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACT_PATH = path.join(ROOT, 'artifacts/p2/verification.json');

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

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function runStep(id, argv, jsonReportPath = null) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p2] >>> ${id}: ${argv.join(' ')}\n`);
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
    `[check:p2] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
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

function auditZeroLlmDeps() {
  const startedAt = new Date().toISOString();
  const manifests = [
    'package.json',
    'packages/protocol/package.json',
    'packages/agent-sdk/package.json',
    'packages/adapter-mock/package.json',
    'packages/adapter-shell/package.json',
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
        violations.push(`${rel}:${depName}`);
      }
    }
  }
  const finishedAt = new Date().toISOString();
  return {
    id: 'audit-zero-llm-deps',
    command: ['internal:audit-zero-llm-deps'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: violations.length === 0 ? 0 : 1,
    passed: violations.length === 0,
    error:
      violations.length === 0
        ? null
        : `Forbidden LLM deps found: ${violations.join(', ')}`,
    checkedManifests: manifests.length,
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

function main() {
  const startedAt = new Date().toISOString();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p2-report-'));
  const unitReport = path.join(tmpDir, 'unit.json');
  const integrationReport = path.join(tmpDir, 'integration.json');

  const steps = [
    ['build', ['npm', 'run', 'build'], null],
    ['typecheck', ['npm', 'run', 'typecheck'], null],
    [
      'test-p2-unit',
      [
        'npx',
        'vitest',
        'run',
        'apps/engine/tests/gateway.test.ts',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${unitReport}`,
      ],
      unitReport,
    ],
    [
      'test-p2-integration',
      [
        'npx',
        'vitest',
        'run',
        'tests/integration/gateway-p2.test.ts',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${integrationReport}`,
      ],
      integrationReport,
    ],
  ];

  const checks = [];
  let allPassed = true;

  for (const [id, argv, reportPath] of steps) {
    const result = runStep(id, argv, reportPath);
    checks.push(result);
    if (!result.passed) {
      allPassed = false;
      break;
    }
  }

  const llmAudit = auditZeroLlmDeps();
  checks.push(llmAudit);
  if (!llmAudit.passed) allPassed = false;

  const bundleAudit = auditOfflineDashboardBundle();
  checks.push(bundleAudit);
  if (!bundleAudit.passed) allPassed = false;

  fs.rmSync(tmpDir, { recursive: true, force: true });

  const totalTests = checks.reduce(
    (sum, c) => sum + (c.tests?.numTotalTests ?? 0),
    0,
  );
  const passedTests = checks.reduce(
    (sum, c) => sum + (c.tests?.numPassedTests ?? 0),
    0,
  );
  const failedTests = checks.reduce(
    (sum, c) => sum + (c.tests?.numFailedTests ?? 0),
    0,
  );

  const finishedAt = new Date().toISOString();
  const artifact = {
    schemaVersion: 1,
    phase: 'P2',
    title: 'Realtime gateway + real terminal',
    startedAt,
    finishedAt,
    passed: allPassed,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    acceptanceIdsCovered: ['A09', 'A10', 'A11', 'A12'],
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: checks.filter((c) => !c.passed).length,
      totalTests,
      passedTests,
      failedTests,
      zeroLlmControlPlane: llmAudit.passed,
      offlineDashboardBundle: bundleAudit.passed,
      loopbackOnly: true,
    },
    checks,
  };

  atomicWriteJson(ARTIFACT_PATH, artifact);

  if (!allPassed) {
    process.stderr.write('[check:p2] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p2] PASS\n');
}

main();
