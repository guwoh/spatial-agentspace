import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { AgentProfileConfig } from '@spatial-agentspace/agent-sdk';
import { AgentSpaceRegistry } from './ecosystem/agentspace-registry.js';
import { DevSpaceBridge } from './ecosystem/devspace-bridge.js';
import { EngineCore } from './engine.js';
import { RealtimeGateway } from './gateway/realtime-gateway.js';
import {
  DagScheduler,
  type MissionSpec,
} from './orchestration/dag-scheduler.js';
import {
  ResourceGuard,
  type ResourcePolicy,
} from './orchestration/resource-guard.js';
import type { RoomInitConfig } from './state/room-state-machine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../../..');

export interface LaunchOptions {
  host?: string;
  port?: number;
  runtimeDir?: string;
  dbPath?: string;
  workspaceRoot?: string;
  agentspaceRoot?: string;
  staticDir?: string;
  authToken?: string;
  autoStartDemo?: boolean;
  autoResumePrevious?: boolean;
  resourcePolicy?: Partial<ResourcePolicy>;
}

export async function startLocalServer(options: LaunchOptions = {}): Promise<{
  engine: EngineCore;
  scheduler: DagScheduler;
  resourceGuard: ResourceGuard;
  ecosystemRegistry: AgentSpaceRegistry;
  devSpaceBridge: DevSpaceBridge;
  gateway: RealtimeGateway;
  address: { host: string; port: number; baseUrl: string; wsUrl: string };
  shutdown: () => Promise<void>;
}> {
  const runtimeDir = path.resolve(
    options.runtimeDir ?? process.env.SAS_RUNTIME_DIR ?? path.join(PROJECT_ROOT, 'runtime'),
  );
  const workspaceRoot = options.workspaceRoot ?? path.join(runtimeDir, 'workspaces');
  const ws1 = path.join(workspaceRoot, 'room-shell');
  const ws2 = path.join(workspaceRoot, 'room-worker');
  const ws3 = path.join(workspaceRoot, 'room-prompt');
  const wsDag1 = path.join(workspaceRoot, 'dag-job1');
  const wsDag2 = path.join(workspaceRoot, 'dag-job2');
  const wsDag3 = path.join(workspaceRoot, 'dag-job3');
  for (const dir of [ws1, ws2, ws3, wsDag1, wsDag2, wsDag3]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const mockScript = path.join(PROJECT_ROOT, 'fixtures/agents/mock-agent.mjs');
  const profiles: AgentProfileConfig[] = [
    {
      profileId: 'demo-shell',
      adapter: 'shell',
      cwd: ws1,
      executable: process.env.SHELL || '/bin/bash',
      args: ['--noprofile', '--norc', '-i'],
    },
    {
      profileId: 'demo-work',
      adapter: 'mock',
      cwd: ws2,
      executable: process.execPath,
      args: [mockScript, '--mode', 'work', '--step-ms', '1500', '--steps', '40', '--task', 'fixture-build', '--stay-alive'],
    },
    {
      profileId: 'demo-prompt',
      adapter: 'mock',
      cwd: ws3,
      executable: process.execPath,
      args: [mockScript, '--mode', 'prompt', '--step-ms', '200', '--task', 'apply-patch', '--prompt-id', 'prompt-demo-1'],
    },
    {
      profileId: 'dag-job1',
      adapter: 'mock',
      cwd: wsDag1,
      executable: process.execPath,
      args: [mockScript, '--mode', 'done', '--step-ms', '50', '--task', 'dag-job1'],
    },
    {
      profileId: 'dag-job2',
      adapter: 'mock',
      cwd: wsDag2,
      executable: process.execPath,
      args: [mockScript, '--mode', 'done', '--step-ms', '50', '--task', 'dag-job2'],
    },
    {
      profileId: 'dag-job3',
      adapter: 'mock',
      cwd: wsDag3,
      executable: process.execPath,
      args: [mockScript, '--mode', 'done', '--step-ms', '50', '--task', 'dag-job3'],
    },
  ];

  const rooms: RoomInitConfig[] = [
    {
      roomId: 'room-001',
      agentId: 'shell-01',
      name: 'Interactive Shell',
      adapter: 'shell',
      defaultProfileId: 'demo-shell',
      floorKey: 'default',
      position: { x: 0, y: 0 },
    },
    {
      roomId: 'room-002',
      agentId: 'worker-01',
      name: 'Build Worker',
      adapter: 'mock',
      defaultProfileId: 'demo-work',
      floorKey: 'default',
      position: { x: 1, y: 0 },
    },
    {
      roomId: 'room-003',
      agentId: 'reviewer-01',
      name: 'Approval Gate',
      adapter: 'mock',
      defaultProfileId: 'demo-prompt',
      floorKey: 'default',
      position: { x: 0, y: 1 },
    },
  ];

  const dbPath = options.dbPath ?? path.join(runtimeDir, 'engine.sqlite');
  const staticDir = options.staticDir ?? path.join(PROJECT_ROOT, 'apps/dashboard/dist');

  const ecosystemRegistry = new AgentSpaceRegistry({
    agentspaceRoot: options.agentspaceRoot,
  });
  const initialAllowedRoots = [workspaceRoot, PROJECT_ROOT];
  const docsDir = path.join(os.homedir(), 'Documents');
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    initialAllowedRoots.push(docsDir);
  }
  if (ecosystemRegistry.isAvailable()) {
    initialAllowedRoots.push(ecosystemRegistry.agentspaceRoot);
  }
  const devSpaceBridge = new DevSpaceBridge({
    agentspaceRoot: ecosystemRegistry.agentspaceRoot,
    extraWorkspaceRoots: initialAllowedRoots,
  });
  for (const ws of devSpaceBridge.listWorkspaces()) {
    if (ws.exists && !initialAllowedRoots.includes(ws.path)) {
      initialAllowedRoots.push(ws.path);
    }
  }

  const engine = new EngineCore({
    dbPath,
    allowedWorkspaceRoots: initialAllowedRoots,
    profiles,
    rooms,
    maxConcurrentSessions: 8,
    stallCheckIntervalMs: 5000,
  });

  const resourceGuard = new ResourceGuard({
    targetDir: runtimeDir,
    policy: options.resourcePolicy,
  });

  const scheduler = new DagScheduler({
    engine,
    resourceGuard,
    allowedWorkspaceRoots: [workspaceRoot],
  });

  // Register declarative demo DAG mission profile (job1 -> job2 + independent job3)
  const demoMission: MissionSpec = {
    missionProfile: 'demo-dag',
    name: 'Demo Fixture DAG (job1 -> job2, independent job3)',
    maxConcurrency: 3,
    tasks: [
      {
        id: 'job1',
        name: 'Prepare Fixture Artifact',
        profileId: 'dag-job1',
        workspace: wsDag1,
        dependsOn: [],
        priority: 10,
        maxRetries: 1,
        timeoutMs: 15000,
        acceptanceGate: {
          executable: process.execPath,
          args: [
            '-e',
            "const fs=require('node:fs'); fs.writeFileSync('job1-gate.ok', new Date().toISOString()+'\\n'); console.log('job1 gate ok');",
          ],
          timeoutMs: 5000,
        },
      },
      {
        id: 'job2',
        name: 'Verify Downstream Artifact',
        profileId: 'dag-job2',
        workspace: wsDag2,
        dependsOn: ['job1'],
        priority: 5,
        maxRetries: 1,
        timeoutMs: 15000,
        acceptanceGate: {
          executable: process.execPath,
          args: [
            '-e',
            "const fs=require('node:fs'); fs.writeFileSync('job2-gate.ok', new Date().toISOString()+'\\n'); console.log('job2 gate ok');",
          ],
          timeoutMs: 5000,
        },
      },
      {
        id: 'job3',
        name: 'Independent Audit Branch',
        profileId: 'dag-job3',
        workspace: wsDag3,
        dependsOn: [],
        priority: 8,
        maxRetries: 1,
        timeoutMs: 15000,
        acceptanceGate: {
          executable: process.execPath,
          args: [
            '-e',
            "const fs=require('node:fs'); fs.writeFileSync('job3-gate.ok', new Date().toISOString()+'\\n'); console.log('job3 gate ok');",
          ],
          timeoutMs: 5000,
        },
      },
    ],
  };
  scheduler.registerMissionProfile(demoMission);

  const envAllowedOrigins = (process.env.SAS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const gateway = new RealtimeGateway({
    engine,
    scheduler,
    ecosystemRegistry,
    devSpaceBridge,
    host: options.host ?? process.env.SAS_HOST ?? '127.0.0.1',
    port:
      options.port ??
      (process.env.SAS_PORT ? Number.parseInt(process.env.SAS_PORT, 10) : 47831),
    authToken: options.authToken ?? process.env.SAS_AUTH_TOKEN,
    allowedOrigins: envAllowedOrigins,
    staticDir,
  });

  const address = await gateway.start();

  if (options.autoStartDemo) {
    await engine.startRoom({ roomId: 'room-001', profileId: 'demo-shell', persistForAutoResume: false });
    await engine.startRoom({ roomId: 'room-002', profileId: 'demo-work', persistForAutoResume: false });
    await engine.startRoom({ roomId: 'room-003', profileId: 'demo-prompt', persistForAutoResume: false });
  } else if (options.autoResumePrevious && engine.getAutoResumeOnBoot()) {
    const resumeResult = await engine.resumePreviousSession();
    if (resumeResult.resumed.length > 0) {
      process.stdout.write(
        `[spatial-agentspace] Auto-resumed ${resumeResult.resumed.length} room(s) from previous session\n`,
      );
    }
  }

  let closed = false;
  const shutdown = async () => {
    if (closed) return;
    closed = true;
    await scheduler.shutdown();
    await gateway.stop();
    await engine.shutdown();
  };

  return {
    engine,
    scheduler,
    resourceGuard,
    ecosystemRegistry,
    devSpaceBridge,
    gateway,
    address,
    shutdown,
  };
}

// Run when executed directly
const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const autoStartDemo = process.argv.includes('--demo');
  startLocalServer({ autoStartDemo, autoResumePrevious: !autoStartDemo })
    .then(({ address, shutdown }) => {
      // Never print raw auth token to stdout/logs
      process.stdout.write(
        `[spatial-agentspace] Engine listening at ${address.baseUrl} (loopback-only, auth enabled)\n`,
      );
      const onSignal = (sig: string) => {
        process.stdout.write(`[spatial-agentspace] Received ${sig}, shutting down...\n`);
        void shutdown().then(() => process.exit(0));
      };
      process.on('SIGINT', () => onSignal('SIGINT'));
      process.on('SIGTERM', () => onSignal('SIGTERM'));
    })
    .catch((err) => {
      process.stderr.write(
        `[spatial-agentspace] Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exit(1);
    });
}
