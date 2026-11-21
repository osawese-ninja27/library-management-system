// src/pages/admin/CoverFinder/CoverFinder.jsx
// Admin page: upload a sheet of titles + authors, preview the covers found on Open Library
// for books that are already in the library, tick the ones you want, and save them.

import { useRef, useState } from 'react';
import { readSheetFile } from './parseSheet';
import { searchCovers, applyCovers } from '../../../api/covers';
import './CoverFinder.css';

const SEARCH_BATCH = 3; // rows per search request (backend allows up to 5)
const SAVE_BATCH = 2; // covers per save request (backend allows up to 3)
const MAX_ROWS = 300;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const STATUS = {
  ready: { label: 'Ready', tone: 'good' },
  low_confidence: { label: 'Check this one', tone: 'check' },
  already_has_cover: { label: 'Has a cover', tone: 'muted' },
  not_in_library: { label: 'Not in library', tone: 'muted' },
  ambiguous: { label: 'Several matches', tone: 'muted' },
  no_cover_found: { label: 'No cover found', tone: 'muted' },
  error: { label: 'Lookup failed', tone: 'alert' },
};

const canPick = (r) => Boolean(r.book && r.coverId) && r.saveState !== 'saved';

function ProgressBar({ done, total, label }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="cf-progress-wrap" role="status" aria-live="polite">
      <div className="cf-progress">
        <div className="cf-progress__bar" style={{ width: `${percent}%` }} />
      </div>
      <p className="cf-muted">
        {label} {done} of {total}
      </p>
    </div>
  );
}

