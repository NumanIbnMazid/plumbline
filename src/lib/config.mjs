import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { packageVersion } from './paths.mjs';
import { safeAtomicWrite } from './safe-fs.mjs';

export const MODES = ['agentic', 'regular'];
export const SWITCHES = ['on', 'off'];

/**
 * The tiers a role may ask for, cheapest first.
 *
 * Roles declare a tier, never a model name. Model identifiers churn constantly,
 * and a stale one does not degrade — the agent fails to start. A tier is a
 * statement about the work ("this is a file sweep", "this is a design
 * decision") that stays true across every provider and every rename.
 */
export const TIERS = ['cheap', 'standard', 'strong'];

export function defaultConfig(projectName) {
  return {
    plumbline: packageVersion(),
    projectName,
    mode: 'agentic',
    watchdog: 'on',
    // Off by default, and deliberately. It can refuse to let an agent end its
    // turn, which is a strong thing to switch on in someone's project without
    // being asked. Turn it on once the gates here are trustworthy.
    guard: 'off',
    budgets: {
      maxCostUsd: 25,
      maxHours: 8,
      maxIterations: 40,
      windDownPct: 80,
    },
    gates: [],
    // Long-horizon defaults. A run is expected to span days and to be
    // interrupted many times by usage limits — that is normal operation, not
    // failure, so limit waits are unbounded while genuine faults are not.
    autonomy: {
      maxDays: 3,
      maxConsecutiveFailures: 5,
      heartbeatSeconds: 60,
      // A process that has stopped producing output has stopped working,
      // whatever its process state says. Without this a hung agent looks alive
      // forever and the run silently stops progressing.
      silenceMinutes: 30,
    },
    // How hard a run pushes. Not a number: a named set of behaviours, so
    // "relentless" cannot quietly come to mean "no ceilings".
    persistence: 'steady',
    // Who settles an open choice. `decide`: the agent picks, records it, and
    // keeps going, and only the short list in 60-attention.md reaches the
    // owner. `ask`: the agent checks with the owner first.
    questions: 'decide',
    // A desktop notification when something waits on the owner.
    notify: 'on',
    tools: { claude: true, cursor: true, codex: true, gemini: false },
    // Tool-call capture can run after every native tool invocation. It is
    // useful, but it is real local process overhead, so owners opt in.
    telemetry: { claude: 'off' },
    // Empty means "inherit whatever the session is using", which is the only
    // safe default: Plumbline cannot know which models this owner has access
    // to, and guessing an identifier breaks the agent outright. Fill these in
    // to make the routing rule in 40-budget.md actually apply to delegates.
    models: { cheap: '', standard: '', strong: '' },
    tracker: 'github',
    dashboard: { port: 7317 },
  };
}

/**
 * Read config with fail-safe defaults. A missing, unreadable, or malformed
 * config never unlocks the permissive path: mode falls back to `agentic` and
 * the watchdog to `on`, because the safe failure for a governance harness is
 * more governance, not less.
 */
export function readConfig(configPath) {
  const fallback = { ...defaultConfig('unknown'), degraded: true, problems: [] };
  let raw;
  try {
    raw = readFileSync(configPath, 'utf8');
  } catch {
    return { ...fallback, problems: ['config file missing'] };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ...fallback, problems: [`config is not valid JSON: ${error.message}`] };
  }
  return normalizeConfig(parsed);
}

