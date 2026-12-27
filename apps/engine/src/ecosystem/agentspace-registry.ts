import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  EcosystemEngine,
  EcosystemKnowledgeEntry,
  EcosystemOverview,
  EcosystemSkill,
  EcosystemWorkflow,
} from '@spatial-agentspace/protocol';

export const DEFAULT_AGENTSPACE_ROOT = path.join(os.homedir(), 'Documents', 'agentspace');
const MAX_DOC_BYTES = 512 * 1024;
const BLOCKED_DOC_BASENAMES = new Set([
  '.env',
  '.env.local',
  'auth.json',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
]);
const BLOCKED_DOC_EXTENSIONS = new Set(['.key', '.pem', '.p12', '.pfx']);

export interface ReadDocResult {
  ok: true;
  path: string;
  sizeBytes: number;
  content: string;
}

export interface ReadDocError {
  ok: false;
  code: 'UNAUTHORIZED' | 'INVALID_SCHEMA' | 'UNSUPPORTED';
  statusCode: number;
  message: string;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    const inner = trimmed.slice(1, -1);
    return trimmed.startsWith('"')
      ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
      : inner.replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineYamlArray(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === quote && inner[i - 1] !== '\\') {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ',') {
      const val = unquoteYamlScalar(current);
      if (val) items.push(val);
      current = '';
    } else {
      current += ch;
    }
  }
  const last = unquoteYamlScalar(current);
  if (last) items.push(last);
  return items;
}

/**
 * Deterministic zero-dependency parser for ENGINE_REGISTRY.yaml `engines:` list.
 * Supports top-level scalar fields, inline arrays `[...]`, multi-line `- item` arrays,
 * and nested maps (e.g. `verification.status`).
 */
export function parseEngineRegistryYaml(content: string): EcosystemEngine[] {
  const lines = content.split(/\r?\n/);
  const engines: EcosystemEngine[] = [];
  let inEnginesSection = false;
  let current: {
    id: string;
    version: string;
    classification: string;
    layer: string;
    location: string;
    entrypoint: string;
    cli?: string;
    description: string;
    usage?: string;
    dependencies: string[];
    verificationStatus?: string;
  } | null = null;
  let activeSubSection: string | null = null;

  const flush = () => {
    if (current && current.id) {
      engines.push({
        id: current.id,
        version: current.version || '0.0.0',
        classification: current.classification || 'Unknown',
        layer: current.layer || 'core',
        location: current.location || '',
        entrypoint: current.entrypoint || '',
        ...(current.cli ? { cli: current.cli } : {}),
        description: current.description || '',
        ...(current.usage ? { usage: current.usage } : {}),
        dependencies: current.dependencies,
        ...(current.verificationStatus
          ? { verificationStatus: current.verificationStatus }
          : {}),
      });
    }
    current = null;
    activeSubSection = null;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trimStart().startsWith('#')) {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    if (indent === 0) {
      if (trimmed === 'engines:') {
        inEnginesSection = true;
        continue;
      }
      if (inEnginesSection) {
        flush();
        inEnginesSection = false;
      }
      continue;
    }

    if (!inEnginesSection) continue;

    // Start of a new engine item: "  - id: ..."
    if (indent === 2 && trimmed.startsWith('- ')) {
      flush();
      current = {
        id: '',
        version: '',
        classification: '',
        layer: '',
        location: '',
        entrypoint: '',
        description: '',
        dependencies: [],
      };
      const rest = trimmed.slice(2).trim();
      const colonIdx = rest.indexOf(':');
      if (colonIdx > 0) {
        const key = rest.slice(0, colonIdx).trim();
        const val = unquoteYamlScalar(rest.slice(colonIdx + 1));
        if (key === 'id') current.id = val;
      }
      continue;
    }

    if (!current) continue;

    // Engine-level property (indent 4)
    if (indent === 4) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const rawVal = trimmed.slice(colonIdx + 1).trim();
      activeSubSection = key;

      if (!rawVal) continue;

      if (key === 'dependencies') {
        if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
          current.dependencies = parseInlineYamlArray(rawVal);
        }
        continue;
      }

      const val = unquoteYamlScalar(rawVal);
      switch (key) {
        case 'id':
          current.id = val;
          break;
        case 'version':
          current.version = val;
          break;
        case 'classification':
          current.classification = val;
          break;
        case 'layer':
          current.layer = val;
          break;
        case 'location':
          current.location = val;
          break;
        case 'entrypoint':
          current.entrypoint = val;
          break;
        case 'cli':
          current.cli = val;
          break;
        case 'description':
          current.description = val;
          break;
        case 'usage':
          current.usage = val;
          break;
        default:
          break;
      }
      continue;
    }

    // Nested property or list item (indent >= 6)
    if (indent >= 6 && activeSubSection) {
      if (activeSubSection === 'dependencies' && trimmed.startsWith('- ')) {
        current.dependencies.push(unquoteYamlScalar(trimmed.slice(2)));
      } else if (activeSubSection === 'verification') {
        const colonIdx = trimmed.indexOf(':');
        if (colonIdx > 0) {
          const subKey = trimmed.slice(0, colonIdx).trim();
          const subVal = unquoteYamlScalar(trimmed.slice(colonIdx + 1));
          if (subKey === 'status') {
            current.verificationStatus = subVal;
          }
        }
      }
    }
  }

  flush();
  return engines;
}

