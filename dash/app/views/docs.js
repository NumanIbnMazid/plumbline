import { useEffect, useState } from '../../vendor/preact.js';
import { Card, Empty, Pill, Term, html } from '../ui.js';
import { api } from '../state.js';

const draftKey = (project, path) => `plumbline-draft:${project}:${path}`;

/**
 * Read and edit the rule surface from the browser.
 *
 * Three things make this safe rather than reckless. The server only resolves
 * paths inside the governance directory. A managed `core/` file needs an
 * explicit acknowledgement, because the next upgrade will overwrite it. And the
 * document may change on disk while it is open — an agent writes to these
 * directories constantly — so the save carries the hash it started from and a
 * mismatch comes back as a conflict instead of a silent overwrite.
 */
export function DocsView({ project, route, go }) {
  const docs = project?.docs ?? [];
  const path = route.doc || docs[0]?.path || '';
  const [doc, setDoc] = useState(null);
  const [text, setText] = useState('');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!path || !project) return undefined;
    let cancelled = false;
    setStatus(null);
    api
      .doc(path, project.path)
      .then((loaded) => {
        if (cancelled) return;
        setDoc(loaded);
        const draft = localStorage.getItem(draftKey(project.path, path));
        if (draft != null && draft !== loaded.markdown) {
          setText(draft);
          setStatus({ tone: 'warn', message: 'Recovered an unsaved draft from this browser. Save it or discard it.' });
        } else {
          setText(loaded.markdown);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setDoc(null);
          setStatus({ tone: 'stop', message: error.message });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path, project?.path]);

  const dirty = doc != null && text !== doc.markdown;

  useEffect(() => {
    if (!doc || !project) return;
    if (dirty) localStorage.setItem(draftKey(project.path, path), text);
    else localStorage.removeItem(draftKey(project.path, path));
  }, [text, dirty, path, project?.path]);

  // A tab closed mid-edit should not lose work silently.
  useEffect(() => {
    const guard = (event) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  const save = async (acknowledgeManaged = false) => {
    if (!doc || !project) return;
    setBusy(true);
    try {
      const saved = await api.saveDoc({
        project: project.path,
        path,
        markdown: text,
        baseHash: doc.hash,
        acknowledgeManaged,
      });
      setDoc({ ...doc, markdown: text, hash: saved.hash });
      localStorage.removeItem(draftKey(project.path, path));
      setStatus({ tone: 'ok', message: 'Saved to disk.' });
    } catch (error) {
      if (error.body?.managed) {
        setStatus({ tone: 'warn', message: `${error.message}. ${error.body.hint ?? ''}`, confirmManaged: true });
      } else if (error.status === 409) {
        setStatus({ tone: 'stop', message: `${error.message}. ${error.body?.hint ?? ''}`, reload: true });
      } else {
        setStatus({ tone: 'stop', message: error.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    const fresh = await api.doc(path, project.path);
    setDoc(fresh);
    setText(fresh.markdown);
    setStatus({ tone: 'ok', message: 'Reloaded from disk. Reapply your edit and save again.' });
  };

  if (!project) return html`<${Card}><${Empty}>No project selected.<//><//>`;
  if (docs.length === 0) return html`<${Card}><${Empty}>This project has no readable rule files.<//><//>`;

  return html`<div class="doc-layout">
    <nav class="card doc-list">
      ${docs.map(
        (entry) => html`<button
          type="button"
          key=${entry.path}
          class="doc-item stacked"
          aria-current=${String(entry.path === path)}
          onClick=${() => go({ doc: entry.path })}
        >
          ${entry.title}
          <span class="path truncate">${entry.path}</span>
        </button>`,
      )}
    </nav>

    <${Card}
      title=${path}
      flush=${true}
      actions=${html`<div class="row">
        ${doc?.managed ? html`<${Pill} tone="warn"><${Term} k="managed">managed<//><//>` : null}
        ${dirty ? html`<${Pill} tone="accent">unsaved<//>` : null}
        <button type="button" class="btn sm" disabled=${!dirty || busy} onClick=${() => setText(doc.markdown)}>Discard</button>
        <button type="button" class="btn sm primary" disabled=${!dirty || busy} onClick=${() => save(false)}>
          ${busy ? 'Saving…' : 'Save'}
        </button>
      </div>`}
    >
      ${status
        ? html`<div class=${`notice ${status.tone}`}>
            ${status.message}
            ${status.confirmManaged
              ? html` <button type="button" class="btn sm" onClick=${() => save(true)}>Edit it anyway</button>`
              : null}
            ${status.reload ? html` <button type="button" class="btn sm" onClick=${reload}>Reload</button>` : null}
          </div>`
        : null}
      <textarea
        class="editor"
        spellcheck="false"
        value=${text}
        onInput=${(event) => setText(event.target.value)}
      ></textarea>
    <//>
  </div>`;
}