export function normalizeConfig(input) {
  const problems = [];
  const base = defaultConfig(
    typeof input?.projectName === 'string' && input.projectName.trim()
      ? input.projectName.trim()
      : 'unknown',
  );

  const mode = MODES.includes(input?.mode) ? input.mode : base.mode;
  if (input?.mode !== undefined && !MODES.includes(input.mode)) {
    problems.push(`unknown mode ${JSON.stringify(input.mode)}; using ${base.mode}`);
  }

  const watchdog = SWITCHES.includes(input?.watchdog) ? input.watchdog : base.watchdog;
  if (input?.watchdog !== undefined && !SWITCHES.includes(input.watchdog)) {
    problems.push(`unknown watchdog ${JSON.stringify(input.watchdog)}; using ${base.watchdog}`);
  }

  // Unlike mode and watchdog, the safe fallback here is `off`: a malformed
  // value must not silently start blocking an agent from ending its turn.
  const guard = SWITCHES.includes(input?.guard) ? input.guard : base.guard;
  if (input?.guard !== undefined && !SWITCHES.includes(input.guard)) {
    problems.push(`unknown guard ${JSON.stringify(input.guard)}; using ${base.guard}`);
  }

  const budgets = { ...base.budgets };
  for (const key of Object.keys(base.budgets)) {
    const value = input?.budgets?.[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      problems.push(`budget ${key} must be a non-negative number; using ${budgets[key]}`);
      continue;
    }
    budgets[key] = value;
  }
  if (budgets.windDownPct > 100) {
    problems.push('windDownPct above 100 has no effect; clamped to 100');
    budgets.windDownPct = 100;
  }

  const gates = [];
  const rawGates = Array.isArray(input?.gates) ? input.gates : [];
  for (const [index, gate] of rawGates.entries()) {
    const name = typeof gate?.name === 'string' ? gate.name.trim() : '';
    const command = Array.isArray(gate?.command) ? gate.command : null;
    if (!name || !command || command.length === 0) {
      problems.push(`gate ${index} needs a name and a non-empty command array; skipped`);
      continue;
    }
    if (!command.every((part) => typeof part === 'string' && part.length > 0)) {
      problems.push(`gate ${name} command must be an array of strings; skipped`);
      continue;
    }
    // Commands are executed with execFile and never a shell, so a gate cannot
    // smuggle shell metacharacters. Reject obvious shell wrappers anyway: they
    // would reintroduce the interpolation the array form exists to prevent.
    if (['sh', 'bash', 'zsh', 'fish', 'env', 'eval'].includes(command[0])) {
      problems.push(`gate ${name} may not wrap a shell; pass the program directly`);
      continue;
    }
    gates.push({ name, command });
  }

  const autonomy = { ...base.autonomy };
  const wantedPersistence = input?.autonomy?.persistence ?? input?.persistence;
  if (wantedPersistence !== undefined) {
    if (['cautious', 'steady', 'relentless'].includes(wantedPersistence)) autonomy.persistence = wantedPersistence;
    else problems.push(`persistence must be cautious, steady, or relentless; using ${base.persistence}`);
  }
  let questions = base.questions;
  const wantedQuestions = input?.autonomy?.questions ?? input?.questions;
  if (wantedQuestions !== undefined) {
    if (['decide', 'ask'].includes(wantedQuestions)) questions = wantedQuestions;
    else problems.push('questions must be decide or ask; using ask');
    // A value nobody can read must not grant more freedom than was meant.
    if (questions !== wantedQuestions) questions = 'ask';
  }
  let notify = base.notify;
  if (input?.notify !== undefined) {
    if (SWITCHES.includes(input.notify)) notify = input.notify;
    else problems.push(`notify must be on or off; using ${base.notify}`);
  }
  for (const key of Object.keys(base.autonomy)) {
    const value = input?.autonomy?.[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      problems.push(`autonomy ${key} must be a positive number; using ${autonomy[key]}`);
      continue;
    }
    autonomy[key] = value;
  }

  const models = { ...base.models };
  for (const tier of TIERS) {
    const value = input?.models?.[tier];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') {
      problems.push(`models.${tier} must be a string model identifier; ignoring it`);
      continue;
    }
    models[tier] = value.trim();
  }

  const tracker =
    typeof input?.tracker === 'string' && input.tracker.trim() ? input.tracker.trim() : base.tracker;

  const tools = { ...base.tools };
  for (const key of Object.keys(base.tools)) {
    const value = input?.tools?.[key];
    if (typeof value === 'boolean') tools[key] = value;
    else if (value !== undefined) problems.push(`tools.${key} must be a boolean`);
  }

  const telemetry = { ...base.telemetry };
  for (const key of Object.keys(base.telemetry)) {
    const value = input?.telemetry?.[key];
    if (value === undefined) continue;
    if (SWITCHES.includes(value)) telemetry[key] = value;
    else problems.push(`telemetry.${key} must be on or off; using ${base.telemetry[key]}`);
  }

  let port = base.dashboard.port;
  const rawPort = input?.dashboard?.port;
  if (rawPort !== undefined) {
    if (!Number.isInteger(rawPort) || rawPort < 1024 || rawPort > 65535) {
      problems.push(`dashboard port must be an integer 1024-65535; using ${port}`);
    } else {
      port = rawPort;
    }
  }

  return {
    plumbline: typeof input?.plumbline === 'string' ? input.plumbline : base.plumbline,
    projectName: base.projectName,
    mode,
    watchdog,
    guard,
    budgets,
    gates,
    autonomy: { ...autonomy, persistence: autonomy.persistence ?? base.persistence },
    persistence: autonomy.persistence ?? base.persistence,
    questions,
    notify,
    tools,
    telemetry,
    models,
    tracker,
    dashboard: { port },
    degraded: problems.length > 0,
    problems,
  };
}

export function writeConfig(configPath, config, { root = dirname(configPath) } = {}) {
  const { degraded, problems, ...persisted } = config;
  safeAtomicWrite(root, configPath, `${JSON.stringify(persisted, null, 2)}\n`);
}