export default function CoverFinder() {
  const fileInput = useRef(null);
  const [fileName, setFileName] = useState('');
  const [sheetRows, setSheetRows] = useState([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [phase, setPhase] = useState('start'); // start | searching | review | saving | done
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState([]);

  function reset() {
    setFileName('');
    setSheetRows([]);
    setNotice('');
    setError('');
    setPhase('start');
    setProgress({ done: 0, total: 0 });
    setResults([]);
    if (fileInput.current) fileInput.current.value = '';
  }

  function downloadTemplate() {
    const csv = 'title,author,isbn\nClean Code,Robert C. Martin,\nThings Fall Apart,Chinua Achebe,\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'cover-finder-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function handleFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    setSheetRows([]);
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is too big. Keep it under 5 MB.');
      return;
    }
    try {
      const { rows, skipped } = await readSheetFile(file);
      if (rows.length === 0) {
        setError('No book titles found in that file.');
        return;
      }
      if (rows.length > MAX_ROWS) {
        setError(`That sheet has ${rows.length} books. Please upload at most ${MAX_ROWS} at a time.`);
        return;
      }
      setSheetRows(rows);
      if (skipped > 0) setNotice(`${skipped} empty or duplicate row(s) were ignored.`);
    } catch (err) {
      setError(err.message || 'Could not read that file.');
    }
  }

  async function runSearch() {
    setError('');
    setResults([]);
    setPhase('searching');
    setProgress({ done: 0, total: sheetRows.length });
    const collected = [];
    try {
      for (let i = 0; i < sheetRows.length; i += SEARCH_BATCH) {
        const batch = sheetRows.slice(i, i + SEARCH_BATCH);
        const { results: found } = await searchCovers(batch);
        found.forEach((r) =>
          collected.push({ ...r, selected: r.status === 'ready', saveState: null, saveMessage: '' })
        );
        setResults([...collected]);
        setProgress({ done: Math.min(i + SEARCH_BATCH, sheetRows.length), total: sheetRows.length });
      }
    } catch (err) {
      setError(`Search stopped early: ${err.message}. Showing what was found so far.`);
    }
    setPhase('review');
  }

  function toggle(index) {
    setResults((rs) => rs.map((r, i) => (i === index ? { ...r, selected: !r.selected } : r)));
  }

  function selectReady() {
    setResults((rs) => rs.map((r) => ({ ...r, selected: r.status === 'ready' && canPick(r) })));
  }

  function clearSelection() {
    setResults((rs) => rs.map((r) => ({ ...r, selected: false })));
  }

  async function runSave() {
    setError('');
    const targets = results.map((r, index) => ({ r, index })).filter(({ r }) => r.selected && canPick(r));
    if (targets.length === 0) return;
    setPhase('saving');
    setProgress({ done: 0, total: targets.length });
    let done = 0;
    try {
      for (let i = 0; i < targets.length; i += SAVE_BATCH) {
        const batch = targets.slice(i, i + SAVE_BATCH);
        const { results: saved } = await applyCovers(
          batch.map(({ r }) => ({ bookId: r.book.id, coverId: r.coverId }))
        );
        setResults((rs) => {
          const next = [...rs];
          batch.forEach(({ index }, k) => {
            const outcome = saved[k];
            const ok = Boolean(outcome?.ok);
            next[index] = {
              ...next[index],
              selected: !ok, // failed ones stay ticked so you can retry
              saveState: ok ? 'saved' : 'failed',
              saveMessage: ok ? '' : outcome?.message || 'Could not save this cover.',
            };
          });
          return next;
        });
        done += batch.length;
        setProgress({ done, total: targets.length });
      }
    } catch (err) {
      setError(`Saving stopped early: ${err.message}`);
    }
    setPhase('done');
  }

  const selectedCount = results.filter((r) => r.selected && canPick(r)).length;
  const savedCount = results.filter((r) => r.saveState === 'saved').length;
  const failedCount = results.filter((r) => r.saveState === 'failed').length;
  const busy = phase === 'searching' || phase === 'saving';
  const showList = results.length > 0 && phase !== 'start';

  return (
    <div className="cover-finder">
      <header className="cf-header">
        <h1>Cover Finder</h1>
        <p className="cf-muted">
          Upload a sheet of book titles and authors. Covers are found on Open Library, only for books that are already
          in your library.
        </p>
      </header>

      {phase === 'start' && (
        <section className="cf-card">
          <p>
            Your sheet needs a <strong>title</strong> column and an <strong>author</strong> column. An optional{' '}
            <strong>isbn</strong> column gives the most accurate cover.
          </p>
          <div className="cf-actions">
            <label className="cf-button cf-button--secondary">
              Choose file (.xlsx or .csv)
              <input ref={fileInput} type="file" accept=".xlsx,.csv" onChange={handleFile} hidden />
            </label>
            <button type="button" className="cf-link" onClick={downloadTemplate}>
              Download template
            </button>
          </div>

          {fileName && <p className="cf-muted">{fileName}</p>}
          {notice && <p className="cf-muted">{notice}</p>}

          {sheetRows.length > 0 && (
            <>
              <ul className="cf-preview">
                {sheetRows.slice(0, 5).map((r, i) => (
                  <li key={i}>
                    {r.title}
                    {r.author ? ` — ${r.author}` : ''}
                  </li>
                ))}
              </ul>
              {sheetRows.length > 5 && <p className="cf-muted">and {sheetRows.length - 5} more</p>}
              <button type="button" className="cf-button" onClick={runSearch}>
                Find covers for {sheetRows.length} book{sheetRows.length === 1 ? '' : 's'}
              </button>
            </>
          )}
        </section>
      )}

      {busy && (
        <ProgressBar
          done={progress.done}
          total={progress.total}
          label={phase === 'searching' ? 'Looking up' : 'Saving'}
        />
      )}

      {error && (
        <p className="cf-error" role="alert">
          {error}
        </p>
      )}

      {phase === 'done' && (
        <p className="cf-summary" role="status">
          {savedCount} cover{savedCount === 1 ? '' : 's'} saved{failedCount > 0 ? `, ${failedCount} failed` : ''}.
        </p>
      )}

      {showList && (
        <section className="cf-results">
          <div className="cf-toolbar">
            <button type="button" className="cf-link" onClick={selectReady} disabled={busy}>
              Select all ready
            </button>
            <button type="button" className="cf-link" onClick={clearSelection} disabled={busy}>
              Clear
            </button>
            <span className="cf-spacer" />
            <button type="button" className="cf-button" onClick={runSave} disabled={busy || selectedCount === 0}>
              Save {selectedCount} selected
            </button>
            <button type="button" className="cf-button cf-button--secondary" onClick={reset} disabled={busy}>
              Start over
            </button>
          </div>

          {results.map((r, i) => {
            const status = r.saveState === 'saved' ? { label: 'Saved', tone: 'good' } : r.saveState === 'failed' ? { label: 'Save failed', tone: 'alert' } : STATUS[r.status] || STATUS.error;
            const message = r.saveState === 'failed' ? r.saveMessage : r.message;
            return (
              <div className="cf-row" key={`${r.title}-${i}`}>
                {canPick(r) ? (
                  <input
                    type="checkbox"
                    className="cf-check"
                    checked={r.selected}
                    onChange={() => toggle(i)}
                    disabled={busy}
                    aria-label={`Use this cover for ${r.title}`}
                  />
                ) : (
                  <span className="cf-check" />
                )}

                {r.previewUrl ? (
                  <img
                    className="cf-cover"
                    src={r.previewUrl}
                    alt={`Cover found for ${r.title}`}
                    loading="lazy"
                    onError={(e) => {
                      e.currentTarget.style.visibility = 'hidden';
                    }}
                  />
                ) : (
                  <div className="cf-cover cf-cover--empty" aria-hidden="true" />
                )}

                <div className="cf-info">
                  <p className="cf-title">{r.title}</p>
                  {r.author && <p className="cf-muted">{r.author}</p>}
                  {r.book && r.book.title !== r.title && <p className="cf-muted">Library: {r.book.title}</p>}
                  <span className={`cf-badge cf-badge--${status.tone}`}>{status.label}</span>
                  {message && <span className="cf-note"> {message}</span>}
                </div>

                {r.book?.currentCoverUrl && (
                  <div className="cf-current">
                    <img className="cf-cover cf-cover--small" src={r.book.currentCoverUrl} alt="Current cover" loading="lazy" />
                    <span className="cf-muted">Current</span>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
