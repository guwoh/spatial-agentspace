#!/usr/bin/env node
/**
 * Deterministic P4 gate check runner for Spatial AgentSpace v0.1.
 * Executes build, typecheck, real-CLI adapter unit tests (versioned synthetic fixtures +
 * forbidden-flag guards), real-CLI PTY discovery & startup/stop smoke tests, and a
 * zero-LLM Control Plane dependency audit.
 * Produces fresh artifacts/p4/verification.json from actual command outcomes.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACT_PATH = path.join(ROOT, 'artifacts/p4/verification.json');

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

function runStep(id, argv, options = {}) {
  const { jsonReportPath = null, extraEnv = {} } = options;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p4] >>> ${id}: ${argv.join(' ')}\n`);
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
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
    `[check:p4] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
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

function main() {
  const startedAt = new Date().toISOString();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p4-report-'));
  const unitReport = path.join(tmpDir, 'unit.json');
  const integrationReport = path.join(tmpDir, 'integration.json');
  const smokeDetailsPath = path.join(tmpDir, 'cli-smoke.json');

  const steps = [
    { id: 'build', argv: ['npm', 'run', 'build'] },
    { id: 'typecheck', argv: ['npm', 'run', 'typecheck'] },
    {
      id: 'test-p4-unit',
      argv: [
        'npx',
        'vitest',
        'run',
        'packages/adapter-gemini/tests',
        'packages/adapter-claude/tests',
        'packages/adapter-codex/tests',
        'packages/adapter-mock/tests',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${unitReport}`,
      ],
      jsonReportPath: unitReport,
    },
    {
      id: 'test-p4-real-cli-pty-smoke',
      argv: [
        'npx',
        'vitest',
        'run',
        'tests/integration/cli-adapters-p4.test.ts',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${integrationReport}`,
      ],
      jsonReportPath: integrationReport,
      extraEnv: { P4_SMOKE_OUT: smokeDetailsPath },
    },
  ];

  const checks = [];
  let allPassed = true;

  for (const step of steps) {
    const result = runStep(step.id, step.argv, {
      jsonReportPath: step.jsonReportPath ?? null,
      extraEnv: step.extraEnv ?? {},
    });
    checks.push(result);
    if (!result.passed) {
      allPassed = false;
      break;
    }
  }

  const llmAudit = auditZeroLlmDeps();
  checks.push(llmAudit);
  if (!llmAudit.passed) {
    allPassed = false;
  }

  let cliSmoke = null;
  if (fs.existsSync(smokeDetailsPath)) {
    try {
      cliSmoke = JSON.parse(fs.readFileSync(smokeDetailsPath, 'utf8'));
    } catch {
      cliSmoke = null;
    }
  }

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
    phase: 'P4',
    title: 'Real CLI adapter smoke',
    startedAt,
    finishedAt,
    passed: allPassed,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    acceptanceIdsCovered: ['A05', 'A11', 'A15'],
    distinction: {
      fixtureAdapters: ['mock'],
      shellAdapters: ['shell'],
      realCliAdapters: ['gemini', 'claude', 'codex'],
      syntheticTranscriptFixtures: [
        'fixtures/transcripts/gemini-0.71.1.synthetic.json',
        'fixtures/transcripts/claude-2.1.336.synthetic.json',
        'fixtures/transcripts/codex-0.166.0.synthetic.json',
      ],
      liveModelInference: 'NOT_RUN (optional per P4 spec; zero paid LLM calls invoked)',
    },
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: checks.filter((c) => !c.passed).length,
      totalTests,
      passedTests,
      failedTests,
      zeroLlmControlPlane: llmAudit.passed,
      realCliStartupSuccessCount: cliSmoke?.realStartupSuccessCount ?? 0,
    },
    realCliSmoke: cliSmoke?.clis ?? [],
    checks,
  };

  atomicWriteJson(ARTIFACT_PATH, artifact);

  if (!allPassed) {
    process.stderr.write('[check:p4] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p4] PASS\n');
}

main();