/**
 * Parse SKILLS_INDEX.md markdown tables under ## category headings.
 */
export function parseSkillsIndexMarkdown(
  content: string,
  agentspaceRoot: string,
): EcosystemSkill[] {
  const lines = content.split(/\r?\n/);
  const skills: EcosystemSkill[] = [];
  let category = 'General';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('## ')) {
      category = line.slice(3).trim();
      continue;
    }
    if (!line.startsWith('|')) continue;
    const match = /^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]+)\s*\|/.exec(line);
    if (!match) continue;

    const id = match[1]!.trim();
    const docPath = match[2]!.trim();
    const description = match[3]!.trim();
    const fullPath = path.resolve(agentspaceRoot, docPath);
    const exists = fs.existsSync(fullPath);

    skills.push({
      id,
      category,
      docPath,
      description,
      exists,
    });
  }

  return skills;
}

function parseWorkflowIntents(indexContent: string): Map<string, string> {
  const intents = new Map<string, string>();
  for (const rawLine of indexContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) continue;
    const parts = line
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 2) continue;
    const [intent, workflowRef] = parts;
    if (!intent || !workflowRef || intent === 'Intent' || intent.startsWith('---')) {
      continue;
    }
    const mdMatch = /([a-z0-9_-]+\.md)/i.exec(workflowRef);
    if (mdMatch) {
      intents.set(mdMatch[1]!, intent);
    }
  }
  return intents;
}

export interface AgentSpaceRegistryOptions {
  agentspaceRoot?: string;
}

/**
 * Zero-LLM, read-only filesystem-backed AgentSpace Ecosystem Registry.
 * Indexes ENGINE_REGISTRY.yaml, SKILLS_INDEX.md, core/workflows/*, and knowledge/*.
 * Enforces strict path containment inside AGENTSPACE_ROOT for document reads.
 */
export class AgentSpaceRegistry {
  readonly agentspaceRoot: string;

  constructor(options: AgentSpaceRegistryOptions = {}) {
    const rawRoot =
      options.agentspaceRoot ??
      process.env.AGENTSPACE_ROOT ??
      DEFAULT_AGENTSPACE_ROOT;
    this.agentspaceRoot = fs.existsSync(rawRoot)
      ? fs.realpathSync(rawRoot)
      : path.resolve(rawRoot);
  }

  isAvailable(): boolean {
    return (
      fs.existsSync(this.agentspaceRoot) &&
      fs.statSync(this.agentspaceRoot).isDirectory()
    );
  }

