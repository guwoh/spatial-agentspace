#!/usr/bin/env node
/**
 * Deterministic P0 gate check runner for Spatial AgentSpace v0.1.
 * Runs real npm ci, build, typecheck, protocol tests, real PTY smoke tests, and doctor.
 * Produces/updates fresh artifacts/p0/doctor.json with actual command outcomes.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DOCTOR_ARTIFACT = path.join(ROOT, 'artifacts/p0/doctor.json');

function runStep(id, argv) {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  process.stdout.write(`\n[check:p0] >>> ${id}: ${argv.join(' ')}\n`);
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - t0;
  const exitCode = res.status ?? (res.error ? 127 : 1);
  const passed = exitCode === 0 && !res.error;
  process.stdout.write(
    `[check:p0] <<< ${id}: exit=${exitCode} durationMs=${durationMs}\n`,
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

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function main() {
  const startedAt = new Date().toISOString();
  const steps = [
    ['npm-ci', ['npm', 'ci']],
    ['build', ['npm', 'run', 'build']],
    ['typecheck', ['npm', 'run', 'typecheck']],
    ['test-protocol', ['npm', 'run', 'test:protocol']],
    ['test-pty-smoke', ['npm', 'run', 'test:pty-smoke']],
    ['doctor', ['npm', 'run', 'doctor']],
  ];

  const results = [];
  let allPassed = true;

  for (const [id, argv] of steps) {
    const result = runStep(id, argv);
    results.push(result);
    if (!result.passed) {
      allPassed = false;
      break;
    }
  }

  const finishedAt = new Date().toISOString();

  // Enrich doctor.json with actual P0 gate check results
  if (fs.existsSync(DOCTOR_ARTIFACT)) {
    const doctorData = JSON.parse(fs.readFileSync(DOCTOR_ARTIFACT, 'utf8'));
    doctorData.p0Gate = {
      startedAt,
      finishedAt,
      passed: allPassed && Boolean(doctorData.ok),
      checks: results,
    };
    atomicWriteJson(DOCTOR_ARTIFACT, doctorData);
  }

  if (!allPassed) {
    process.stderr.write('[check:p0] FAILED\n');
    process.exit(1);
  }

  process.stdout.write('[check:p0] PASS\n');
}

main();
