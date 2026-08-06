/**
 * Everything the page knows about the server.
 *
 * Live push is a server-sent event that carries no payload — it only says
 * "something changed" — so the page always refetches. Polling stays on as a
 * floor because the file watcher is deliberately absent on Windows.
 */
import { useEffect, useState } from '../vendor/preact.js';

async function request(path, options) {
  const response = await fetch(path, options);
  let body = null;
  try {
    body = await response.json();
  } catch {
    /* a non-JSON body is reported by status alone */
  }
  if (!response.ok) {
    const error = new Error(body?.error ?? `request failed (${response.status})`);
    error.status = response.status;
    error.body = body ?? {};
    throw error;
  }
  return body;
}

export const api = {
  state: () => request('/api/state'),
  diff: (runId, project, file) =>
    request(
      `/api/diff?runId=${encodeURIComponent(runId)}&project=${encodeURIComponent(project ?? '')}` +
        (file ? `&file=${encodeURIComponent(file)}` : ''),
    ),
  summary: (runId, project) =>
    request(`/api/summary?runId=${encodeURIComponent(runId)}&project=${encodeURIComponent(project ?? '')}`),
  finding: (runId, project, name) =>
    request(
      `/api/finding?runId=${encodeURIComponent(runId)}&project=${encodeURIComponent(project ?? '')}` +
        `&name=${encodeURIComponent(name)}`,
    ),
  doc: (path, project) =>
    request(`/api/doc?path=${encodeURIComponent(path)}&project=${encodeURIComponent(project ?? '')}`),
  saveDoc: (payload) =>
    request('/api/doc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  promoteLesson: (payload) =>
    request('/api/lesson', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  controlRun: (payload) =>
    request('/api/control', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  saveConfig: (payload) =>
    request('/api/config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};

export function useServerState() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await api.state();
        if (!cancelled) {
          setState(next);
          setError(null);
        }
      } catch (problem) {
        if (!cancelled) setError(problem.message);
      }
    };

    load();
    const poll = setInterval(load, 10_000);
    const stream = new EventSource('/api/stream');
    stream.onopen = () => setLive(true);
    stream.onerror = () => setLive(false);
    // Use the state the frame carried; fall back to fetching only when the
    // server could not build one. The refetch path stays, because it is also
    // the poll and the reconnect path — this only removes the redundant fetch
    // that followed every push.
    stream.onmessage = (event) => {
      try {
        const frame = JSON.parse(event.data);
        if (frame && frame.state) {
          if (!cancelled) {
            setState(frame.state);
            setError(null);
          }
          return;
        }
      } catch {
        // A frame we cannot read is not a reason to stop updating.
      }
      load();
    };

    return () => {
      cancelled = true;
      clearInterval(poll);
      stream.close();
    };
  }, []);

  return { state, error, live };
}

/**
 * The hash is the whole navigation state: which view, which project, which
 * document. Reloading the page therefore lands where the owner was, and a
 * link to a specific rule file is shareable across a team.
 */
export function useRoute() {
  const read = () => {
    const raw = window.location.hash.replace(/^#\/?/, '');
    const [view, query] = raw.split('?');
    const params = new URLSearchParams(query ?? '');
    return { view: view || 'overview', project: params.get('project') ?? '', doc: params.get('doc') ?? '' };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => setRoute(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const go = (next) => {
    const merged = { ...route, ...next };
    const params = new URLSearchParams();
    if (merged.project) params.set('project', merged.project);
    if (merged.doc) params.set('doc', merged.doc);
    const query = params.toString();
    window.location.hash = `/${merged.view}${query ? `?${query}` : ''}`;
  };
  return [route, go];
}

/** Theme follows the system until the owner overrides it, then it sticks. */
export function useTheme() {
  const [theme, setTheme] = useState(() => localStorage.getItem('plumbline-theme') ?? 'system');
  useEffect(() => {
    if (theme === 'system') {
      document.documentElement.removeAttribute('data-theme');
      localStorage.removeItem('plumbline-theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
      localStorage.setItem('plumbline-theme', theme);
    }
  }, [theme]);
  return [theme, setTheme];
}

/**
 * Flatten the per-project payload into one list of runs.
 *
 * A run stopped on an A2 in another repository is the single worst thing this
 * page could hide, so every view that ranks work by urgency ranks across all
 * projects rather than only the one the dashboard was started in.
 */
export function allRuns(state) {
  if (!state) return [];
  return (state.projects ?? []).flatMap((project) =>
    (project.runs ?? []).map((run) => ({ ...run, project: project.path, projectName: project.name })),
  );
}

export function selectedProject(state, route) {
  const projects = state?.projects ?? [];
  if (route.project) {
    const match = projects.find((project) => project.path === route.project);
    if (match) return match;
  }
  return projects.find((project) => project.current) ?? projects[0] ?? null;
}
