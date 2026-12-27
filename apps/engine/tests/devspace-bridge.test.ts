import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DevSpaceBridge,
  inspectGeminiMcpRegistration,
  normalizeHttpsBaseUrl,
  validateMcpEndpoint,
} from '../src/ecosystem/devspace-bridge.js';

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

describe('DevSpaceBridge & Gemini MCP helpers', () => {
  it('validates HTTPS DevSpace base URLs and /mcp endpoints strictly', () => {
    expect(normalizeHttpsBaseUrl('https://devspace.example.ts.net/')).toBe(
      'https://devspace.example.ts.net',
    );
    expect(normalizeHttpsBaseUrl('https://devspace.example.ts.net/mcp')).toBe(
      'https://devspace.example.ts.net',
    );
    expect(() => normalizeHttpsBaseUrl('http://127.0.0.1:7676')).toThrow();
    expect(() =>
      normalizeHttpsBaseUrl('https://user:pass@devspace.example.ts.net'),
    ).toThrow();
    expect(() =>
      normalizeHttpsBaseUrl('https://devspace.example.ts.net/other'),
    ).toThrow();

    expect(validateMcpEndpoint('https://devspace.example.ts.net/mcp')).toBe(
      'https://devspace.example.ts.net/mcp',
    );
    expect(() =>
      validateMcpEndpoint('https://devspace.example.ts.net'),
    ).toThrow();
    expect(() =>
      validateMcpEndpoint('http://devspace.example.ts.net/mcp'),
    ).toThrow();
  });

  it('inspects Gemini MCP registration state without trusting command or trust:true conflicts', () => {
    const dir = makeTempDir('sas-gemini-settings-');
    const settingsPath = path.join(dir, 'settings.json');
    const endpoint = 'https://devspace.example.ts.net/mcp';

    expect(inspectGeminiMcpRegistration(endpoint, settingsPath)).toBe('missing');

    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        mcpServers: {
          devspace: { httpUrl: endpoint, type: 'http' },
        },
      }),
      'utf8',
    );
    expect(inspectGeminiMcpRegistration(endpoint, settingsPath)).toBe(
      'registered',
    );

    fs.writeFileSync(
      settingsPath,
      JSON.stringify({
        mcpServers: {
          devspace: { url: endpoint, type: 'http', trust: true },
        },
      }),
      'utf8',
    );
    expect(inspectGeminiMcpRegistration(endpoint, settingsPath)).toBe(
      'conflict',
    );
  });

  it('reads DevSpace config and discovers workspaces without ever exposing auth.json secrets', async () => {
    const dir = makeTempDir('sas-devspace-');
    const wsA = makeTempDir('sas-ws-a-');
    const configPath = path.join(dir, 'config.json');
    const authPath = path.join(dir, 'auth.json');
    const geminiSettingsPath = path.join(dir, 'gemini-settings.json');

    fs.writeFileSync(
      authPath,
      JSON.stringify({ ownerToken: 'SUPER_SECRET_OWNER_TOKEN_DO_NOT_LEAK' }),
      'utf8',
    );
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        host: '127.0.0.1',
        port: 7676,
        publicBaseUrl: 'https://demo-host.example.ts.net',
        workspaces: { allowedRoots: [wsA] },
      }),
      'utf8',
    );
    fs.writeFileSync(
      geminiSettingsPath,
      JSON.stringify({
        mcpServers: {
          devspace: {
            url: 'https://demo-host.example.ts.net/mcp',
            type: 'http',
          },
        },
      }),
      'utf8',
    );

    const bridge = new DevSpaceBridge({
      configPath,
      geminiSettingsPath,
      geminiWebDropInPath: path.join(dir, 'missing-dropin.conf'),
      commandRunner: async (_file, args) => {
        if (args.includes('is-active')) {
          return { exitCode: 0, stdout: 'active\n', stderr: '' };
        }
        return { exitCode: 1, stdout: '', stderr: '' };
      },
      localMcpProber: async (port) =>
        `HTTP 401 · endpoint requires OAuth/Bearer (port ${port}).`,
    });

    const status = await bridge.getStatus();
    expect(status.configPresent).toBe(true);
    expect(status.port).toBe(7676);
    expect(status.mcpEndpoint).toBe('https://demo-host.example.ts.net/mcp');
    expect(status.serviceState).toBe('active');
    expect(status.localProbe).toContain('HTTP 401');
    expect(JSON.stringify(status)).not.toContain('SUPER_SECRET_OWNER_TOKEN');

    const workspaces = bridge.listWorkspaces();
    expect(workspaces.some((w) => w.path === fs.realpathSync(wsA) && w.source === 'devspace-config')).toBe(
      true,
    );

    const probeAction = await bridge.executeAction({ action: 'probe-local' });
    expect(probeAction.ok).toBe(true);
    expect(probeAction.message).toContain('HTTP 401');
  });
});