  listEngines(): EcosystemEngine[] {
    const registryPath = path.join(
      this.agentspaceRoot,
      'engines',
      'ENGINE_REGISTRY.yaml',
    );
    if (!fs.existsSync(registryPath)) return [];
    const content = fs.readFileSync(registryPath, 'utf8');
    return parseEngineRegistryYaml(content);
  }

  listSkills(): EcosystemSkill[] {
    const indexPath = path.join(this.agentspaceRoot, 'SKILLS_INDEX.md');
    if (!fs.existsSync(indexPath)) return [];
    const content = fs.readFileSync(indexPath, 'utf8');
    return parseSkillsIndexMarkdown(content, this.agentspaceRoot);
  }

  listWorkflows(): EcosystemWorkflow[] {
    const workflowsDir = path.join(this.agentspaceRoot, 'core', 'workflows');
    if (!fs.existsSync(workflowsDir) || !fs.statSync(workflowsDir).isDirectory()) {
      return [];
    }

    const indexPath = path.join(workflowsDir, 'INDEX.md');
    const intents = fs.existsSync(indexPath)
      ? parseWorkflowIntents(fs.readFileSync(indexPath, 'utf8'))
      : new Map<string, string>();

    const entries = fs
      .readdirSync(workflowsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.md'))
      .sort((a, b) => a.name.localeCompare(b.name));

    return entries.map((entry) => {
      const fullPath = path.join(workflowsDir, entry.name);
      const stat = fs.statSync(fullPath);
      const text = fs.readFileSync(fullPath, 'utf8');
      const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
      const id = entry.name.replace(/\.md$/i, '');
      const intent = intents.get(entry.name);
      return {
        id,
        title: heading ?? id,
        docPath: path.posix.join('core/workflows', entry.name),
        ...(intent ? { intent } : {}),
        sizeBytes: stat.size,
      };
    });
  }

  listKnowledge(): EcosystemKnowledgeEntry[] {
    const knowledgeDir = path.join(this.agentspaceRoot, 'knowledge');
    if (!fs.existsSync(knowledgeDir) || !fs.statSync(knowledgeDir).isDirectory()) {
      return [];
    }

    const results: EcosystemKnowledgeEntry[] = [];

    const contextsDir = path.join(knowledgeDir, 'contexts');
    if (fs.existsSync(contextsDir) && fs.statSync(contextsDir).isDirectory()) {
      const entries = fs
        .readdirSync(contextsDir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const fullPath = path.join(contextsDir, entry.name);
        if (entry.isDirectory()) {
          const filesCount = fs.readdirSync(fullPath).length;
          const briefCandidate = path.join(fullPath, 'BRIEF.md');
          const readmeCandidate = path.join(fullPath, 'README.md');
          const preferredDoc = fs.existsSync(briefCandidate)
            ? path.posix.join('knowledge/contexts', entry.name, 'BRIEF.md')
            : fs.existsSync(readmeCandidate)
              ? path.posix.join('knowledge/contexts', entry.name, 'README.md')
              : path.posix.join('knowledge/contexts', entry.name);
          results.push({
            id: `context:${entry.name}`,
            kind: 'context',
            name: entry.name,
            docPath: preferredDoc,
            isDirectory: true,
            filesCount,
          });
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          results.push({
            id: `doc:${entry.name.replace(/\.md$/i, '')}`,
            kind: 'doc',
            name: entry.name,
            docPath: path.posix.join('knowledge/contexts', entry.name),
            isDirectory: false,
            filesCount: 1,
          });
        }
      }
    }

    const researchLabDir = path.join(knowledgeDir, 'research-lab');
    if (fs.existsSync(researchLabDir) && fs.statSync(researchLabDir).isDirectory()) {
      const entries = fs
        .readdirSync(researchLabDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith('.md'))
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        results.push({
          id: `research-lab:${entry.name.replace(/\.md$/i, '')}`,
          kind: 'research-lab',
          name: entry.name,
          docPath: path.posix.join('knowledge/research-lab', entry.name),
          isDirectory: false,
          filesCount: 1,
        });
      }
    }

    return results;
  }

