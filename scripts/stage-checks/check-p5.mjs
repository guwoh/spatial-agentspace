#!/usr/bin/env node
/**
 * Deterministic P5 gate check runner for Spatial AgentSpace v0.1.
 * Executes build, typecheck, P5 unit tests (ResourceGuard + DagScheduler),
 * P5 integration tests (Gateway DAG + local start/status/conflict/stop scripts),
 * operational docs/unit-example presence checks, live host resource telemetry,
 * and zero-LLM Control Plane dependency audit.
 * Produces fresh artifacts/p5/verification.json from actual command outcomes.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACT_PATH = path.join(ROOT, 'artifacts/p5/verification.json');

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
  const { jsonReportPath = null } = options;
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p5] >>> ${id}: ${argv.join(' ')}\n`);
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
    `[check:p5] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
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

function verifyOperationalDeliverables() {
  const startedAt = new Date().toISOString();
  const required = [
    'docs/RUNBOOK.md',
    'config/missions/demo.json',
    'config/engine.example.json',
    'config/office.example.json',
    'config/agents.example.json',
    'scripts/launch/start-demo.mjs',
    'scripts/launch/status.mjs',
    'scripts/stop/stop.mjs',
    'deployment/systemd/spatial-agentspace.service.example',
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  const finishedAt = new Date().toISOString();
  return {
    id: 'verify-ops-deliverables',
    command: ['internal:verify-ops-deliverables'],
    startedAt,
    finishedAt,
    durationMs: 0,
    exitCode: missing.length === 0 ? 0 : 1,
    passed: missing.length === 0,
    error: missing.length === 0 ? null : `Missing files: ${missing.join(', ')}`,
    checkedFiles: required,
    missing,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p5-report-'));
  const unitReport = path.join(tmpDir, 'unit.json');
  const integrationReport = path.join(tmpDir, 'integration.json');

  const steps = [
    { id: 'build', argv: ['npm', 'run', 'build'] },
    { id: 'typecheck', argv: ['npm', 'run', 'typecheck'] },
    {
      id: 'test-p5-unit',
      argv: [
        'npx',
        'vitest',
        'run',
        'apps/engine/tests/resource-guard.test.ts',
        'apps/engine/tests/dag-scheduler.test.ts',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${unitReport}`,
      ],
      jsonReportPath: unitReport,
    },
    {
      id: 'test-p5-integration',
      argv: [
        'npx',
        'vitest',
        'run',
        'tests/integration/scheduler-ops-p5.test.ts',
        '--reporter=default',
        '--reporter=json',
        `--outputFile=${integrationReport}`,
      ],
      jsonReportPath: integrationReport,
    },
  ];

  const checks = [];
  let allPassed = true;

  for (const step of steps) {
    const result = runStep(step.id, step.argv, {
      jsonReportPath: step.jsonReportPath ?? null,
    });
    checks.push(result);
    if (!result.passed) {
      allPassed = false;
      break;
    }
  }

  const opsCheck = verifyOperationalDeliverables();
  checks.push(opsCheck);
  if (!opsCheck.passed) allPassed = false;

  const llmAudit = auditZeroLlmDeps();
  checks.push(llmAudit);
  if (!llmAudit.passed) allPassed = false;

  // Capture live host resource telemetry using the compiled ResourceGuard
  let hostResourceTelemetry = null;
  const rgDist = path.join(ROOT, 'apps/engine/dist/orchestration/resource-guard.js');
  if (fs.existsSync(rgDist)) {
    try {
      const { ResourceGuard } = await import(rgDist);
      const guard = new ResourceGuard({ targetDir: ROOT });
      hostResourceTelemetry = guard.evaluate();
    } catch (err) {
      hostResourceTelemetry = {
        error: err instanceof Error ? err.message : String(err),
      };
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
    phase: 'P5',
    title: 'Zero-token scheduler + local operations',
    startedAt,
    finishedAt,
    passed: allPassed,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    acceptanceIdsCovered: ['A16', 'A17', 'A18'],
    systemdInstalledOnHost: false,
    systemdExamplePath: 'deployment/systemd/spatial-agentspace.service.example',
    hostResourceTelemetry,
    summary: {
      totalChecks: checks.length,
      passedChecks: checks.filter((c) => c.passed).length,
      failedChecks: checks.filter((c) => !c.passed).length,
      totalTests,
      passedTests,
      failedTests,
      zeroLlmControlPlane: llmAudit.passed,
    },
    checks,
  };

  atomicWriteJson(ARTIFACT_PATH, artifact);

  if (!allPassed) {
    process.stderr.write('[check:p5] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p5] PASS\n');
}

main().catch((err) => {
  process.stderr.write(`[check:p5] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
