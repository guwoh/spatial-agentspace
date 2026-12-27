#!/usr/bin/env node
/**
 * Repeatable P6 production smoke, offline browser E2E, final screenshot capture,
 * and 60-second 3-room soak + latency/burst/RSS/host telemetry script.
 *
 * Outputs:
 *   - artifacts/final/metrics.json
 *   - artifacts/final/overview.png
 *   - artifacts/final/terminal.png
 *   - artifacts/final/narrow.png
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ARTIFACTS_FINAL_DIR = path.join(ROOT, 'artifacts/final');
const METRICS_PATH = path.join(ARTIFACTS_FINAL_DIR, 'metrics.json');

const SOAK_TARGET_MS = Number.parseInt(process.env.SAS_P6_SOAK_MS || '61000', 10);
const SAMPLE_INTERVAL_MS = 2000;
const RING_CAP_BYTES = 262144; // 256 KiB per room
const LATENCY_SAMPLES_TARGET = 32;
const P95_LATENCY_TARGET_MS = 500;
const ENGINE_RSS_TARGET_MIB = 300;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function atomicWriteJson(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function readProcessRssMiB(pid) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
    if (!match) return null;
    return Number((Number(match[1]) / 1024).toFixed(2));
  } catch {
    return null;
  }
}

function readProcessCpuTicks(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = stat.lastIndexOf(')');
    if (rparen === -1) return null;
    const fields = stat.slice(rparen + 2).trim().split(/\s+/);
    // utime = field 14 (index 11 after ')'), stime = field 15 (index 12 after ')')
    const utime = Number(fields[11] ?? 0);
    const stime = Number(fields[12] ?? 0);
    return utime + stime;
  } catch {
    return null;
  }
}

function countChildProcesses(pid) {
  try {
    const res = spawnSync('ps', ['--ppid', String(pid), '-o', 'pid='], {
      encoding: 'utf8',
    });
    if (res.status !== 0 || !res.stdout) return 0;
    return res.stdout
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0).length;
  } catch {
    return 0;
  }
}

function readHostTelemetry(targetDir) {
  let memTotalGiB = null;
  let memAvailableGiB = null;
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalMatch = /^MemTotal:\s+(\d+)\s+kB$/m.exec(meminfo);
    const availMatch = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);
    if (totalMatch) memTotalGiB = Number((Number(totalMatch[1]) / (1024 * 1024)).toFixed(2));
    if (availMatch) memAvailableGiB = Number((Number(availMatch[1]) / (1024 * 1024)).toFixed(2));
  } catch {
    // ignore
  }

  let diskFreeGiB = null;
  try {
    const st = fs.statfsSync(targetDir);
    diskFreeGiB = Number(((Number(st.bavail) * Number(st.bsize)) / (1024 ** 3)).toFixed(2));
  } catch {
    // ignore
  }

  const loadAvg = os.loadavg().map((n) => Number(n.toFixed(2)));
  const cpuCount = os.cpus().length;

  let maxTempC = null;
  const sensors = [];
  try {
    const hwmonDir = '/sys/class/hwmon';
    if (fs.existsSync(hwmonDir)) {
      for (const entry of fs.readdirSync(hwmonDir)) {
        const dir = path.join(hwmonDir, entry);
        let name = 'unknown';
        try {
          name = fs.readFileSync(path.join(dir, 'name'), 'utf8').trim();
        } catch {
          // ignore
        }
        for (const f of fs.readdirSync(dir)) {
          if (!/^temp\d+_input$/.test(f)) continue;
          try {
            const raw = Number(fs.readFileSync(path.join(dir, f), 'utf8').trim());
            if (Number.isFinite(raw) && raw > 0 && raw < 200000) {
              const tempC = Number((raw / 1000).toFixed(1));
              sensors.push({ sensor: `${name}/${f}`, tempC });
              if (maxTempC === null || tempC > maxTempC) {
                maxTempC = tempC;
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    memTotalGiB,
    memAvailableGiB,
    diskFreeGiB,
    cpuCount,
    loadAvg1m: loadAvg[0] ?? null,
    loadAvg5m: loadAvg[1] ?? null,
    loadAvg15m: loadAvg[2] ?? null,
    thermal: {
      available: maxTempC !== null,
      maxTempC,
      sensorCount: sensors.length,
      note:
        maxTempC !== null
          ? `Observed ${sensors.length} hwmon thermal sensor(s); max ${maxTempC}°C`
          : 'No readable hwmon thermal sensors available on host',
    },
  };
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(2));
}

async function waitForServerReady(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let stdoutBuf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for start-demo.mjs ready URL. stdout=${stdoutBuf} stderr=${stderrBuf}`));
    }, timeoutMs);

    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      stdoutBuf += text;
      const match = /Spatial AgentSpace URL:\s*(http:\/\/127\.0\.0\.1:\d+)/.exec(stdoutBuf);
      if (match) {
        clearTimeout(timer);
        resolve({ baseUrl: match[1], stdout: stdoutBuf });
      }
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`start-demo.mjs exited prematurely with code ${code}. stderr=${stderrBuf}`));
    });
  });
}

async function runBrowserProductionSmoke(baseUrl) {
  const consoleErrors = [];
  const pageErrors = [];
  const blockedExternalRequests = [];
  let overviewTerminalOutputFrames = 0;
  let inOverviewMode = true;

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
    });
    const page = await context.newPage();

    // Enforce strict offline mode by aborting any non-loopback network request
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (
        url.startsWith('http://127.0.0.1') ||
        url.startsWith('http://localhost') ||
        url.startsWith('ws://127.0.0.1') ||
        url.startsWith('ws://localhost') ||
        url.startsWith('data:') ||
        url.startsWith('blob:')
      ) {
        void route.continue();
      } else {
        blockedExternalRequests.push(url);
        void route.abort();
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => {
        if (typeof frame.payload !== 'string') return;
        if (inOverviewMode && frame.payload.includes('"type":"terminal.output"')) {
          overviewTerminalOutputFrames += 1;
        }
      });
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    // Wait for CONNECTED and 3 live rooms
    await page.getByTestId('connection-status').filter({ hasText: 'CONNECTED' }).waitFor({ timeout: 10000 });
    await page.locator('[data-testid="room-item-room-001"][data-room-status="IDLE"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="room-item-room-002"][data-room-status="WORKING"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="room-item-room-003"][data-room-status="WAITING_INPUT"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="spatial-canvas-host"][data-rendered-rooms="3"]').waitFor({ timeout: 10000 });

    await page.waitForTimeout(400);
    if (overviewTerminalOutputFrames !== 0) {
      throw new Error(`Overview received ${overviewTerminalOutputFrames} terminal.output frames (must be 0)`);
    }

    // 1. Capture final 1366x768 overview screenshot
    await page.screenshot({
      path: path.join(ARTIFACTS_FINAL_DIR, 'overview.png'),
      fullPage: false,
    });

    // 2. Click room-001 on canvas and execute live bash command
    inOverviewMode = false;
    const canvasHost = page.getByTestId('spatial-canvas-host');
    const hostBox = await canvasHost.boundingBox();
    const hit1 = await canvasHost.getAttribute('data-room-hit-room-001');
    if (!hostBox || !hit1) throw new Error('Missing canvas hit coordinates for room-001');
    const [h1x, h1y] = hit1.split(',').map(Number);
    await page.mouse.click(hostBox.x + h1x, hostBox.y + h1y);

    await page.locator('[data-testid="room-drawer"][data-room-id="room-001"]').waitFor({ timeout: 5000 });
    await page.getByTestId('quick-input-field').fill('echo SPATIAL_P6_PROD_OK');
    await page.getByTestId('quick-input-send').click();
    await page.locator('.xterm-rows').filter({ hasText: 'SPATIAL_P6_PROD_OK' }).waitFor({ timeout: 10000 });

    // 3. Select room-003 (WAITING_INPUT), capture final terminal.png, then manually approve
    await page.getByTestId('room-item-room-003').click();
    await page.locator('[data-testid="room-drawer"][data-room-id="room-003"]').waitFor({ timeout: 5000 });
    await page.getByTestId('prompt-banner').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.xterm-rows').filter({ hasText: '[MOCK:PROMPT]' }).waitFor({ timeout: 5000 });

    await page.screenshot({
      path: path.join(ARTIFACTS_FINAL_DIR, 'terminal.png'),
      fullPage: false,
    });

    await page.getByTestId('prompt-option-yes').click();
    await page.getByTestId('prompt-banner').waitFor({ state: 'hidden', timeout: 10000 });
    await page.locator('.xterm-rows').filter({ hasText: '[MOCK:PROMPT_ACCEPTED]' }).waitFor({ timeout: 10000 });

    // 4. Switch to 390x844 narrow viewport, verify no overflow, capture narrow.png
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.getByTestId('btn-close-drawer').click();
    await page.getByTestId('room-drawer').waitFor({ state: 'hidden', timeout: 5000 });
    const overflowOffice = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    if (!overflowOffice) throw new Error('Horizontal overflow detected on 390px narrow viewport');

    await page.getByTestId('tab-narrow-list').click();
    await page.getByTestId('room-item-room-001').waitFor({ state: 'visible', timeout: 5000 });
    await page.screenshot({
      path: path.join(ARTIFACTS_FINAL_DIR, 'narrow.png'),
      fullPage: false,
    });

    return {
      passed:
        consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        blockedExternalRequests.length === 0 &&
        overviewTerminalOutputFrames === 0,
      consoleErrors,
      pageErrors,
      blockedExternalRequests,
      overviewTerminalOutputFrames,
      ptyRoundtripVerified: true,
      manualApprovalVerified: true,
      narrowLayoutNoOverflow: overflowOffice,
      screenshots: [
        'artifacts/final/overview.png',
        'artifacts/final/terminal.png',
        'artifacts/final/narrow.png',
      ],
    };
  } finally {
    await browser.close();
  }
}

async function runSecurityProbes(baseUrl) {
  // 1. Unauthenticated /api/resources must be 401
  const unauthRes = await fetch(`${baseUrl}/api/resources`);
  const unauthStatus = unauthRes.status;

  // 2. Bad Origin on /api/auth/bootstrap must be 403
  const badOriginRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
    method: 'GET',
    headers: { Origin: 'http://evil.example' },
  });
  const badOriginStatus = badOriginRes.status;

  // 3. Unauthenticated /api/auth/bootstrap (no session cookie) must be 401
  const unauthBootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
    method: 'GET',
    headers: { Origin: baseUrl },
  });
  const unauthBootStatus = unauthBootRes.status;

  // 4. Same-origin GET / sets HttpOnly; SameSite=Strict session cookie
  const indexRes = await fetch(`${baseUrl}/`, {
    method: 'GET',
    headers: { Origin: baseUrl },
  });
  const setCookie = indexRes.headers.get('set-cookie') || '';
  const cookiePair = setCookie.split(';')[0] || '';
  const cookieFlagsOk =
    /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie);

  // 5. Same-origin GET /api/auth/bootstrap with cookie succeeds (200)
  const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap`, {
    method: 'GET',
    headers: { Origin: baseUrl, Cookie: cookiePair },
  });

  // 6. Authenticated /api/resources & /api/missions return 200
  const resourcesRes = await fetch(`${baseUrl}/api/resources`, {
    headers: { Origin: baseUrl, Cookie: cookiePair },
  });
  const resourcesBody = resourcesRes.ok ? await resourcesRes.json() : null;

  const missionsRes = await fetch(`${baseUrl}/api/missions`, {
    headers: { Origin: baseUrl, Cookie: cookiePair },
  });
  const missionsBody = missionsRes.ok ? await missionsRes.json() : null;

  const passed =
    unauthStatus === 401 &&
    badOriginStatus === 403 &&
    unauthBootStatus === 401 &&
    indexRes.status === 200 &&
    cookiePair.startsWith('sas_session=') &&
    cookieFlagsOk &&
    bootRes.status === 200 &&
    resourcesRes.status === 200 &&
    missionsRes.status === 200;

  return {
    passed,
    cookiePair,
    unauthStatus,
    badOriginStatus,
    unauthBootStatus,
    cookieFlagsOk,
    bootstrapStatus: bootRes.status,
    resourcesStatus: resourcesRes.status,
    missionsStatus: missionsRes.status,
    initialResourceGuard: resourcesBody,
    registeredMissionProfiles: missionsBody?.profiles ?? [],
  };
}

async function runSoakAndLatencyMeasurement({ baseUrl, cookiePair, serverPid, runtimeDir }) {
  const wsUrl = baseUrl.replace(/^http:/, 'ws:') + '/ws';
  const ws = new WebSocket(wsUrl, ['spatial-agentspace.v1'], {
    headers: {
      Origin: baseUrl,
      Cookie: cookiePair,
    },
  });

  const rooms = new Map();
  let reqCounter = 0;
  const pendingCommands = new Map();
  const patchListeners = [];
  const terminalSnapshotListeners = [];
  let unsubscribedTerminalFrames = 0;
  let subscribedRoomId = null;

  const sendCmd = (cmd) => {
    const requestId = `p6-req-${++reqCounter}`;
    const full = { protocolVersion: 1, requestId, ...cmd };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCommands.delete(requestId);
        reject(new Error(`Command timeout: ${cmd.type} (${requestId})`));
      }, 10000);
      pendingCommands.set(requestId, { resolve, timer });
      ws.send(JSON.stringify(full));
    });
  };

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  const snapshotReady = new Promise((resolve) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'engine.snapshot') {
        for (const r of msg.payload.rooms) {
          rooms.set(r.roomId, r);
        }
        resolve();
      } else if (msg.type === 'room.patch') {
        const cur = rooms.get(msg.roomId);
        if (cur) {
          const next = { ...cur, ...msg.payload.changes, version: msg.payload.version };
          rooms.set(msg.roomId, next);
        }
        for (const fn of [...patchListeners]) fn(msg);
      } else if (msg.type === 'command.result') {
        const entry = pendingCommands.get(msg.payload.requestId);
        if (entry) {
          clearTimeout(entry.timer);
          pendingCommands.delete(msg.payload.requestId);
          entry.resolve(msg.payload);
        }
      } else if (msg.type === 'terminal.output') {
        if (subscribedRoomId !== msg.roomId) {
          unsubscribedTerminalFrames += 1;
        }
      } else if (msg.type === 'terminal.snapshot') {
        for (const fn of [...terminalSnapshotListeners]) fn(msg);
      }
    });
  });

  await snapshotReady;

  // Ensure all 3 rooms are active for the 60s soak (room-003 completed after browser approval)
  const r3 = rooms.get('room-003');
  if (!r3 || !r3.runId || r3.status === 'DONE' || r3.status === 'CLOSED') {
    await sendCmd({
      type: 'room.start',
      roomId: 'room-003',
      payload: {
        profileId: 'demo-prompt',
        expectedVersion: r3?.version ?? 0,
      },
    });
    await delay(500);
  }

  const soakStartMono = performance.now();
  const soakStartIso = new Date().toISOString();
  const startCpuTicks = readProcessCpuTicks(serverPid);

  const rssSamplesMiB = [];
  const liveSessionCounts = [];
  const deltaLatenciesMs = [];
  let minActiveRoomsObserved = 3;

  // Phase A: Measure 32 monotonic state delta latencies on live room-001 PTY
  // Each file touch in room-001 workspace or PTY output triggers a real Engine room.patch
  const r1 = rooms.get('room-001');
  if (!r1 || !r1.runId) throw new Error('room-001 not active for latency measurement');

  for (let i = 1; i <= LATENCY_SAMPLES_TARGET; i += 1) {
    const t0 = performance.now();
    const waitPatch = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = patchListeners.indexOf(onPatch);
        if (idx >= 0) patchListeners.splice(idx, 1);
        reject(new Error(`Timed out waiting for room-001 patch #${i}`));
      }, 5000);
      const onPatch = (msg) => {
        if (msg.roomId === 'room-001') {
          clearTimeout(timer);
          const idx = patchListeners.indexOf(onPatch);
          if (idx >= 0) patchListeners.splice(idx, 1);
          resolve(performance.now() - t0);
        }
      };
      patchListeners.push(onPatch);
    });

    await sendCmd({
      type: 'terminal.input',
      roomId: 'room-001',
      runId: rooms.get('room-001').runId,
      payload: { data: `echo P6_DELTA_${i}\r` },
    });

    const elapsedMs = await waitPatch;
    deltaLatenciesMs.push(Number(elapsedMs.toFixed(2)));
    await delay(120);
  }

  // Phase B: Burst log test (>320 KiB) on room-001 -> verify 256 KiB ring buffer cap never exceeded
  await sendCmd({
    type: 'terminal.input',
    roomId: 'room-001',
    runId: rooms.get('room-001').runId,
    payload: {
      data: `node -e "for(let i=0;i<3600;i++) process.stdout.write('B'.repeat(95)+'\\n'); console.log('BURST_DONE');"\r`,
    },
  });

  // Give the burst output time to flush through PTY into the Engine ring buffer
  await delay(2500);

  // Subscribe fresh to room-001 and inspect terminal.snapshot size & truncated flag
  subscribedRoomId = 'room-001';
  const burstSnapshotPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for burst terminal.snapshot')), 8000);
    const onSnap = (msg) => {
      if (msg.roomId === 'room-001') {
        clearTimeout(timer);
        const idx = terminalSnapshotListeners.indexOf(onSnap);
        if (idx >= 0) terminalSnapshotListeners.splice(idx, 1);
        resolve(msg.payload);
      }
    };
    terminalSnapshotListeners.push(onSnap);
  });

  await sendCmd({
    type: 'terminal.subscribe',
    roomId: 'room-001',
    runId: rooms.get('room-001').runId,
    payload: {},
  });

  const burstSnap = await burstSnapshotPromise;
  const burstSnapshotBytes = Buffer.byteLength(burstSnap.data || '', 'utf8');

  // Unsubscribe so we continue verifying zero unsubscribed terminal.output frames
  await sendCmd({
    type: 'terminal.unsubscribe',
    roomId: 'room-001',
    runId: rooms.get('room-001').runId,
    payload: {},
  });
  subscribedRoomId = null;

  // Phase C: Continue 60-second soak sampling RSS, child sessions, and host resources every 2s
  while (performance.now() - soakStartMono < SOAK_TARGET_MS) {
    const rss = readProcessRssMiB(serverPid);
    if (rss !== null) rssSamplesMiB.push(rss);

    const activeRooms = Array.from(rooms.values()).filter(
      (r) => r.process?.status === 'RUNNING' && r.runId !== null,
    ).length;
    liveSessionCounts.push(activeRooms);
    if (activeRooms < minActiveRoomsObserved) {
      minActiveRoomsObserved = activeRooms;
    }

    // Keep room-002 active if it ever finished its 40 steps early (stay-alive keeps process RUNNING)
    const remaining = SOAK_TARGET_MS - (performance.now() - soakStartMono);
    if (remaining > 0) {
      await delay(Math.min(SAMPLE_INTERVAL_MS, remaining));
    }
  }

  const soakDurationMs = Math.round(performance.now() - soakStartMono);
  const endCpuTicks = readProcessCpuTicks(serverPid);
  const childCountDuringSoak = countChildProcesses(serverPid);
  const hostAfterSoak = readHostTelemetry(ROOT);

  ws.close();

  const peakRssMiB = rssSamplesMiB.length > 0 ? Math.max(...rssSamplesMiB) : null;
  const steadyRssMiB = rssSamplesMiB.length > 0 ? rssSamplesMiB[rssSamplesMiB.length - 1] : null;
  const avgRssMiB =
    rssSamplesMiB.length > 0
      ? Number((rssSamplesMiB.reduce((a, b) => a + b, 0) / rssSamplesMiB.length).toFixed(2))
      : null;

  const p50LatencyMs = percentile(deltaLatenciesMs, 50);
  const p95LatencyMs = percentile(deltaLatenciesMs, 95);
  const maxLatencyMs = deltaLatenciesMs.length > 0 ? Math.max(...deltaLatenciesMs) : null;

  const cpuTicksDelta =
    startCpuTicks !== null && endCpuTicks !== null ? endCpuTicks - startCpuTicks : null;
  // Linux USER_HZ is typically 100 ticks/sec
  const engineCpuSeconds = cpuTicksDelta !== null ? Number((cpuTicksDelta / 100).toFixed(2)) : null;

  return {
    soakStartedAt: soakStartIso,
    soakEndedAt: new Date().toISOString(),
    soakDurationMs,
    soakTargetMet: soakDurationMs >= 60000,
    minActiveRoomsObserved,
    threeLiveSessionsMaintained: minActiveRoomsObserved >= 3,
    childCountDuringSoak,
    unsubscribedTerminalFrames,
    stateDeltaLatency: {
      sampleCount: deltaLatenciesMs.length,
      p50Ms: p50LatencyMs,
      p95Ms: p95LatencyMs,
      maxMs: maxLatencyMs,
      targetP95Ms: P95_LATENCY_TARGET_MS,
      targetMet:
        deltaLatenciesMs.length >= 30 &&
        p95LatencyMs !== null &&
        p95LatencyMs <= P95_LATENCY_TARGET_MS,
    },
    burstRingBuffer: {
      capBytes: RING_CAP_BYTES,
      snapshotBytesAfterBurst: burstSnapshotBytes,
      truncated: Boolean(burstSnap.truncated),
      throughSeq: burstSnap.throughSeq,
      capNeverExceeded: burstSnapshotBytes <= RING_CAP_BYTES && Boolean(burstSnap.truncated),
    },
    engineMemory: {
      sampleCount: rssSamplesMiB.length,
      peakRssMiB,
      steadyRssMiB,
      avgRssMiB,
      targetMaxRssMiB: ENGINE_RSS_TARGET_MIB,
      targetMet: peakRssMiB !== null && peakRssMiB < ENGINE_RSS_TARGET_MIB,
    },
    engineCpu: {
      cpuSecondsOverSoak: engineCpuSeconds,
      avgCpuPercentOfOneCore:
        engineCpuSeconds !== null && soakDurationMs > 0
          ? Number(((engineCpuSeconds / (soakDurationMs / 1000)) * 100).toFixed(2))
          : null,
    },
    hostTelemetry: hostAfterSoak,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  fs.mkdirSync(ARTIFACTS_FINAL_DIR, { recursive: true });
  const tmpRuntimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spatial-as-p6-prod-'));

  let serverChild = null;
  let serverPid = null;
  let baseUrl = null;
  let allPassed = false;

  try {
    process.stdout.write('[measure-metrics] Starting production server via scripts/launch/start-demo.mjs...\n');
    serverChild = spawn(
      process.execPath,
      [path.join(ROOT, 'scripts/launch/start-demo.mjs')],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          SAS_HOST: '127.0.0.1',
          SAS_PORT: '0',
          SAS_RUNTIME_DIR: tmpRuntimeDir,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    serverPid = serverChild.pid;

    const ready = await waitForServerReady(serverChild, 15000);
    baseUrl = ready.baseUrl;
    const tokenLeakedInStdout = /sas_session=|Bearer\s+[a-f0-9]{16,}/i.test(ready.stdout);
    process.stdout.write(`[measure-metrics] Production server ready at ${baseUrl} (pid=${serverPid})\n`);

    // Verify status script
    const statusRes = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/launch/status.mjs'), '--runtime-dir', tmpRuntimeDir, '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const statusJson = statusRes.status === 0 ? JSON.parse(statusRes.stdout) : null;

    // Security & authenticated API probes
    process.stdout.write('[measure-metrics] Running security & API probes...\n');
    const security = await runSecurityProbes(baseUrl);

    // Offline Playwright browser smoke & final screenshots
    process.stdout.write('[measure-metrics] Running offline Playwright E2E smoke & capturing final screenshots...\n');
    const browserSmoke = await runBrowserProductionSmoke(baseUrl);

    // 60s 3-room soak, 32 monotonic latency samples, >320 KiB burst ring cap check
    process.stdout.write(`[measure-metrics] Running ${Math.round(SOAK_TARGET_MS / 1000)}s 3-room soak & latency/burst measurement...\n`);
    const soak = await runSoakAndLatencyMeasurement({
      baseUrl,
      cookiePair: security.cookiePair,
      serverPid,
      runtimeDir: tmpRuntimeDir,
    });

    // Clean stop via scripts/stop/stop.mjs
    process.stdout.write('[measure-metrics] Stopping production server via scripts/stop/stop.mjs...\n');
    const stopRes = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/stop/stop.mjs'), '--runtime-dir', tmpRuntimeDir],
      { cwd: ROOT, encoding: 'utf8' },
    );
    await delay(300);

    let pidAliveAfterStop = false;
    try {
      process.kill(serverPid, 0);
      pidAliveAfterStop = true;
    } catch {
      pidAliveAfterStop = false;
    }
    const pidFileRemoved = !fs.existsSync(path.join(tmpRuntimeDir, 'server.pid.json'));
    const childrenAfterStop = countChildProcesses(serverPid);

    const cleanShutdown =
      stopRes.status === 0 && !pidAliveAfterStop && pidFileRemoved && childrenAfterStop === 0;

    allPassed =
      !tokenLeakedInStdout &&
      statusRes.status === 0 &&
      security.passed &&
      browserSmoke.passed &&
      soak.soakTargetMet &&
      soak.threeLiveSessionsMaintained &&
      soak.unsubscribedTerminalFrames === 0 &&
      soak.stateDeltaLatency.targetMet &&
      soak.burstRingBuffer.capNeverExceeded &&
      soak.engineMemory.targetMet &&
      cleanShutdown;

    const metrics = {
      schemaVersion: 1,
      phase: 'P6',
      startedAt,
      finishedAt: new Date().toISOString(),
      passed: allPassed,
      nodeVersion: process.version,
      platform: `${process.platform}-${process.arch}`,
      productionLaunch: {
        baseUrl,
        serverPid,
        tokenLeakedInStdout,
        statusExitCode: statusRes.status,
        statusRunning: statusJson?.running === true && statusJson?.healthy === true,
        uptimeMsAtStatusCheck: statusJson?.health?.uptimeMs ?? null,
      },
      security: {
        passed: security.passed,
        unauthResourcesStatus: security.unauthStatus,
        badOriginBootstrapStatus: security.badOriginStatus,
        sameOriginBootstrapStatus: security.bootstrapStatus,
        authenticatedResourcesStatus: security.resourcesStatus,
        authenticatedMissionsStatus: security.missionsStatus,
        registeredMissionProfiles: security.registeredMissionProfiles,
      },
      browserSmoke,
      soak,
      shutdown: {
        stopExitCode: stopRes.status,
        pidAliveAfterStop,
        pidFileRemoved,
        childrenAfterStop,
        cleanShutdown,
      },
    };

    atomicWriteJson(METRICS_PATH, metrics);
    process.stdout.write(
      `[measure-metrics] Done: passed=${allPassed}, p95=${soak.stateDeltaLatency.p95Ms}ms, peakRSS=${soak.engineMemory.peakRssMiB}MiB, burstSnap=${soak.burstRingBuffer.snapshotBytesAfterBurst}B, soak=${soak.soakDurationMs}ms\n`,
    );

    if (!allPassed) {
      process.stderr.write('[measure-metrics] One or more P6 production smoke/metric targets FAILED.\n');
      process.exit(1);
    }
  } finally {
    // Safety net: ensure server process is never left running even on exception
    if (serverPid) {
      try {
        process.kill(serverPid, 0);
        spawnSync(
          process.execPath,
          [path.join(ROOT, 'scripts/stop/stop.mjs'), '--runtime-dir', tmpRuntimeDir],
          { cwd: ROOT, stdio: 'ignore' },
        );
      } catch {
        // already stopped
      }
    }
    if (fs.existsSync(tmpRuntimeDir)) {
      fs.rmSync(tmpRuntimeDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  process.stderr.write(
    `[measure-metrics] Fatal error: ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
  );
  process.exit(1);
});