  getOverview(): EcosystemOverview {
    const available = this.isAvailable();
    const engines = available ? this.listEngines() : [];
    const skills = available ? this.listSkills() : [];
    const workflows = available ? this.listWorkflows() : [];
    const knowledge = available ? this.listKnowledge() : [];

    let architectureSummary: string | null = null;
    if (available) {
      const archPath = path.join(this.agentspaceRoot, 'ARCHITECTURE.md');
      if (fs.existsSync(archPath)) {
        architectureSummary = fs
          .readFileSync(archPath, 'utf8')
          .slice(0, 4000);
      }
    }

    return {
      agentspaceRoot: this.agentspaceRoot,
      available,
      counts: {
        engines: engines.length,
        skills: skills.length,
        workflows: workflows.length,
        knowledge: knowledge.length,
      },
      architectureSummary,
      indexedAt: new Date().toISOString(),
    };
  }

  /**
   * Read a documentation file strictly contained inside AGENTSPACE_ROOT.
   * Rejects absolute paths, path traversal (`..`), null bytes, symlink escapes,
   * sensitive credential filenames, directories, and oversized files.
   */
  readDoc(relativePath: string): ReadDocResult | ReadDocError {
    if (!relativePath || typeof relativePath !== 'string') {
      return {
        ok: false,
        code: 'INVALID_SCHEMA',
        statusCode: 400,
        message: 'Query parameter "path" is required',
      };
    }

    if (relativePath.includes('\0') || path.isAbsolute(relativePath)) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        statusCode: 403,
        message: 'Absolute paths and null bytes are forbidden',
      };
    }

    if (!this.isAvailable()) {
      return {
        ok: false,
        code: 'UNSUPPORTED',
        statusCode: 404,
        message: 'AgentSpace root is not available on disk',
      };
    }

    const rootReal = fs.realpathSync(this.agentspaceRoot);
    const candidate = path.resolve(rootReal, relativePath);
    const relFromRoot = path.relative(rootReal, candidate);

    if (
      relFromRoot === '' ||
      relFromRoot.startsWith('..') ||
      path.isAbsolute(relFromRoot)
    ) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        statusCode: 403,
        message: 'Path traversal outside AGENTSPACE_ROOT denied',
      };
    }

    if (!fs.existsSync(candidate)) {
      return {
        ok: false,
        code: 'UNSUPPORTED',
        statusCode: 404,
        message: `Document not found: ${relativePath}`,
      };
    }

    // Resolve symlinks and re-verify containment inside AGENTSPACE_ROOT
    const resolvedReal = fs.realpathSync(candidate);
    const realRel = path.relative(rootReal, resolvedReal);
    if (
      realRel === '' ||
      realRel.startsWith('..') ||
      path.isAbsolute(realRel)
    ) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        statusCode: 403,
        message: 'Symlink escape outside AGENTSPACE_ROOT denied',
      };
    }

    const base = path.basename(resolvedReal).toLowerCase();
    const ext = path.extname(resolvedReal).toLowerCase();
    if (
      BLOCKED_DOC_BASENAMES.has(base) ||
      BLOCKED_DOC_EXTENSIONS.has(ext)
    ) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        statusCode: 403,
        message: 'Access to sensitive credential files is forbidden',
      };
    }

    const stat = fs.statSync(resolvedReal);
    if (!stat.isFile()) {
      return {
        ok: false,
        code: 'INVALID_SCHEMA',
        statusCode: 400,
        message: 'Requested path is a directory, not a file',
      };
    }

    if (stat.size > MAX_DOC_BYTES) {
      return {
        ok: false,
        code: 'INVALID_SCHEMA',
        statusCode: 413,
        message: `Document exceeds max size (${MAX_DOC_BYTES} bytes)`,
      };
    }

    const content = fs.readFileSync(resolvedReal, 'utf8');
    return {
      ok: true,
      path: realRel.split(path.sep).join('/'),
      sizeBytes: stat.size,
      content,
    };
  }
}
