import { spawnSync } from 'node:child_process';

/**
 * A desktop notification, for the one case that earns it: something waits on
 * the owner.
 *
 * Best effort. Returns true only when the system accepted it, so a caller never
 * claims the owner was told. Text is passed as arguments, never as script, so
 * nothing an agent wrote in a question can run.
 *
 * PLUMBLINE_NOTIFY=off silences it for a process, which the tests need.
 */
export function desktopNotice(title, body, { platform = process.platform, run = spawnSync } = {}) {
  if (process.env.PLUMBLINE_NOTIFY === 'off' || process.env.CI) return false;
  const text = String(body).slice(0, 240);
  const command = platform === 'darwin'
    ? ['/usr/bin/osascript', [
        '-e', 'on run argv',
        '-e', 'display notification (item 2 of argv) with title (item 1 of argv)',
        '-e', 'end run',
        // Without this, a project named "-e ..." would be read as script.
        '--', title, text,
      ]]
    : platform === 'linux'
      ? ['notify-send', ['--app-name=Plumbline', '--', title, text]]
      : null;
  if (!command) return false;
  const result = run(command[0], command[1], { stdio: 'ignore', timeout: 4000 });
  return !result.error && result.status === 0;
}
