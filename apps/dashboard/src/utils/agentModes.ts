import type { DynamicAdapterId } from '@spatial-agentspace/protocol';

export interface AgentModeOption {
  id: string;
  label: string;
  flags: string[];
}

const AGY_MODES: AgentModeOption[] = [
  { id: 'default', label: 'Default', flags: [] },
  { id: 'auto', label: 'Auto (--mode auto)', flags: ['--mode', 'auto'] },
  { id: 'danger', label: 'Full Access (--dangerously-skip-permissions)', flags: ['--dangerously-skip-permissions'] },
  { id: 'accept-edits', label: 'Accept Edits (--mode accept-edits)', flags: ['--mode', 'accept-edits'] },
  { id: 'plan', label: 'Plan Only (--mode plan)', flags: ['--mode', 'plan'] },
  { id: 'sandbox', label: 'Sandbox (--sandbox)', flags: ['--sandbox'] },
];

const GEMINI_MODES: AgentModeOption[] = [
  { id: 'default', label: 'Default', flags: [] },
  { id: 'plan', label: 'Plan Only (--approval-mode plan)', flags: ['--approval-mode', 'plan'] },
  { id: 'worktree', label: 'Git Worktree (-w)', flags: ['-w'] },
  { id: 'sandbox', label: 'Sandbox (-s)', flags: ['-s'] },
];

const CLAUDE_MODES: AgentModeOption[] = [
  { id: 'default', label: 'Default', flags: [] },
  { id: 'plan', label: 'Plan Only (--permission-mode plan)', flags: ['--permission-mode', 'plan'] },
  { id: 'manual', label: 'Manual (--permission-mode manual)', flags: ['--permission-mode', 'manual'] },
];

const TERMINAL_MODES: AgentModeOption[] = [
  { id: 'default', label: 'Interactive Terminal (Termux / Bash colors)', flags: [] },
  { id: 'tmux', label: 'Persistent Terminal (tmux — survives restart)', flags: ['--tmux'] },
];

export function getModesForAdapter(adapter: string): AgentModeOption[] {
  if (adapter === 'agy' || adapter === 'agy-work') return AGY_MODES;
  if (adapter === 'gemini') return GEMINI_MODES;
  if (adapter === 'claude') return CLAUDE_MODES;
  if (adapter === 'shell') return TERMINAL_MODES;
  return [];
}

export function adapterSupportsResume(adapter: string): boolean {
  return (
    adapter === 'agy' ||
    adapter === 'agy-work' ||
    adapter === 'gemini' ||
    adapter === 'claude'
  );
}

/**
 * Build real CLI flags for the selected adapter & startup mode.
 * Never injects synthetic/fake chat prompts — only genuine CLI flags.
 */
export function buildAgentStartupArgs(params: {
  adapter: DynamicAdapterId | string;
  mode: string;
  resumeLast: boolean;
  task?: string;
}): string[] | undefined {
  const { adapter, mode, resumeLast } = params;
  const trimmedTask = (params.task ?? '').trim();
  const modes = getModesForAdapter(adapter);
  const selected = modes.find((m) => m.id === mode);
  const args: string[] = selected ? [...selected.flags] : [];

  if (adapter === 'agy' || adapter === 'agy-work') {
    if (resumeLast) {
      args.push('--continue');
    }
    if (trimmedTask) {
      args.push('-i', trimmedTask);
    }
    return args.length > 0 ? args : undefined;
  }

  if (adapter === 'gemini') {
    if (resumeLast) {
      args.push('--resume', 'latest');
    }
    if (trimmedTask) {
      args.push('-i', trimmedTask);
    }
    return args.length > 0 ? args : undefined;
  }

  if (adapter === 'claude') {
    if (resumeLast) {
      args.push('--continue');
    }
    if (trimmedTask) {
      args.push('-p', trimmedTask);
    }
    return args.length > 0 ? args : undefined;
  }

  if (adapter === 'shell') {
    return args.length > 0 ? args : undefined;
  }

  return undefined;
}

/** Infer startup mode ID and resume flag from persisted launchArgs on RoomState. */
export function inferModeAndResumeFromArgs(
  adapter: string,
  launchArgs?: string[],
): { mode: string; resumeLast: boolean } {
  const args = launchArgs ?? [];
  const modes = getModesForAdapter(adapter);
  let mode = 'default';
  for (const m of modes) {
    if (m.flags.length === 0) continue;
    const allMatch = m.flags.every((flag, i) => {
      const idx = args.indexOf(flag);
      if (idx === -1) return false;
      if (i === 0) return true;
      return args[idx - 1] === m.flags[i - 1];
    });
    if (allMatch) {
      mode = m.id;
      break;
    }
  }
  const resumeLast =
    args.includes('--continue') ||
    (args.includes('--resume') && args.includes('latest'));
  return { mode, resumeLast };
}

/** Format a human-readable CLI preview string (e.g. `agy --mode auto --continue`). */
export function formatAgentCommandPreview(
  adapter: string,
  mode: string,
  resumeLast: boolean,
  task?: string,
): string {
  if (adapter === 'shell') {
    return mode === 'tmux'
      ? 'tmux new-session -A -s sas-<room>'
      : 'bash -i (colored interactive terminal)';
  }
  const args = buildAgentStartupArgs({ adapter, mode, resumeLast, task }) ?? [];
  const quoted = args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a));
  return quoted.length > 0 ? `${adapter} ${quoted.join(' ')}` : adapter;
}
