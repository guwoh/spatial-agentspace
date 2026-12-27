import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DevSpaceActionRequest,
  DevSpaceStatus,
  DevSpaceWorkspace,
} from '@spatial-agentspace/protocol';

const execFileAsync = promisify(execFile);

export const GEMINI_WEB_SETTINGS_URL =
  'https://gemini.google.com/customize/connectors?mcp_url=';
const GEMINI_MCP_SERVER_NAME = 'devspace';
const GEMINI_AUTH_INSTRUCTION =
  'In Gemini CLI, run /mcp auth devspace then /mcp list.';
const GOOGLE_OAUTH_REDIRECT_HOSTS = [
  'oauth-redirect.googleusercontent.com',
  'oauth-redirect-sandbox.googleusercontent.com',
  'oauth-redirect-test.googleusercontent.com',
];

const DEVSPACE_CLIENTS = [
  {
    name: 'ChatGPT',
    settingsUrl: 'https://chatgpt.com/plugins',
    hint: 'In Plugins, select + -> Add custom MCP server, paste MCP URL and select OAuth.',
  },
  {
    name: 'Claude',
    settingsUrl: 'https://claude.ai/customize/connectors',
    hint: 'In Customize -> Connectors, select Add -> Custom -> Web, paste MCP URL and authenticate.',
  },
  {
    name: 'Gemini Web',
    settingsUrl: GEMINI_WEB_SETTINGS_URL,
    hint: 'Open Gemini Web connectors, paste MCP URL, and authenticate via Google OAuth.',
  },
  {
    name: 'Gemini CLI',
    settingsUrl: null,
    hint: `Register MCP in user scope, then launch Gemini CLI in a project room. ${GEMINI_AUTH_INSTRUCTION}`,
  },
];

export interface DevSpaceConfigData {
  host: string | null;
  port: number | null;
  publicBaseUrl: string | null;
  allowedRoots: string[];
}

export interface CommandExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  file: string,
  args: string[],
  options?: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv },
) => Promise<CommandExecResult>;

export type LocalMcpProber = (port: number) => Promise<string>;

export interface DevSpaceBridgeOptions {
  configPath?: string;
  geminiSettingsPath?: string;
  geminiWebDropInPath?: string;
  agentspaceRoot?: string;
  extraWorkspaceRoots?: string[];
  commandRunner?: CommandRunner;
  localMcpProber?: LocalMcpProber;
}

async function defaultCommandRunner(
  file: string,
  args: string[],
  options: { timeoutMs?: number; cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<CommandExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: options.timeoutMs ?? 4000,
      cwd: options.cwd,
      env: options.env,
      maxBuffer: 256 * 1024,
    });
    return { exitCode: 0, stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (err) {
    const e = err as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    return {
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? e.message ?? '',
    };
  }
}

/**
 * Strictly validate an HTTPS MCP endpoint URL (matching DevSpace_GUI.py & gemini_mcp.py).
 */
export function normalizeHttpsBaseUrl(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '');
  if (!value) return '';
  if (/[\s\\]/.test(value)) {
    throw new Error('MCP URL must not contain whitespace or backslashes');
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Invalid HTTPS URL for DevSpace');
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== '' && parsed.pathname !== '/' && parsed.pathname !== '/mcp')
  ) {
    throw new Error('DevSpace URL must be a clean HTTPS base URL (optionally ending in /mcp)');
  }
  return `https://${parsed.host}`;
}

export function validateMcpEndpoint(endpoint: string): string {
  const trimmed = endpoint.trim();
  if (/[\s\\]/.test(trimmed)) {
    throw new Error('MCP endpoint must not contain whitespace or backslashes');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid HTTPS MCP endpoint');
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.pathname !== '/mcp' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Gemini MCP requires a valid HTTPS URL ending with /mcp');
  }
  return trimmed;
}

/**
 * Probe the local loopback DevSpace MCP endpoint (http://127.0.0.1:<port>/mcp)
 * using JSON-RPC `initialize` without following redirects.
 */
