import { useEffect, useRef, useState } from 'react';
import { PhoneIcon, RecordingIcon, SessionKind, WebIcon } from '../components/SessionKind';
import { deleteSessions, listSessions } from '../lib/data';
import { pageState, toggle, togglePage } from '../lib/selection';
import { formatDateTime, formatDuration, go, sessionSeconds, useAsync } from '../lib/util';
import { Empty } from './Overview';

const PAGE = 50;
const ORDER_KEY = 'recap-sessions-order';

type Order = 'recordings' | 'newest';

function savedOrder(): Order {
  try {
    return localStorage.getItem(ORDER_KEY) === 'newest' ? 'newest' : 'recordings';
  } catch {
    return 'recordings';
  }
}

export function Sessions({
  appId,
  since,
  screen,
  isAdmin = false,
  showApp = false,
}: {
  appId: string;
  since: string;
  screen?: string;
  isAdmin?: boolean;
  /** Adds a column naming each session's app, for "All apps". */
  showApp?: boolean;
}) {
  const [platform, setPlatform] = useState('');
  const [userId, setUserId] = useState('');
  const [order, setOrder] = useState<Order>(savedOrder);
  const [recording, setRecording] = useState<'' | 'with' | 'without'>('');
  const [page, setPage] = useState(0);
  const res = useAsync(
    () =>
      listSessions({
        appId,
        since,
        limit: PAGE,
        offset: page * PAGE,
        order,
        ...(recording ? { recording } : {}),
        ...(platform ? { platform } : {}),
        ...(userId ? { userId } : {}),
        ...(screen ? { screen } : {}),
      }),
    [appId, since, platform, userId, page, screen, order, recording],
  );
  const known = res.data?.recordingKnown ?? true;
  const rows = res.data?.rows ?? [];
  const ids = rows.map((r) => r.id);

  // Ticked sessions, kept while paging through the same list and cleared when the list changes.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const lastClicked = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const listKey = [appId, since, platform, userId, screen ?? '', order, recording].join('|');
  useEffect(() => {
    setPicked(new Set());
    lastClicked.current = null;
  }, [listKey]);
  // Deleting the whole of the last page leaves it empty: step back to the one before.
  useEffect(() => {
    if (res.data && res.data.rows.length === 0 && page > 0) setPage(page - 1);
  }, [res.data, page]);
  const onPage = pageState(picked, ids);
  const allBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = onPage === 'some';
  }, [onPage]);

  function pick(id: string, shift: boolean) {
    // Read the last row clicked now: React runs the update later, after it has moved on to this row.
    const from = shift ? lastClicked.current : null;
    setPicked((p) => toggle(p, ids, id, from));
    lastClicked.current = id;
  }

  async function removePicked() {
    const n = picked.size;
    const what = n === 1 ? 'this session' : `these ${n} sessions`;
    if (!window.confirm(`Delete ${what} permanently, with their recordings? This can't be undone.`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const gone = await deleteSessions([...picked]);
      setPicked(new Set());
      lastClicked.current = null;
      setNotice(
        gone === n
          ? { ok: true, text: `Deleted ${gone === 1 ? '1 session' : `${gone} sessions`}.` }
          : { ok: false, text: `Deleted ${gone} of ${n}. The rest had already gone, or your account can't delete sessions.` },
      );
      res.reload();
    } catch (err) {
      setNotice({ ok: false, text: `Nothing was deleted: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  function changeOrder(next: Order) {
    setOrder(next);
    setPage(0);
    try {
      localStorage.setItem(ORDER_KEY, next);
    } catch {
      // Not saved for next time; the list still changes.
    }
  }

  return (
    <>
      <h2>
        Sessions {screen && <span className="muted small">starting or ending on {screen}</span>}
      </h2>
      <div className="filters">
        {known && (
          <>
            <select aria-label="Order" value={order} onChange={(e) => changeOrder(e.target.value as Order)}>
              <option value="recordings">Recordings first</option>
              <option value="newest">Newest first</option>
            </select>
            <select
              aria-label="Recording"
              value={recording}
              onChange={(e) => (setRecording(e.target.value as '' | 'with' | 'without'), setPage(0))}
            >
              <option value="">With or without a recording</option>
              <option value="with">With a recording</option>
              <option value="without">Without a recording</option>
            </select>
          </>
        )}
        <select aria-label="Platform" value={platform} onChange={(e) => (setPlatform(e.target.value), setPage(0))}>
          <option value="">All platforms</option>
          <option value="ios">iOS</option>
          <option value="android">Android</option>
          <option value="web">Web</option>
        </select>
        <input
          placeholder="Search user id"
          value={userId}
          onChange={(e) => (setUserId(e.target.value), setPage(0))}
        />
        {screen && <a href="#/sessions">Clear screen filter</a>}
      </div>
      <p className="legend muted small">
        <span><WebIcon /> Web visit</span>
        <span><PhoneIcon /> App session</span>
        {known ? (
          <span className="rec-icon"><RecordingIcon /> <span className="muted">Has a recording</span></span>
        ) : (
          <span>
            To see which sessions have a recording, run <code>supabase/setup.sql</code> again in the Supabase SQL editor.
          </span>
        )}
      </p>
      {notice && <p className={notice.ok ? 'ok' : 'error'} role="status">{notice.text}</p>}
      {isAdmin && picked.size > 0 && (
        <div className="bulk" role="region" aria-label="Selected sessions">
          <strong>{picked.size === 1 ? '1 session selected' : `${picked.size} sessions selected`}</strong>
          <span className="hint">Shift-click to select a run of rows</span>
          <button className="link" onClick={() => setPicked(new Set())} disabled={busy}>
            Clear
          </button>
          <button className="danger" onClick={removePicked} disabled={busy}>
            {busy ? 'Deleting…' : picked.size === 1 ? 'Delete session' : `Delete ${picked.size} sessions`}
          </button>
        </div>
      )}
      {res.error && <p className="error">{res.error}</p>}
      {res.data && res.data.rows.length === 0 && <Empty />}
      {res.data && res.data.rows.length > 0 && (
        <>
          <table className="clickable">
            <thead>
              <tr>
                {isAdmin && (
                  <th className="pick-col">
                    <label>
                      <input
                        ref={allBox}
                        type="checkbox"
                        aria-label={onPage === 'all' ? 'Unselect every session on this page' : 'Select every session on this page'}
                        checked={onPage === 'all'}
                        onChange={() => setPicked((p) => togglePage(p, ids))}
                      />
                    </label>
                  </th>
                )}
                <th className="kind-col">
                  <span className="sr-only">Kind and recording</span>
                </th>
                <th>Started</th>
                <th>Length</th>
                <th>Journey</th>
                <th className="num">Screens</th>
                <th className="num">Taps</th>
                {showApp && <th>App</th>}
                <th>Device</th>
                <th>User</th>
              </tr>
            </thead>
            <tbody>
              {res.data.rows.map((s) => (
                <tr
                  key={s.id}
                  onClick={() => go(`session/${s.id}`)}
                  className={[s.has_recording ? 'recorded' : '', picked.has(s.id) ? 'picked' : ''].filter(Boolean).join(' ') || undefined}
                >
                  {isAdmin && (
                    <td
                      className="pick-col"
                      onClick={(e) => e.stopPropagation()}
                      // Shift-click would otherwise also select the text of the rows in between.
                      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                    >
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`Select the session from ${formatDateTime(s.started_at)}`}
                          checked={picked.has(s.id)}
                          onClick={(e) => pick(s.id, e.shiftKey)}
                          onChange={() => {}}
                        />
                      </label>
                    </td>
                  )}
                  <td className="kind-col">
                    <SessionKind session={s} known={known} />
                  </td>
                  <td>{formatDateTime(s.started_at)}</td>
                  <td>{formatDuration(sessionSeconds(s))}</td>
                  <td>
                    {s.first_screen ?? '?'}
                    {s.last_screen && s.last_screen !== s.first_screen ? ` → ${s.last_screen}` : ''}
                  </td>
                  <td className="num">{s.screen_count}</td>
                  <td className="num">{s.tap_count}</td>
                  {showApp && <td className="muted">{s.app_id}</td>}
                  <td>
                    {s.platform ?? '?'} {s.os_version ?? ''}
                    {s.app_version ? <span className="muted"> · v{s.app_version}</span> : null}
                  </td>
                  <td className="muted">{s.user_id ?? 'anonymous'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <button disabled={page === 0} onClick={() => setPage(page - 1)}>
              {order === 'recordings' && known ? 'Previous' : 'Newer'}
            </button>
            <span className="muted small">
              {page * PAGE + 1} to {page * PAGE + res.data.rows.length} of {res.data.total}
            </span>
            <button disabled={(page + 1) * PAGE >= res.data.total} onClick={() => setPage(page + 1)}>
              {order === 'recordings' && known ? 'Next' : 'Older'}
            </button>
          </div>
          {isAdmin && picked.size > 0 && <div className="bulk-space" />}
        </>
      )}
    </>
  );
}
