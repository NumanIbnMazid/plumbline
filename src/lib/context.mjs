import { existsSync } from 'node:fs';
import { projectHome, waitingItems, withoutRepeats } from './inbox.mjs';
import { listRuns } from './runs.mjs';
import { cliCommand } from './bridges.mjs';
import { commandNames, ruleObligation, ruleSurface, shippedObligation } from './rules.mjs';
import { DEFAULT_WIDTH, openRuns, statusLine } from './status-line.mjs';

/**
 * The session digest.
 *
 * A bridge file that merely asks to be read is a request; a digest injected at
 * session start is a mechanism. This text is what tool hooks print into a fresh
 * (or resumed, or post-compaction) session so no session can begin unaware of
 * the rules, the mode, or an unfinished run.
 *
 * Keep it short. It is paid for at every session start.
 */
/**
 * Core rules that are read every session rather than when their domain comes
 * up.
 *
 * Read-on-touch is the right default: a rule about merge queues costs nothing
 * until there is a merge queue. These two have no such moment. The golden rules
 * bind every turn by definition, and writing for people governs the first
 * sentence of every reply — a rule you open only once you notice you needed it
 * has already been broken by the paragraph above.
 */
const ALWAYS_READ = ['00-golden-rules.md', '05-writing-for-people.md'];

const ALWAYS_READ_WHY = {
  '00-golden-rules.md': 'one page; binds every turn',
  '05-writing-for-people.md': 'how every word the owner reads is written',
};