export async function probeLocalLoopbackMcp(port: number): Promise<string> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return 'Invalid DevSpace port in config.';
  }

  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'Spatial AgentSpace Bridge', version: '0.1.0' },
    },
  });

  return new Promise<string>((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/mcp',
        method: 'POST',
        timeout: 3000,
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '')
          .split(';')[0]
          ?.trim()
          .toLowerCase();
        const wwwAuth = String(res.headers['www-authenticate'] ?? '');
        res.resume();

        if (statusCode >= 300 && statusCode < 400) {
          resolve(`HTTP ${statusCode} (redirect blocked).`);
          return;
        }
        if (
          statusCode === 401 &&
          (wwwAuth.includes('resource_metadata') ||
            wwwAuth.toLowerCase().startsWith('bearer'))
        ) {
          resolve('HTTP 401 · endpoint requires OAuth/Bearer.');
          return;
        }
        if (statusCode >= 200 && statusCode < 300) {
          if (
            contentType === 'application/json' ||
            contentType === 'text/event-stream'
          ) {
            resolve(`HTTP ${statusCode} · MCP endpoint responded (${contentType}).`);
          } else {
            resolve(`HTTP ${statusCode} · non-MCP content-type (${contentType || 'unknown'}).`);
          }
          return;
        }
        resolve(`HTTP ${statusCode} · MCP response unconfirmed.`);
      },
    );

    req.on('timeout', () => {
      req.destroy();
      resolve('Local MCP probe timed out.');
    });
    req.on('error', () => {
      resolve('Local DevSpace MCP endpoint unreachable.');
    });
    req.write(payload);
    req.end();
  });
}

function locateGeminiExecutable(): string | null {
  const pathEnv = process.env.PATH ?? '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, 'gemini');
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // continue
    }
  }

  const nvmDir = process.env.NVM_DIR || path.join(os.homedir(), '.nvm');
  const nodeVersionsDir = path.join(nvmDir, 'versions', 'node');
  if (fs.existsSync(nodeVersionsDir)) {
    const entries = fs.readdirSync(nodeVersionsDir).filter((n) => /^v\d+\.\d+\.\d+$/.test(n));
    entries.sort((a, b) => {
      const pa = a.slice(1).split('.').map(Number);
      const pb = b.slice(1).split('.').map(Number);
      for (let i = 0; i < 3; i++) {
        if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
      }
      return 0;
    });
    for (const ver of entries) {
      const candidate = path.join(nodeVersionsDir, ver, 'bin', 'gemini');
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // continue
      }
    }
  }

  return null;
}

/**
 * Inspect Gemini CLI settings.json ONLY for the `devspace` MCP server entry.
 * Never returns or surfaces credential contents.
 */
export function inspectGeminiMcpRegistration(
  endpoint: string | null,
  settingsPath: string,
): 'missing' | 'registered' | 'conflict' | 'unavailable' {
  if (!endpoint) return 'missing';
  if (!fs.existsSync(settingsPath)) return 'missing';
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  } catch {
    return 'unavailable';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'unavailable';
  }
  const servers = (parsed as Record<string, unknown>).mcpServers;
  if (servers === undefined) return 'missing';
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    return 'unavailable';
  }
  const entry = (servers as Record<string, unknown>)[GEMINI_MCP_SERVER_NAME];
  if (entry === undefined) return 'missing';
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const rec = entry as Record<string, unknown>;
    if (!rec.command && !rec.trust) {
      const modernHttp =
        rec.httpUrl === endpoint &&
        !rec.url &&
        (rec.type === undefined || rec.type === 'http');
      const typedHttp =
        rec.url === endpoint && rec.type === 'http' && !rec.httpUrl;
      if (modernHttp || typedHttp) {
        return 'registered';
      }
    }
  }
  return 'conflict';
}

/**
 * Unified DevSpace & Gemini MCP Bridge for the loopback control plane.
 * Never reads or returns ~/.devspace/auth.json or any raw ownerToken/secrets.
 */
export class DevSpaceBridge {
  readonly configPath: string;
  readonly geminiSettingsPath: string;
  readonly geminiWebDropInPath: string;
  private readonly agentspaceRoot: string | null;
  private readonly extraWorkspaceRoots: string[];
  private readonly runCommand: CommandRunner;
  private readonly probeLocalMcp: LocalMcpProber;

  constructor(options: DevSpaceBridgeOptions = {}) {
    const home = os.homedir();
    this.configPath =
      options.configPath ?? path.join(home, '.devspace', 'config.json');
    const geminiHome = process.env.GEMINI_CLI_HOME || home;
    this.geminiSettingsPath =
      options.geminiSettingsPath ??
      path.join(geminiHome, '.gemini', 'settings.json');
    this.geminiWebDropInPath =
      options.geminiWebDropInPath ??
      path.join(
        home,
        '.config',
        'systemd',
        'user',
        'devspace.service.d',
        '70-gemini-web-oauth.conf',
      );
    this.agentspaceRoot = options.agentspaceRoot ?? null;
    this.extraWorkspaceRoots = options.extraWorkspaceRoots ?? [];
    this.runCommand = options.commandRunner ?? defaultCommandRunner;
    this.probeLocalMcp = options.localMcpProber ?? probeLocalLoopbackMcp;
  }

