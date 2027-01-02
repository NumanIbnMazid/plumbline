/**
 * Everything the page knows about the server.
 *
 * Live push carries the state frame directly; polling stays on as a floor
 * because the recursive file watcher is absent on Windows.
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
 * Pure hash route parser/builder so run deep-linking is testable in Node as
 * well as live in the browser. Both `run` and `runProject` travel together so
 * two projects sharing a run ID never collide.
 */
export function parseHashRoute(hash = '') {
  const raw = String(hash ?? '').replace(/^#\/?/, '');
  const [rawView, query] = raw.split('?');
  const view = !rawView || rawView === 'main-content' ? 'overview' : rawView;
  const params = new URLSearchParams(query ?? '');
  return {
    view,
    project: params.get('project') ?? '',
    doc: params.get('doc') ?? '',
    run: params.get('run') ?? '',
    runProject: params.get('runProject') ?? '',
  };
}

export function formatHashRoute(route) {
  const params = new URLSearchParams();
  if (route.project) params.set('project', route.project);
  if (route.doc) params.set('doc', route.doc);
  if (route.run) params.set('run', route.run);
  if (route.run && route.runProject) params.set('runProject', route.runProject);
  const query = params.toString();
  return `/${route.view || 'overview'}${query ? `?${query}` : ''}`;
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseHashRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      if (window.location.hash === '#main-content') return;
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const go = (next) => {
    const merged = { ...route, ...next };
    window.location.hash = formatHashRoute(merged);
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

/** Find the exact run selected by route, matching both project and runId. */
export function resolveSelectedRun(runs, route) {
  if (!route?.run) return null;
  if (route.runProject) {
    return runs.find((entry) => entry.runId === route.run && entry.project === route.runProject) ?? null;
  }
  return runs.find((entry) => entry.runId === route.run) ?? null;
}
