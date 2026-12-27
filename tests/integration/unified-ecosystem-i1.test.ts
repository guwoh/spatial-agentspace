import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  AgentSpaceRegistry,
  DevSpaceBridge,
  EngineCore,
  RealtimeGateway,
  WS_PROTOCOL_V1,
} from '../../apps/engine/src/index.js';
import type { RoomState, ServerMessage } from '@spatial-agentspace/protocol';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function connectWs(
  wsUrl: string,
  token: string,
): Promise<{ ws: WebSocket; messages: ServerMessage[] }> {
  const messages: ServerMessage[] = [];
  const ws = new WebSocket(wsUrl, [WS_PROTOCOL_V1, `auth.${token}`]);
  ws.on('message', (data) => {
    messages.push(JSON.parse(data.toString('utf8')) as ServerMessage);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  return { ws, messages };
}

async function waitForMessage(
  messages: ServerMessage[],
  predicate: (m: ServerMessage) => boolean,
  timeoutMs = 5000,
): Promise<ServerMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for expected WebSocket message');
}

describe('Stage I1 Integration: Dynamic Room CRUD + AgentSpace Registry + DevSpace Bridge', () => {
  it('supports dynamic room CRUD with SQLite persistence, WS broadcasts, ecosystem browsing, and DevSpace launch', async () => {
    const runtimeDir = makeTempDir('sas-i1-runtime-');
    const wsRoot = path.join(runtimeDir, 'workspaces');
    const projA = path.join(wsRoot, 'proj-a');
    const projB = path.join(wsRoot, 'proj-b');
    const outsideDir = makeTempDir('sas-i1-outside-');
    fs.mkdirSync(projA, { recursive: true });
    fs.mkdirSync(projB, { recursive: true });

    // Fixture AgentSpace root
    const asRoot = makeTempDir('sas-i1-agentspace-');
    fs.mkdirSync(path.join(asRoot, 'engines'), { recursive: true });
    fs.mkdirSync(path.join(asRoot, 'core', 'workflows'), { recursive: true });
    fs.mkdirSync(path.join(asRoot, 'knowledge', 'contexts', 'demo-ctx'), {
      recursive: true,
    });
    fs.writeFileSync(path.join(asRoot, 'ARCHITECTURE.md'), '# Test AgentSpace\n');
    fs.writeFileSync(
      path.join(asRoot, 'engines', 'ENGINE_REGISTRY.yaml'),
      `schema_version: 1\nengines:\n  - id: spatial-agentspace\n    version: "0.1.0"\n    classification: Reusable Engine\n    layer: core\n    location: "/tmp/spatial"\n    entrypoint: "main.js"\n    description: "Unified control plane"\n    dependencies: ["Node >= 22"]\n`,
    );
    fs.writeFileSync(
      path.join(asRoot, 'SKILLS_INDEX.md'),
      `## Core\n| Skill | Desc |\n|---|---|\n| [demo-skill](intelligence/skills/demo/SKILL.md) | Demo skill |\n`,
    );
    fs.writeFileSync(
      path.join(asRoot, 'core', 'workflows', 'software.md'),
      '# Software Workflow\n',
    );
    fs.writeFileSync(
      path.join(asRoot, 'knowledge', 'contexts', 'demo-ctx', 'BRIEF.md'),
      '# Demo Context\n',
    );

    // Fixture DevSpace config
    const devspaceDir = makeTempDir('sas-i1-devspace-');
    const devspaceConfig = path.join(devspaceDir, 'config.json');
    fs.writeFileSync(
      devspaceConfig,
      JSON.stringify({
        host: '127.0.0.1',
        port: 7676,
        publicBaseUrl: 'https://test-devspace.example.ts.net',
        workspaces: { allowedRoots: [projA, projB] },
      }),
    );

    const dbPath = path.join(runtimeDir, 'engine.sqlite');
    const engine = new EngineCore({
      dbPath,
      allowedWorkspaceRoots: [wsRoot, asRoot],
    });
    const registry = new AgentSpaceRegistry({ agentspaceRoot: asRoot });
    const bridge = new DevSpaceBridge({
      configPath: devspaceConfig,
      geminiSettingsPath: path.join(devspaceDir, 'gemini-settings.json'),
      geminiWebDropInPath: path.join(devspaceDir, 'dropin.conf'),
      agentspaceRoot: asRoot,
      extraWorkspaceRoots: [wsRoot],
      commandRunner: async () => ({ exitCode: 0, stdout: 'active\n', stderr: '' }),
      localMcpProber: async () => 'HTTP 401 · endpoint requires OAuth/Bearer.',
    });

    const gateway = new RealtimeGateway({
      engine,
      ecosystemRegistry: registry,
      devSpaceBridge: bridge,
      host: '127.0.0.1',
      port: 0,
    });
    const addr = await gateway.start();
    const token = gateway.getAuthToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    try {
      // 1. Auth enforcement on new endpoints
      const unauth = await fetch(`${addr.baseUrl}/api/ecosystem/overview`);
      expect(unauth.status).toBe(401);

      const badOrigin = await fetch(`${addr.baseUrl}/api/ecosystem/overview`, {
        headers: { ...headers, Origin: 'https://evil.example.com' },
      });
      expect(badOrigin.status).toBe(403);

      // 2. Connect WS client to observe live room CRUD broadcasts
      const { ws, messages } = await connectWs(addr.wsUrl, token);
      await waitForMessage(messages, (m) => m.type === 'engine.snapshot');

      // 3. Reject creating room outside allowedWorkspaceRoots
      const rejectedCreate = await fetch(`${addr.baseUrl}/api/rooms`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Outside Room',
          adapter: 'shell',
          cwd: outsideDir,
        }),
      });
      expect(rejectedCreate.status).toBe(403);

      // 4. Create dynamic room with autoStart: true (real PTY shell)
      const createRes = await fetch(`${addr.baseUrl}/api/rooms`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Dynamic Shell A',
          adapter: 'shell',
          cwd: projA,
          autoStart: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const createBody = (await createRes.json()) as {
        ok: boolean;
        room: RoomState;
      };
      expect(createBody.ok).toBe(true);
      const roomId = createBody.room.roomId;
      expect(createBody.room.cwd).toBe(fs.realpathSync(projA));
      expect(createBody.room.process.pid).not.toBeNull();

      const createdMsg = await waitForMessage(
        messages,
        (m) => m.type === 'room.created' && m.roomId === roomId,
      );
      expect(createdMsg.type).toBe('room.created');

      // 5. PATCH while running must be rejected (409 ALREADY_RUNNING)
      const patchWhileRunning = await fetch(
        `${addr.baseUrl}/api/rooms/${encodeURIComponent(roomId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ name: 'Should Fail' }),
        },
      );
      expect(patchWhileRunning.status).toBe(409);

      // 6. Stop room, then PATCH name/cwd/adapter -> succeeds & broadcasts room.patch
      const latestRoom = engine.getRoomState(roomId)!;
      const stopRes = await fetch(
        `${addr.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/stop`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            runId: latestRoom.runId,
            expectedVersion: latestRoom.version,
          }),
        },
      );
      expect(stopRes.status).toBe(200);

      const patchRes = await fetch(
        `${addr.baseUrl}/api/rooms/${encodeURIComponent(roomId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            name: 'Renamed Mock B',
            adapter: 'mock',
            cwd: projB,
          }),
        },
      );
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { ok: boolean; room: RoomState };
      expect(patchBody.room.name).toBe('Renamed Mock B');
      expect(patchBody.room.adapter).toBe('mock');
      expect(patchBody.room.cwd).toBe(fs.realpathSync(projB));

      const patchMsg = await waitForMessage(
        messages,
        (m) =>
          m.type === 'room.patch' &&
          m.roomId === roomId &&
          m.payload.changes.name === 'Renamed Mock B',
      );
      expect(patchMsg.type).toBe('room.patch');

      // 7. Ecosystem endpoints + path traversal rejection
      const ovRes = await fetch(`${addr.baseUrl}/api/ecosystem/overview`, {
        headers,
      });
      expect(ovRes.status).toBe(200);
      const ovJson = (await ovRes.json()) as {
        ok: boolean;
        overview: { counts: { engines: number; skills: number; workflows: number; knowledge: number } };
      };
      expect(ovJson.overview.counts.engines).toBe(1);
      expect(ovJson.overview.counts.skills).toBe(1);
      expect(ovJson.overview.counts.workflows).toBe(1);
      expect(ovJson.overview.counts.knowledge).toBe(1);

      for (const ep of ['engines', 'skills', 'workflows', 'knowledge']) {
        const r = await fetch(`${addr.baseUrl}/api/ecosystem/${ep}`, { headers });
        expect(r.status).toBe(200);
      }

      const goodDoc = await fetch(
        `${addr.baseUrl}/api/ecosystem/doc?path=ARCHITECTURE.md`,
        { headers },
      );
      expect(goodDoc.status).toBe(200);

      const badDoc = await fetch(
        `${addr.baseUrl}/api/ecosystem/doc?path=../../etc/passwd`,
        { headers },
      );
      expect(badDoc.status).toBe(403);

      // 8. DevSpace status, workspaces, actions, and launch workspace into live PTY room
      const dsStatus = await fetch(
        `${addr.baseUrl}/api/ecosystem/devspace/status`,
        { headers },
      );
      expect(dsStatus.status).toBe(200);

      const dsWs = await fetch(
        `${addr.baseUrl}/api/ecosystem/devspace/workspaces`,
        { headers },
      );
      expect(dsWs.status).toBe(200);

      const dsAction = await fetch(
        `${addr.baseUrl}/api/ecosystem/devspace/actions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ action: 'probe-local' }),
        },
      );
      expect(dsAction.status).toBe(200);

      const launchRes = await fetch(
        `${addr.baseUrl}/api/ecosystem/devspace/launch`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            workspacePath: projA,
            adapter: 'shell',
            autoStart: true,
          }),
        },
      );
      expect(launchRes.status).toBe(201);
      const launchBody = (await launchRes.json()) as {
        ok: boolean;
        room: RoomState;
      };
      const launchedId = launchBody.room.roomId;
      expect(launchBody.room.process.pid).not.toBeNull();

      // 9. DELETE running room stops PTY and broadcasts room.removed
      const delRes = await fetch(
        `${addr.baseUrl}/api/rooms/${encodeURIComponent(launchedId)}`,
        { method: 'DELETE', headers },
      );
      expect(delRes.status).toBe(200);
      const removedMsg = await waitForMessage(
        messages,
        (m) => m.type === 'room.removed' && m.roomId === launchedId,
      );
      expect(removedMsg.type).toBe('room.removed');
      expect(engine.getRoomState(launchedId)).toBeNull();

      ws.close();
    } finally {
      await gateway.stop();
      await engine.shutdown();
    }

    // 10. Verify SQLite persistence across engine restart (Renamed Mock B survived, deleted room gone)
    const engine2 = new EngineCore({
      dbPath,
      allowedWorkspaceRoots: [wsRoot, asRoot],
    });
    try {
      const persisted = engine2.listRooms();
      expect(persisted).toHaveLength(1);
      expect(persisted[0]?.name).toBe('Renamed Mock B');
      expect(persisted[0]?.defaultProfileId).toBeTruthy();
      expect(engine2.getProfile(persisted[0]!.defaultProfileId!)).toBeDefined();
    } finally {
      await engine2.shutdown();
    }
  });
});