  readConfig(): { present: boolean; data: DevSpaceConfigData } {
    if (!fs.existsSync(this.configPath)) {
      return {
        present: false,
        data: { host: null, port: null, publicBaseUrl: null, allowedRoots: [] },
      };
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Record<
        string,
        unknown
      >;
      const host = typeof parsed.host === 'string' ? parsed.host : '127.0.0.1';
      const port =
        typeof parsed.port === 'number' &&
        Number.isInteger(parsed.port) &&
        parsed.port >= 1 &&
        parsed.port <= 65535
          ? parsed.port
          : 7676;
      let publicBaseUrl: string | null = null;
      if (typeof parsed.publicBaseUrl === 'string' && parsed.publicBaseUrl.trim()) {
        try {
          publicBaseUrl = normalizeHttpsBaseUrl(parsed.publicBaseUrl);
        } catch {
          publicBaseUrl = null;
        }
      }
      const ws = parsed.workspaces as Record<string, unknown> | undefined;
      const rawRoots = Array.isArray(ws?.allowedRoots)
        ? ws.allowedRoots.filter((r): r is string => typeof r === 'string')
        : [];
      return {
        present: true,
        data: { host, port, publicBaseUrl, allowedRoots: rawRoots },
      };
    } catch {
      return {
        present: false,
        data: { host: null, port: null, publicBaseUrl: null, allowedRoots: [] },
      };
    }
  }

  listWorkspaces(): DevSpaceWorkspace[] {
    const seen = new Set<string>();
    const workspaces: DevSpaceWorkspace[] = [];

    const add = (
      rawPath: string,
      source: DevSpaceWorkspace['source'],
    ): void => {
      const resolved = fs.existsSync(rawPath)
        ? fs.realpathSync(rawPath)
        : path.resolve(rawPath);
      if (seen.has(resolved)) return;
      seen.add(resolved);
      const exists =
        fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
      workspaces.push({
        path: resolved,
        name: path.basename(resolved) || resolved,
        exists,
        source,
      });
    };

    const { data } = this.readConfig();
    for (const root of data.allowedRoots) {
      add(root, 'devspace-config');
    }
    if (this.agentspaceRoot) {
      add(this.agentspaceRoot, 'agentspace');
    }
    for (const root of this.extraWorkspaceRoots) {
      add(root, 'engine-allowed-root');
    }

    // Discover project folders inside ~/Documents (and tools / private_projects) for 1-click selection
    const docsDir = path.join(os.homedir(), 'Documents');
    const scanDirs = [
      docsDir,
      path.join(docsDir, 'tools'),
      path.join(docsDir, 'private_projects'),
    ];
    for (const parent of scanDirs) {
      if (!fs.existsSync(parent)) continue;
      try {
        const entries = fs.readdirSync(parent, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
          const fullPath = path.join(parent, entry.name);
          add(fullPath, 'engine-allowed-root');
        }
      } catch {
        // Non-fatal if directory is unreadable
      }
    }

    return workspaces;
  }

  async getStatus(): Promise<DevSpaceStatus> {
    const { present, data } = this.readConfig();
    const port = data.port ?? 7676;
    const mcpEndpoint = data.publicBaseUrl ? `${data.publicBaseUrl}/mcp` : null;

    const svcRes = await this.runCommand('systemctl', [
      '--user',
      'is-active',
      'devspace.service',
    ]);
    const serviceState = svcRes.stdout.trim() || 'inactive';

    const localProbe = present
      ? await this.probeLocalMcp(port)
      : 'DevSpace config not found.';

    // Gemini CLI status
    const geminiExe = locateGeminiExecutable();
    const mcpState = geminiExe
      ? inspectGeminiMcpRegistration(mcpEndpoint, this.geminiSettingsPath)
      : 'unavailable';
    const geminiSummary = !geminiExe
      ? 'Gemini CLI not found on PATH or NVM.'
      : !mcpEndpoint
        ? 'Gemini CLI available · no HTTPS MCP URL configured.'
        : mcpState === 'registered'
          ? 'Gemini CLI · devspace MCP registered (auth/tools not verified).'
          : mcpState === 'conflict'
            ? 'Gemini CLI · devspace MCP has a conflicting entry; will not overwrite.'
            : mcpState === 'missing'
              ? 'Gemini CLI available · devspace MCP not registered yet.'
              : 'Gemini CLI settings unreadable; will not overwrite.';

    // Gemini Web OAuth readiness check (only checks Google redirect host allowlist, never secrets)
    const dropInPresent = fs.existsSync(this.geminiWebDropInPath);
    let oauthAllowed = false;
    let webSummary = dropInPresent
      ? 'Gemini Web · OAuth drop-in present; restart DevSpace when idle to activate.'
      : 'Gemini Web · Google OAuth callback hosts not configured.';

    const pidRes = await this.runCommand('systemctl', [
      '--user',
      'show',
      'devspace.service',
      '-p',
      'MainPID',
      '--value',
    ]);
    const pidStr = pidRes.stdout.trim();
    if (pidRes.exitCode === 0 && /^\d+$/.test(pidStr) && Number(pidStr) > 0) {
      try {
        const environBuf = fs.readFileSync(`/proc/${pidStr}/environ`);
        const prefix = 'DEVSPACE_OAUTH_ALLOWED_REDIRECT_HOSTS=';
        for (const entry of environBuf.toString('utf8').split('\0')) {
          if (entry.startsWith(prefix)) {
            const hosts = new Set(
              entry
                .slice(prefix.length)
                .split(',')
                .map((h) => h.trim())
                .filter(Boolean),
            );
            oauthAllowed = GOOGLE_OAUTH_REDIRECT_HOSTS.every((h) =>
              hosts.has(h),
            );
            if (oauthAllowed) {
              webSummary =
                'Gemini Web · Google OAuth callback hosts allowed on live DevSpace process.';
            }
            break;
          }
        }
      } catch {
        // Unable to read /proc/<pid>/environ; keep safe fallback summary
      }
    }

    return {
      configPath: this.configPath,
      configPresent: present,
      host: data.host,
      port: data.port,
      publicBaseUrl: data.publicBaseUrl,
      mcpEndpoint,
      serviceState,
      localProbe,
      geminiCli: {
        installed: geminiExe !== null,
        executable: geminiExe,
        mcpState,
        summary: geminiSummary,
      },
      geminiWeb: {
        oauthAllowed,
        dropInPresent,
        settingsUrl: GEMINI_WEB_SETTINGS_URL,
        summary: webSummary,
      },
      clients: DEVSPACE_CLIENTS,
      checkedAt: new Date().toISOString(),
    };
  }