export function sessionDigest(paths, config, { home = '.plumbline' } = {}) {
  const lines = [];
  const surface = ruleSurface(paths);
  const regular = config.mode === 'regular';
  const cli = cliCommand(paths.root);

  lines.push(
    `PLUMBLINE GOVERNANCE — project: ${config.projectName} | mode: ${config.mode} | watchdog: ${config.watchdog}${config.guard === 'on' ? ' | completion guard: on' : ''}`,
  );
  lines.push('');

  if (config.degraded) {
    lines.push('CONFIG PROBLEMS (failing safe to the stricter setting):');
    for (const problem of config.problems) lines.push(`  - ${problem}`);
    lines.push('');
  }

  if (regular) {
    lines.push(
      'Regular mode. The rule surface below is still mandatory. The autonomous',
      'machinery (formal prompt refinement, run directories, budget ceilings)',
      'applies when the owner explicitly asks for an autonomous run.',
    );
  } else {
    lines.push(
      `Agentic mode is ACTIVE and governs this entire session. Read ${home}/WORKFLOW.md`,
      'now, before non-trivial work — not later, and not from memory of an',
      'earlier session.',
    );
  }
  lines.push('');

  if (surface.coreCount === 0) {
    lines.push('READ NOW: NO RULES INSTALLED. Run "plumb init" before doing work here.');
  } else {
    lines.push('READ NOW, FROM DISK — and again after every resume or compaction:');
    for (const name of ALWAYS_READ) {
      if (!surface.core.includes(name)) continue;
      lines.push(`  - ${home}/core/${name} (${ALWAYS_READ_WHY[name]})`);
    }
    if (surface.projectCount > 0) {
      lines.push(`  - ${home}/project/ — every file (the owner's own policy):`);
      for (const name of surface.project) lines.push(`      ${name}`);
    }
    lines.push(`  - ${home}/WORKFLOW.md — the index of everything below.`);
    lines.push('');
    lines.push('READ ON TOUCH — open the owning file the moment its domain enters');
    lines.push('the turn; never act on a remembered version of it:');
    for (const name of surface.core) {
      if (ALWAYS_READ.includes(name)) continue;
      // Managed files: take the obligation from the shipped template, not from
      // disk. The digest is injected automatically into every session, so a
      // hand-edited core file must not be able to put its own sentence in the
      // block the model treats as governing. A file that no longer matches its
      // template is drift, and `plumb check` reports it as such.
      const obligation = shippedObligation(name) ?? ruleObligation(paths.core, name);
      lines.push(`  ${home}/core/${name}`);
      if (obligation) lines.push(`      ${obligation}`);
    }
  }
  lines.push('  - Both layers apply together. Where they conflict, stop at the');
  lines.push('    narrower safe boundary and ask the owner.');
  lines.push('  - Verify before claiming: a check passes only if its command ran');
  lines.push('    here and succeeded.');

  if (!regular && config.watchdog !== 'off') {
    lines.push('  - Unattended runs launch through "plumb watch" so a usage-limit');
    lines.push('    cut resumes by itself.');
  }

  if (config.questions === 'ask') {
    lines.push('  - This owner wants to be asked before a choice that changes the result.');
  } else {
    lines.push('  - Work on your own: make the sensible choice, record it, keep going.');
    lines.push('    Ask only before spending money, publishing or sending, deleting for');
    lines.push('    good, or weakening security, or for a step only the owner can do.');
  }
  lines.push(`  - What the owner must do or decide goes through "${cli} ask", and is`);
  lines.push('    repeated at the end of your reply under "Waiting on you". The owner');
  lines.push('    does not read run files: a note in a checkpoint was never asked.');

  const waiting = withoutRepeats(waitingItems(paths.root));
  const asked = new Set();
  if (waiting.length > 0) {
    const root = projectHome(paths.root);
    const here = waiting.filter((item) => item.root === root);
    lines.push('');
    lines.push('WAITING ON THE OWNER: tell them in your first reply, in plain words:');
    for (const item of here.slice(0, 5)) {
      lines.push(`  - ${item.id}: ${item.question} Needed: ${item.needed}`);
      for (const { entryId } of item.copies) asked.add(`${item.runId}/${entryId}`);
    }
    if (here.length > 5) lines.push(`  - and ${here.length - 5} more here`);
    // Only how many: another project's name can be private too.
    if (waiting.length > here.length) lines.push(`  - ${waiting.length - here.length} in other projects, which the owner sees with "${cli} inbox"`);
    lines.push(`  "${cli} inbox --project" lists this project's. When the owner answers in chat,`);
    lines.push(`  record their own words: ${cli} answer <id> "<answer>" --via chat`);
  }

  const runs = existsSync(paths.runs) ? listRuns(paths) : [];
  const open = openRuns(runs);
  if (open.length > 0) {
    lines.push('');
    lines.push(statusLine(open, config, { width: DEFAULT_WIDTH }));
    lines.push('UNFINISHED RUNS — resume from the checkpoint, do not restart:');
    for (const run of open.slice(0, 5)) {
      lines.push(
        `  - ${run.runId} (${run.state}, ${run.progress.done} done / ${run.progress.notStarted} left) ${run.goal}`,
      );
      lines.push(`      checkpoint: ${home}/runs/${run.runId}/checkpoint.md`);
      // An A0 is a note the run left behind, not a question. The digest is paid
      // for at every session start, so it carries what needs an answer.
      for (const item of run.attention.filter((entry) => entry.level !== 'A0')) {
        const shown = asked.has(`${run.runId}/${item.entryId}`);
        lines.push(`      [${item.level}] AWAITING OWNER: ${shown ? 'listed above' : item.question}`);
      }
    }
  }

  if (!regular) {
    lines.push('');
    lines.push('STARTING WORK FROM AN ORDINARY PROMPT:');
    lines.push('  The owner should not have to type CLI commands. When they ask for');
    lines.push('  something non-trivial, you create the run yourself, before');
    lines.push('  implementing:');
    lines.push('');
    lines.push(`    ${cli} run new <slug> --goal "<what finished work looks like>"`);
    lines.push('');
    lines.push('  Then fill the checkpoint backlog and work through it, keeping');
    lines.push('  checkpoint.md current. Trivial, reversible edits and plain');
    lines.push('  questions need no run — judge honestly, and prefer a run when the');
    lines.push('  work spans more than one file or more than one sitting.');
  }

  const commands = commandNames();
  if (commands.length > 0) {
    lines.push('');
    lines.push(`Workflow commands available here: ${commands.join(' ')}`);
    lines.push(`Other useful invocations: ${cli} status | ${cli} check --gates | ${cli} doctor`);
  }

  lines.push('');
  lines.push(`The owner controls ${'plumbline.config.json'}. Never edit it yourself.`);
  return `${lines.join('\n')}\n`;
}
