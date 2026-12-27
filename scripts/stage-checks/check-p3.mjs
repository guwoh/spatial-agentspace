#!/usr/bin/env node
/**
 * Deterministic P3 gate check runner for Spatial AgentSpace v0.1.
 * Executes full build (TS + Vite PixiJS/React dashboard), typecheck,
 * Playwright Chromium E2E suite against the real demo Engine + PTYs,
 * zero-LLM dep audit, offline bundle audit, and verifies all 3 fresh screenshots.
 * Produces fresh artifacts/p3/verification.json from actual command outcomes.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACT_DIR = path.join(ROOT, 'artifacts/p3');
const ARTIFACT_PATH = path.join(ARTIFACT_DIR, 'verification.json');

const REQUIRED_SCREENSHOTS = [
  'artifacts/p3/overview.png',
  'artifacts/p3/terminal.png',
  'artifacts/p3/narrow.png',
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

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function runStep(id, argv, extraEnv = {}) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p3] >>> ${id}: ${argv.join(' ')}\n`);
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - t0;
  const exitCode = res.status ?? (res.error ? 127 : 1);
  const passed = exitCode === 0 && !res.error;
  process.stdout.write(
    `[check:p3] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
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

function verifyScreenshots(runStartMs) {
  const startedAt = new Date().toISOString();
  const results = [];
  const errors = [];
  for (const rel of REQUIRED_SCREENSHOTS) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) {
      errors.push(`Missing screenshot: ${rel}`);
      results.push({ path: rel, exists: false, bytes: 0, fresh: false });
      continue;
    }
    const stat = fs.statSync(full);
    const buf = fs.readFileSync(full);
    // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A) and non-trivial size
    const isPng =
      buf.length > 1024 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47;
    const fresh = stat.mtimeMs >= runStartMs - 1000;
    if (!isPng) errors.push(`Invalid or empty PNG: ${rel} (${buf.length} bytes)`);
    if (!fresh) errors.push(`Stale screenshot: ${rel}`);
    results.push({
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
    id: 'verify-screenshots',
    command: ['internal:verify-screenshots'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: errors.length === 0 ? 0 : 1,
    passed: errors.length === 0,
    error: errors.length === 0 ? null : errors.join('; '),
    screenshots: results,
  };
}

function main() {
  const runStartMs = Date.now();
  const startedAt = new Date().toISOString();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p3-report-'));
  const pwJsonPath = path.join(tmpDir, 'playwright.json');

  const checks = [];
  let allPassed = true;

  const buildStep = runStep('build', ['npm', 'run', 'build']);
  checks.push(buildStep);
  if (!buildStep.passed) allPassed = false;

  if (allPassed) {
    const tcStep = runStep('typecheck', ['npm', 'run', 'typecheck']);
    checks.push(tcStep);
    if (!tcStep.passed) allPassed = false;
  }

  let e2eSummary = null;
  if (allPassed) {
    const e2eStep = runStep(
      'playwright-e2e',
      [
        'npx',
        'playwright',
        'test',
        'tests/e2e/spatial-office.spec.ts',
        '--reporter=list,json',
      ],
      { PLAYWRIGHT_JSON_OUTPUT_NAME: pwJsonPath },
    );
    if (fs.existsSync(pwJsonPath)) {
      try {
        const rep = JSON.parse(fs.readFileSync(pwJsonPath, 'utf8'));
        const stats = rep.stats ?? {};
        e2eSummary = {
          expected: stats.expected ?? 0,
          unexpected: stats.unexpected ?? 0,
          flaky: stats.flaky ?? 0,
          skipped: stats.skipped ?? 0,
          durationMs: stats.duration ?? e2eStep.durationMs,
        };
        e2eStep.tests = e2eSummary;
      } catch {
        // ignore JSON parse failure
      }
    }
    checks.push(e2eStep);
    if (!e2eStep.passed) allPassed = false;
  }

  const llmAudit = auditZeroLlmDeps();
  checks.push(llmAudit);
  if (!llmAudit.passed) allPassed = false;

  const bundleAudit = auditOfflineDashboardBundle();
  checks.push(bundleAudit);
  if (!bundleAudit.passed) allPassed = false;

  const shotAudit = verifyScreenshots(runStartMs);
  checks.push(shotAudit);
  if (!shotAudit.passed) allPassed = false;

  fs.rmSync(tmpDir, { recursive: true, force: true });

  const finishedAt = new Date().toISOString();
  const artifact = {
    schemaVersion: 1,
    phase: 'P3',
    title: 'Spatial office + E2E UI',
    startedAt,
    finishedAt,
    passed: allPassed,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    acceptanceIdsCovered: ['A13', 'A14'],
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: checks.filter((c) => !c.passed).length,
      e2e: e2eSummary,
      zeroLlmControlPlane: llmAudit.passed,
      offlineDashboardBundle: bundleAudit.passed,
      screenshotsVerified: shotAudit.passed,
    },
    checks,
  };

  atomicWriteJson(ARTIFACT_PATH, artifact);

  if (!allPassed) {
    process.stderr.write('[check:p3] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p3] PASS\n');
}

main();
