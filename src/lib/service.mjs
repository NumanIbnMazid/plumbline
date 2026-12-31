import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { describeLock } from './lock.mjs';
import { join } from 'node:path';
import { assertSafeCommand } from './watchdog.mjs';
import { PACKAGE_ROOT } from './paths.mjs';

/**
 * Keep a supervised run alive across terminal closes, logouts, and reboots.
 *
 * `plumb watch` already survives usage limits and crashes, but it dies with its
 * terminal. For a run measured in days that is the difference between an
 * unattended weekend and a run that quietly stopped on Friday night. This
 * registers the supervisor with the platform's own service manager — launchd on
 * macOS, systemd --user on Linux — so the operating system restarts it.
 *
 * Installing a background service is a persistent change to the owner's
 * machine, so it is always an explicit command, never something init does.
 */
export function serviceLabel(projectName, runId) {
  const safe = `${projectName}-${runId}`.replace(/[^A-Za-z0-9._-]/g, '-');
  return `plumbline.${safe}`;
}

export function supportedPlatform() {
  const os = platform();
  if (os === 'darwin') return 'launchd';
  if (os === 'linux') return 'systemd';
  return null;
}

function launchdPath(label) {
  return join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
}

function systemdPath(label) {
  return join(homedir(), '.config', 'systemd', 'user', `${label}.service`);
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderLaunchd({ label, root, runId, command, logDir }) {
  const argv = [
    process.execPath,
    join(PACKAGE_ROOT, 'bin', 'plumb.mjs'),
    'watch',
    runId,
    '--service',
    '--',
    ...command,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${escapeXml(label)}</string>
  <key>ProgramArguments</key><array>
${argv.map((a) => `    <string>${escapeXml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${escapeXml(root)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>${escapeXml(join(logDir, 'service.log'))}</string>
  <key>StandardErrorPath</key><string>${escapeXml(join(logDir, 'service.log'))}</string>
</dict></plist>
`;
}

export function renderSystemd({ label, root, runId, command, logDir }) {
  const argv = [process.execPath, join(PACKAGE_ROOT, 'bin', 'plumb.mjs'), 'watch', runId, '--service', '--', ...command]
    .map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a))
    .join(' ');
  return `[Unit]
Description=Plumbline supervisor for ${label}
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${root}
ExecStart=${argv}
# Restart only on failure: a clean exit means the run recorded completion or
# stopped for the owner, and relaunching then would fight the decision.
Restart=on-failure
RestartSec=60
StandardOutput=append:${join(logDir, 'service.log')}
StandardError=append:${join(logDir, 'service.log')}

[Install]
WantedBy=default.target
`;
}

export function installService(paths, config, runId, command, { dryRun = false } = {}) {
  assertSafeCommand(command);
  // Installing a service beside a supervisor that is already running is the
  // clearest route to two agents driving one run: the terminal keeps going and
  // the service starts a second one at login. Refuse while the lock is live.
  const holder = describeLock(join(paths.runs, runId));
  if (holder?.live && !dryRun) {
    throw new Error(
      `${runId} is already supervised by ${holder.host} pid ${holder.pid} (${holder.why}). ` +
        'Installing a service now would give this run two supervisors. Stop that one first.',
    );
  }
  const kind = supportedPlatform();
  if (!kind) {
    throw new Error(
      `no supported service manager on ${platform()} — run "plumb watch ${runId} -- ..." in a terminal that stays open instead`,
    );
  }
  const runDir = join(paths.runs, runId);
  if (!existsSync(runDir)) {
    throw new Error(`no run named ${runId}; create it with "plumb run new"`);
  }
  const label = serviceLabel(config.projectName, runId);
  const context = { label, root: paths.root, runId, command, logDir: runDir };
  const file = kind === 'launchd' ? launchdPath(label) : systemdPath(label);
  const body = kind === 'launchd' ? renderLaunchd(context) : renderSystemd(context);

  if (dryRun) return { kind, label, file, body, installed: false };

  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, body);

  if (kind === 'launchd') {
    const uid = process.getuid?.() ?? 0;
    try {
      execFileSync('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore' });
    } catch {
      // Not loaded yet; nothing to remove.
    }
    execFileSync('launchctl', ['bootstrap', `gui/${uid}`, file], { stdio: 'ignore' });
  } else {
    execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
    execFileSync('systemctl', ['--user', 'enable', '--now', `${label}.service`], { stdio: 'ignore' });
  }
  return { kind, label, file, installed: true };
}

export function uninstallService(config, runId) {
  const kind = supportedPlatform();
  if (!kind) throw new Error(`no supported service manager on ${platform()}`);
  const label = serviceLabel(config.projectName, runId);
  const file = kind === 'launchd' ? launchdPath(label) : systemdPath(label);
  if (kind === 'launchd') {
    const uid = process.getuid?.() ?? 0;
    try {
      execFileSync('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  } else {
    try {
      execFileSync('systemctl', ['--user', 'disable', '--now', `${label}.service`], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  }
  const existed = existsSync(file);
  if (existed) unlinkSync(file);
  return { kind, label, file, removed: existed };
}

export function listServices(config) {
  const kind = supportedPlatform();
  if (!kind) return { kind: null, services: [] };
  const dir =
    kind === 'launchd'
      ? join(homedir(), 'Library', 'LaunchAgents')
      : join(homedir(), '.config', 'systemd', 'user');
  if (!existsSync(dir)) return { kind, services: [] };
  const prefix = `plumbline.${config.projectName.replace(/[^A-Za-z0-9._-]/g, '-')}-`;
  const services = readdirSync(dir)
    .filter((name) => name.startsWith('plumbline.'))
    .map((name) => ({
      file: join(dir, name),
      label: name.replace(/\.(plist|service)$/, ''),
      thisProject: name.startsWith(prefix),
    }));
  return { kind, services };
}