  /**
   * Execute a strictly allowlisted DevSpace action.
   * Never exposes secrets, never overwrites conflicting MCP entries, never elevates privileges.
   */
  async executeAction(req: DevSpaceActionRequest): Promise<{
    ok: boolean;
    action: DevSpaceActionRequest['action'];
    message: string;
    detail?: Record<string, unknown>;
  }> {
    if (req.action === 'check-status') {
      const status = await this.getStatus();
      return {
        ok: true,
        action: req.action,
        message: `DevSpace service is ${status.serviceState}`,
        detail: { status },
      };
    }

    if (req.action === 'probe-local') {
      const { data } = this.readConfig();
      const port = data.port ?? 7676;
      const probe = await this.probeLocalMcp(port);
      return {
        ok: true,
        action: req.action,
        message: probe,
        detail: { port, probe },
      };
    }

    if (req.action === 'register-gemini-mcp') {
      const { data } = this.readConfig();
      const rawEndpoint =
        req.endpoint ?? (data.publicBaseUrl ? `${data.publicBaseUrl}/mcp` : '');
      if (!rawEndpoint) {
        return {
          ok: false,
          action: req.action,
          message: 'No HTTPS MCP endpoint provided or configured in DevSpace',
        };
      }
      let endpoint: string;
      try {
        endpoint = validateMcpEndpoint(rawEndpoint);
      } catch (err) {
        return {
          ok: false,
          action: req.action,
          message: err instanceof Error ? err.message : 'Invalid MCP endpoint',
        };
      }

      const geminiExe = locateGeminiExecutable();
      if (!geminiExe) {
        return {
          ok: false,
          action: req.action,
          message: 'Gemini CLI not found. Install Gemini CLI and retry.',
        };
      }

      const state = inspectGeminiMcpRegistration(
        endpoint,
        this.geminiSettingsPath,
      );
      if (state === 'conflict') {
        return {
          ok: false,
          action: req.action,
          message:
            'Conflicting "devspace" MCP entry exists in Gemini settings; refusing to overwrite.',
        };
      }
      if (state === 'registered') {
        return {
          ok: true,
          action: req.action,
          message: `Gemini MCP already registered. ${GEMINI_AUTH_INSTRUCTION}`,
          detail: { endpoint, state: 'registered' },
        };
      }

      const env = {
        ...process.env,
        PATH: `${path.dirname(geminiExe)}${path.delimiter}${process.env.PATH ?? ''}`,
      };
      const res = await this.runCommand(
        geminiExe,
        [
          'mcp',
          'add',
          '--scope',
          'user',
          '--transport',
          'http',
          GEMINI_MCP_SERVER_NAME,
          endpoint,
        ],
        { timeoutMs: 30_000, cwd: os.homedir(), env },
      );

      if (res.exitCode !== 0) {
        return {
          ok: false,
          action: req.action,
          message: 'Gemini CLI failed to register MCP server. Check `gemini mcp list`.',
        };
      }

      return {
        ok: true,
        action: req.action,
        message: `Registered Gemini MCP (user scope). ${GEMINI_AUTH_INSTRUCTION}`,
        detail: { endpoint, state: 'registered' },
      };
    }

    return {
      ok: false,
      action: req.action,
      message: 'Unsupported DevSpace action',
    };
  }
}
