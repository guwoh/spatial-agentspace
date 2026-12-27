import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AgentSpaceRegistry,
  DEFAULT_AGENTSPACE_ROOT,
  parseEngineRegistryYaml,
} from '../src/ecosystem/agentspace-registry.js';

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

describe('AgentSpaceRegistry (zero-LLM filesystem index & path containment)', () => {
  it('indexes real AgentSpace root including newly registered spatial-agentspace engine', () => {
    const registry = new AgentSpaceRegistry({
      agentspaceRoot: DEFAULT_AGENTSPACE_ROOT,
    });
    expect(registry.isAvailable()).toBe(true);

    const overview = registry.getOverview();
    expect(overview.available).toBe(true);
    expect(overview.counts.engines).toBeGreaterThanOrEqual(16);
    expect(overview.counts.skills).toBeGreaterThanOrEqual(20);
    expect(overview.counts.workflows).toBeGreaterThanOrEqual(5);
    expect(overview.counts.knowledge).toBeGreaterThanOrEqual(10);
    expect(overview.architectureSummary).toContain('AgentSpace architecture');

    const engines = registry.listEngines();
    const spatial = engines.find((e) => e.id === 'spatial-agentspace');
    expect(spatial).toBeDefined();
    expect(spatial?.layer).toBe('core');
    expect(spatial?.classification).toBe('Reusable Engine');

    const doc = registry.readDoc('ARCHITECTURE.md');
    expect(doc.ok).toBe(true);
    if (doc.ok) {
      expect(doc.path).toBe('ARCHITECTURE.md');
      expect(doc.content).toContain('AgentSpace architecture');
    }
  });

  it('parses ENGINE_REGISTRY.yaml inline and multiline dependency arrays', () => {
    const yaml = `
schema_version: 1
engines:
  - id: alpha
    version: "1.2.3"
    classification: Reusable Engine
    layer: core
    location: "engines/alpha/"
    entrypoint: "engines/alpha/main.py"
    description: "Alpha engine"
    dependencies: ["Python >= 3.10", "stdlib"]
    verification:
      status: "VERIFIED"
  - id: beta
    version: "0.1.0"
    classification: Utility
    layer: utilities/test
    location: "engines/beta/"
    entrypoint: "engines/beta/run.py"
    description: "Beta engine"
    dependencies:
      - "Node >= 22"
      - "ws"
`;
    const parsed = parseEngineRegistryYaml(yaml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.id).toBe('alpha');
    expect(parsed[0]?.dependencies).toEqual(['Python >= 3.10', 'stdlib']);
    expect(parsed[0]?.verificationStatus).toBe('VERIFIED');
    expect(parsed[1]?.id).toBe('beta');
    expect(parsed[1]?.dependencies).toEqual(['Node >= 22', 'ws']);
  });

  it('rejects path traversal, absolute paths, symlink escapes, null bytes, and secret files', () => {
    const root = makeTempDir('sas-agentspace-');
    const outsideDir = makeTempDir('sas-outside-');
    const secretOutside = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(secretOutside, 'TOP_SECRET', 'utf8');
    fs.writeFileSync(path.join(root, 'SAFE.md'), '# Safe Doc\n', 'utf8');
    fs.writeFileSync(path.join(root, '.env'), 'SECRET_KEY=123\n', 'utf8');
    fs.writeFileSync(path.join(root, 'auth.json'), '{"ownerToken":"x"}\n', 'utf8');
    fs.symlinkSync(secretOutside, path.join(root, 'escape-link.md'));

    const registry = new AgentSpaceRegistry({ agentspaceRoot: root });

    // Valid doc succeeds
    const safe = registry.readDoc('SAFE.md');
    expect(safe.ok).toBe(true);

    // Traversal rejected
    const trav = registry.readDoc('../etc/passwd');
    expect(trav.ok).toBe(false);
    if (!trav.ok) {
      expect(trav.statusCode).toBe(403);
      expect(trav.code).toBe('UNAUTHORIZED');
    }

    // Absolute path rejected
    const abs = registry.readDoc('/etc/passwd');
    expect(abs.ok).toBe(false);
    if (!abs.ok) expect(abs.statusCode).toBe(403);

    // Null byte rejected
    const nul = registry.readDoc('SAFE.md\0.txt');
    expect(nul.ok).toBe(false);
    if (!nul.ok) expect(nul.statusCode).toBe(403);

    // Symlink escape rejected
    const sym = registry.readDoc('escape-link.md');
    expect(sym.ok).toBe(false);
    if (!sym.ok) {
      expect(sym.statusCode).toBe(403);
      expect(sym.message).toContain('Symlink escape');
    }

    // Sensitive files rejected
    const envRes = registry.readDoc('.env');
    expect(envRes.ok).toBe(false);
    if (!envRes.ok) expect(envRes.statusCode).toBe(403);

    const authRes = registry.readDoc('auth.json');
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) expect(authRes.statusCode).toBe(403);
  });
});
