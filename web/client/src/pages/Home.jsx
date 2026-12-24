import Workbook from '../components/Workbook.jsx';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api, can, currentMe } from '../api.js';
import { HOME, destinations, failure, inFolder, pathText, pathTo, placeOf, requestFor } from '../components/folders.js';
import { reportHref } from '../components/reportQuery.js';
import { isOpenToEveryone, mayEdit, mayManage, mayShare } from '../components/sharing/contentAccess.js';
import CreateAccess from '../components/sharing/CreateAccess.jsx';
import SharePanel from '../components/sharing/SharePanel.jsx';
import SharedWithMe from '../components/sharing/SharedWithMe.jsx';
import { creationChoice, moveWarnings, sharedEntries } from '../components/sharing/sharing.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import Icon from '../ui/icons.jsx';
import Menu from '../ui/Menu.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SidePanel from '../ui/SidePanel.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Toast from '../ui/Toast.jsx';
import { describeReport } from './Reports.jsx';

// Home (#/home) and a folder (#/home/<id>), plan 1.6 package 2, task 1.6.2, ADR 0040: the folders, dashboards and reports of
// one place. At Home are the top folders and everything that is in no folder. The pages Dashboards and Reports still list all.
//
// - Three reads (the tree, the dashboards, the reports), each with its own loading, failure and "Try again". Only the newest
//   answer of each counts, and none once the page is left; App.jsx opens a new page for each address, so a folder never shows
//   another one's rows. A read that fails takes its older rows off the page.
// - New folder, Rename and Move open the side panel (pattern 3 of docs/design/ui-patterns.md); a deletion is confirmed in a
//   Dialog. One request per action. While it waits for the sign-in service, "Try again" sends it now and Cancel drops it. A
//   failure stays where the person is looking until they try again or cancel. After any end but a dropped one the three lists
//   are read again, so that a folder someone else deleted is gone from the page and the picker.
// - Choosing what the open panel already shows (New folder again, the same row's Move) keeps what was typed or chosen and brings
//   the focus back into it. Focus never ends on nothing: it returns to the control that opened the panel or dialog, else goes to
//   "New folder", or to "Go to Home" on the page of a folder that is gone.
// - Moving a report or dashboard sends its new place and optional access choice (components/folders.js), never the rest of it.
// - Without content.write (a Viewer) the page only shows. The server decides; the page hides.

const MAX_NAME = 200; // characters (code points), as the server counts them (platform/src/routes/folders.ts)

const strings = {
  home: 'Home',
  intro: 'Folders pass their access on to the reports, dashboards and folders inside them.',
  share: 'Share',
  openToEveryone: 'Open to everyone',
  keepAccess: 'Keep who has access',
  useFolderAccess: 'Use the folder’s access',
  folders: 'Folders',
  dashboards: 'Dashboards',
  reports: 'Reports',
  loading: { folders: 'Loading folders…', dashboards: 'Loading dashboards…', reports: 'Loading reports…' },
  updating: 'Loading',
  readFailed: {
    folders: 'The folders could not be loaded',
    dashboards: 'The dashboards could not be loaded',
    reports: 'The reports could not be loaded',
  },
  emptyHome: 'There are no folders, dashboards or reports yet.',
  emptyFolder: 'This folder is empty.',
  emptyFolderWrites: 'This folder is empty. Use Move on a report, a dashboard or another folder to put it here.',
  missing: 'This folder does not exist any more, or it has not been shared with you.',
  back: 'Go to Home',
  updated: (time) => `updated ${new Date(time).toLocaleString()}`,
  tiles: (n) => `${n} tile${n === 1 ? '' : 's'}`,
  holds: (folder) => (folder.children.length ? `${folder.children.length} folder${folder.children.length === 1 ? '' : 's'} inside` : ''),
  newFolder: 'New folder',
  rename: 'Rename',
  move: 'Move',
  delete: 'Delete',
  actionsFor: (name) => `Actions for “${name}”`,
  moveFor: (name) => `Move “${name}”`,
  panel: {
    create: () => 'New folder',
    rename: (name) => `Rename “${name}”`,
    move: (name) => `Move “${name}”`,
  },
  createIn: (path) => `The folder is made in: ${path}`,
  isIn: (path) => `It is now in: ${path}`,
  chosen: (path) => `Chosen: ${path}`,
  name: 'Name',
  nameNeeded: 'Give the folder a name.',
  nameTooLong: `The name is too long. It can have at most ${MAX_NAME} characters.`,
  destination: 'Move to',
  confirm: { create: 'Create', rename: 'Save', move: 'Move', delete: 'Delete folder' },
  busy: { create: 'Creating…', rename: 'Saving…', move: 'Moving…', delete: 'Deleting…' },
  done: { create: 'Folder created', rename: 'Folder renamed', move: 'Moved', delete: 'Folder deleted' },
  cancel: 'Cancel',
  retry: 'Try again',
  deleteTitle: 'Delete folder',
  deleteText: (name) => `Delete the folder “${name}”? Only an empty folder can be deleted.`,
  waiting: 'The sign-in service is not answering, so nothing has been changed yet. Try again, or cancel.',
  waitingAutomatic: 'The sign-in service is not answering, so nothing has been changed yet. CubeBI will try again by itself in a few seconds. Try again now, or cancel.',
  failures: {
    emptyFirst: 'Move or delete what is in it first.',
    gone: 'It does not exist any more. Someone may have deleted it.',
    folderGone: 'The folder this one would be made in does not exist any more.',
    placeGone: 'The folder you chose does not exist any more. Choose another place.',
  },
};
const LISTS = { folders: '/api/folders', dashboards: '/api/dashboards', reports: '/api/reports' };
const NAMES = Object.keys(LISTS);
const NOTHING = { rows: null, error: '', loading: true };

/** The three lists: { folders: { rows, error, loading }, … } and a function that reads one of them, or all, again. */
function useLists() {
  const [lists, setLists] = useState({ folders: NOTHING, dashboards: NOTHING, reports: NOTHING });
  const newest = useRef({ folders: 0, dashboards: 0, reports: 0 });
  const read = useCallback((names = NAMES) => {
    for (const name of names) {
      newest.current[name] += 1;
      const mine = newest.current[name];
      const put = (next) => {
        if (mine === newest.current[name]) setLists((all) => ({ ...all, [name]: { ...all[name], ...next } }));
      };
      put({ loading: true, error: '' });
      api.get(LISTS[name]).then(
        (rows) => put({ rows, loading: false }),
        (e) => put({ rows: null, error: e.message, loading: false }),
      );
    }
  }, []);
  useEffect(() => {
    read();
    const counts = newest.current;
    return () => { for (const name of NAMES) counts[name] += 1; };
  }, [read]);
  return [lists, read];
}

/** What a list shows instead of rows while it has none: that it loads, that it failed, that the role may not. */
function ListState({ name, list, onRetry }) {
  if (list.error) {
    return isRoleRefusal(list.error)
      ? <NoAccess compact />
      : <ErrorState what={strings.readFailed[name]} message={list.error} onRetry={onRetry} />;
  }
  return list.rows ? null : <Skeleton lines={2} label={strings.loading[name]} />;
}

const CLOSED = { act: null, kind: 'folder', thing: null, folderId: null, name: '', place: HOME, accessChoice: 'private', accessMode: 'keep', busy: false, waiting: null, error: '', opening: 0 };

// Whether the open folder was just deleted: its page ends with it, so the page of the folder it was in, which opens next, says
// so (the toast) and takes the focus. Read once, as that page opens.
let openFolderDeleted = false;

export default function Home({ id, navigate }) {
  const writes = can('content.write');
  const [lists, read] = useLists();
  const [ask, setAsk] = useState(CLOSED); // the open panel or dialog, and how its request stands
  const [shareTarget, setShareTarget] = useState(null);
  const [toast, setToast] = useState({ id: 0, message: '' });
  const abort = useRef(null);
  const alive = useRef(true); // false once the page is left: an action that ends later moves nobody anywhere
  const newButton = useRef(null);
  const homeButton = useRef(null); // "Go to Home", on the page of a folder that is not there
  const wantsFocus = useRef(false); // the panel or dialog closed: if the control that opened it went, focus goes to the page's first action
  const tree = lists.folders.rows;
  const path = tree && id !== undefined ? pathTo(tree, id) : [];
  const folder = path?.length ? path[path.length - 1] : null;
  const here = folder ? folder.id : null;

  useEffect(() => {
    alive.current = true;
    if (openFolderDeleted) {
      openFolderDeleted = false;
      wantsFocus.current = true;
      setToast({ id: 1, message: strings.done.delete });
    }
    return () => {
      alive.current = false;
      abort.current?.abort(); // drops a request that still waits for the sign-in service; one being sent runs to its end
    };
  }, []);

  // The row an action was started from may be gone once the lists are read again, and focus with it.
  useEffect(() => {
    if (!wantsFocus.current || ask.act || NAMES.some((name) => lists[name].loading)) return;
    wantsFocus.current = false;
    if (document.activeElement === document.body) (newButton.current || homeButton.current)?.focus();
  }, [lists, ask.act]);

  const open = (act, kind = 'folder', thing = null, workbook = false) => {
    if (ask.busy) return; // its request runs: the open panel shows it
    setShareTarget(null);
    setAsk((a) => {
      const opening = a.opening + 1; // counted, so that the panel takes the focus each time (its focusKey)
      if (Boolean(a.workbook) === workbook && a.act === act && a.kind === kind && a.thing?.id === thing?.id) return { ...a, opening }; // open already: nothing typed is lost
      return { ...CLOSED, workbook, act, kind, thing, folderId: here, name: act === 'rename' ? thing.name : '', place: thing ? placeOf(kind, thing) : HOME, opening };
    });
  };
  const close = () => {
    wantsFocus.current = true;
    setAsk(CLOSED);
  };
  // What the open panel is about, as the lists hold it now (they may have been read again while it was open).
  const newestOf = (kind, thing) => (kind === 'folder'
    ? (tree && pathTo(tree, thing.id)?.at(-1))
    : lists[`${kind}s`].rows?.find((row) => row.id === thing.id)) || thing;
  const about = ask.thing && newestOf(ask.kind, ask.thing);
  const places = ask.act === 'move' && tree ? destinations(tree, strings.home, ask.kind === 'folder' ? about.id : null, f => mayEdit(f) && (ask.kind === 'report' || !f.workbook)) : [];
  // A place that has gone from the picker cannot be sent while the picker shows another: the thing's own place then, or Home.
  const place = [ask.place, about && placeOf(ask.kind, about), HOME].find((p) => places.some(({ value }) => value === p)) ?? HOME;
  const noPicker = ask.act === 'move' && !tree; // the folders could not be read again: nothing can be chosen, or sent
  const destinationFolder = ask.act === 'move' && place !== HOME && tree ? pathTo(tree, place)?.at(-1) || null : null;
  const warnings = ask.act === 'move' ? moveWarnings(about, destinationFolder, destinationFolder ? ask.accessMode : 'keep') : [];

  const confirm = async () => {
    if (ask.waiting) {
      ask.waiting.run();
      return;
    }
    if (ask.busy || noPicker) return;
    const { act, kind } = ask;
    const thing = about;
    if ((act === 'create' || act === 'rename') && !ask.name.trim()) {
      setAsk((a) => ({ ...a, error: strings.nameNeeded }));
      return;
    }
    if ((act === 'create' || act === 'rename') && Array.from(ask.name.trim()).length > MAX_NAME) {
      setAsk((a) => ({ ...a, error: strings.nameTooLong }));
      return;
    }
    const request = requestFor({ ...ask, thing, place, accessChoice: creationChoice(currentMe(), ask.accessChoice) });
    if (!request) {
      close(); // nothing to change, so nothing is sent
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setAsk((a) => ({ ...a, place, busy: true, error: '' }));
    const options = {
      signal: controller.signal,
      onWait: (run, info) => setAsk((a) => ({ ...a, waiting: run ? { run, automatic: Boolean(info?.automatic) } : null })),
    };
    try {
      if (request.method === 'POST') await api.post(request.path, request.body, options);
      else if (request.method === 'PUT') await api.put(request.path, request.body, options);
      else await api.del(request.path, options);
    } catch (e) {
      if (!alive.current) return;
      if (e?.name === 'AbortError') {
        close(); // dropped while it waited: the platform had refused it, so nothing was changed
        return;
      }
      setAsk((a) => ({ ...a, busy: false, waiting: null, error: failure(act, e, strings.failures) }));
      read();
      return;
    }
    if (!alive.current) return;
    if (act === 'delete' && kind === 'folder' && thing.id === here) {
      openFolderDeleted = true;
      navigate(path.length > 1 ? `#/home/${path.at(-2).id}` : '#/home'); // the open folder is gone: to the one it was in, as the tree shows it
      return;
    }
    close();
    setToast((t) => ({ id: t.id + 1, message: ask.workbook ? 'Workbook created' : strings.done[act] }));
    read();
  };
  // What the open panel's fields hold. While its request runs nothing changes; the fields keep the focus.
  const change = (fields) => setAsk((a) => (a.busy ? a : { ...a, ...fields, error: '' }));
  // Safe to call twice (ui/Dialog.jsx). While the request is being sent its outcome follows, and nothing closes.
  const cancel = () => {
    if (ask.waiting) abort.current?.abort();
    else if (!ask.busy) close();
  };

  let waiting = '';
  if (ask.waiting) waiting = ask.waiting.automatic ? strings.waitingAutomatic : strings.waiting;
  const sending = ask.busy && !ask.waiting;
  const goOn = ask.waiting || (ask.error && ask.act === 'delete') ? strings.retry : strings.confirm[ask.act];
  const inPanel = ask.act && ask.act !== 'delete';
  const whole = (p) => (p.length ? `${strings.home} / ${pathText(p)}` : strings.home);
  // Where the new folder goes, or where the thing is; nothing when the tree does not hold that folder (any more).
  const placeText = () => {
    const at = about ? placeOf(ask.kind, about) : String(ask.folderId ?? HOME);
    const p = at === HOME ? [] : pathTo(tree || [], at);
    return p && (about ? strings.isIn(whole(p)) : strings.createIn(whole(p)));
  };

  // The same key in both layouts below: the open panel stays the same one when the open folder turns out to be gone.
  const parts = (
    <Fragment key="parts">
      <SidePanel open={Boolean(inPanel)} title={ask.workbook ? 'New workbook' : inPanel ? strings.panel[ask.act](about?.name) : ''} focusKey={ask.opening} onClose={cancel}>
        <form
          className="home-form"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          {inPanel && placeText() && <p className="muted small">{placeText()}</p>}
          {noPicker && <ListState name="folders" list={lists.folders} onRetry={() => read(['folders'])} />}
          {ask.workbook && <p>Move saved reports here to make tabs. Sharing the workbook also shares its reports.</p>}
          {ask.act === 'move' ? tree && (
            <>
              <Field label={strings.destination}>
                <select value={place} aria-disabled={ask.busy || undefined} onChange={(e) => change({ place: e.target.value, accessMode: 'keep' })}>
                  {places.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <p className="small">{strings.chosen(places.find(({ value }) => value === place).label)}</p>
              {destinationFolder && (
                <fieldset className="create-access">
                  <legend>Access after the move</legend>
                  <label className="create-access-option"><input type="radio" name="move-access" value="keep" checked={ask.accessMode === 'keep'} disabled={ask.busy} onChange={() => change({ accessMode: 'keep' })} /> {strings.keepAccess}</label>
                  <label className="create-access-option"><input type="radio" name="move-access" value="folder" checked={ask.accessMode === 'folder'} disabled={ask.busy} onChange={() => change({ accessMode: 'folder' })} /> {strings.useFolderAccess}</label>
                </fieldset>
              )}
              {warnings.length > 0 && <div className="share-warnings">{warnings.map((w) => <p key={w} className="small" role="status">{w}</p>)}</div>}
            </>
          ) : (
            <>
              <Field label={strings.name}>
                <input value={ask.name} readOnly={ask.busy} onChange={(e) => change({ name: e.target.value })} />
              </Field>
              {ask.act === 'create' && <CreateAccess disabled={ask.busy} me={currentMe()} inFolder={here !== null} value={ask.accessChoice} onChange={(accessChoice) => change({ accessChoice })} />}
            </>
          )}
          {(waiting || ask.error) && <p className="error small" role="alert">{waiting || ask.error}</p>}
          <div className="dialog-actions">
            <Button aria-disabled={sending || undefined} onClick={cancel}>{strings.cancel}</Button>
            <Button type="submit" variant="primary" aria-disabled={sending || noPicker || undefined}>{sending ? strings.busy[ask.act] : goOn}</Button>
          </div>
        </form>
      </SidePanel>
      <Dialog
        open={ask.act === 'delete'}
        title={strings.deleteTitle}
        danger
        busy={sending}
        error={waiting || ask.error}
        confirmLabel={goOn || strings.confirm.delete}
        busyLabel={strings.busy.delete}
        cancelLabel={strings.cancel}
        onConfirm={confirm}
        onCancel={cancel}
      >
        <p>{ask.act === 'delete' && strings.deleteText(about.name)}</p>
      </Dialog>
      <Toast id={toast.id} message={toast.message} tone="success" onDismiss={() => setToast((t) => ({ ...t, message: '' }))} />
      {shareTarget && <SharePanel kind={shareTarget.kind} id={shareTarget.thing.id} open onClose={() => setShareTarget(null)} onChanged={read} />}
    </Fragment>
  );

  // A folder's name and place are only known with the tree, so its page waits for that read.
  if (id !== undefined && !folder) {
    return (
      <div className={`page home${inPanel || shareTarget ? ' with-panel' : ''}`}>
        <PageHeader crumbs={[{ label: strings.home, href: '#/home' }]} title={strings.folders} />
        {tree
          ? <EmptyState message={strings.missing} action={<Button href="#/home" ref={homeButton}>{strings.back}</Button>} />
          : <ListState name="folders" list={lists.folders} onRetry={() => read(['folders'])} />}
        {parts}
      </div>
    );
  }

  const startShare = (kind, thing) => {
    if (ask.busy) return;
    setAsk(CLOSED);
    setShareTarget({ kind, thing });
  };
  const folderActions = (f) => [
    ...(mayShare(f, writes) ? [{ id: 'share', label: strings.share, onSelect: () => startShare('folder', f) }] : []),
    { id: 'rename', label: strings.rename, onSelect: () => open('rename', 'folder', f) },
    { id: 'move', label: strings.move, onSelect: () => open('move', 'folder', f) },
    { id: 'delete', label: strings.delete, danger: true, onSelect: () => open('delete', 'folder', f) },
  ].filter(({ id }) => id === 'share' ? true : id === 'rename' ? mayEdit(f) : mayManage(f));
  const shareButton = (kind, thing) => writes && mayShare(thing, writes) && (
    <Button variant="link" aria-label={`${strings.share} “${thing.name}”`} onClick={() => startShare(kind, thing)}>{strings.share}</Button>
  );
  // Moving needs the tree for its picker.
  const moveButton = (kind, thing) => writes && mayManage(thing) && tree && (
    <Button variant="link" aria-label={strings.moveFor(thing.name)} onClick={() => open('move', kind, thing)}>{strings.move}</Button>
  );
  const rows = {
    folders: tree && (folder ? folder.children : tree),
    dashboards: lists.dashboards.rows && inFolder(lists.dashboards.rows, here, tree),
    reports: lists.reports.rows && inFolder(lists.reports.rows, here, tree),
  };
  const draw = {
    folders: (f) => (
      <div key={f.id} className="list-row">
        <a href={`#/home/${f.id}`} className="list-main">
          <strong className="home-folder"><Icon name="folder" />{f.name}</strong>
          {f.workbook && <span className="muted small">Workbook · {f.tabs.length} / 50</span>}
          {strings.holds(f) && <span className="muted small">{strings.holds(f)}</span>}
          {isOpenToEveryone(f) && <span className="muted small">{strings.openToEveryone}</span>}
        </a>
        {writes && folderActions(f).length > 0 && <Menu className="more-menu" trigger={<Icon name="more" />} triggerLabel={strings.actionsFor(f.name)} label={strings.actionsFor(f.name)} items={folderActions(f)} />}
      </div>
    ),
    dashboards: (d) => (
      <div key={d.id} className="list-row">
        <a href={`#/dashboards/${d.id}`} className="list-main">
          <strong>{d.name}</strong>
          <span className="muted small">{strings.tiles(d.item_count)}</span>
          {isOpenToEveryone(d) && <span className="muted small">{strings.openToEveryone}</span>}
        </a>
        {shareButton('dashboard', d)}
        {moveButton('dashboard', d)}
      </div>
    ),
    reports: (r) => (
      <div key={r.id} className="list-row">
        <a href={reportHref(r, writes)} className="list-main">
          <strong>{r.name}</strong>
          <span className="muted small">{describeReport(r)} · {strings.updated(r.updated_at)}</span>
          {isOpenToEveryone(r) && <span className="muted small">{strings.openToEveryone}</span>}
        </a>
        {shareButton('report', r)}
        {moveButton('report', r)}
      </div>
    ),
  };
  const empty = NAMES.every((name) => rows[name]?.length === 0);
  const canCreate = !folder?.workbook && writes && (!folder || mayEdit(folder));
  const emptyText = canCreate ? strings.emptyFolderWrites : strings.emptyFolder;
  const updating = NAMES.some((name) => lists[name].loading && lists[name].rows);
  return (
    <div className={`page home${inPanel || shareTarget ? ' with-panel' : ''}`}>
      <PageHeader
        crumbs={folder ? [{ label: strings.home, href: '#/home' }, ...path.slice(0, -1).map((f) => ({ label: f.name, href: `#/home/${f.id}` }))] : []}
        title={folder ? folder.name : strings.home}
        controls={canCreate && <Button onClick={() => open('create', 'folder', null, true)}>New workbook</Button>}
        primary={canCreate && <Button ref={newButton} variant="primary" onClick={() => open('create')}>{strings.newFolder}</Button>}
        more={writes && folder ? folderActions(folder) : []}
      />
      {folder?.workbook ? (
        <Workbook folder={folder} reports={rows.reports} editable={writes && mayEdit(folder)}
          reload={read} updating={updating} />
      ) : <p className="muted small">{strings.intro}</p>}
      {updating && <div className="loading-bar" aria-label={strings.updating} />}
      {empty && !folder?.workbook && <EmptyState message={folder ? emptyText : strings.emptyHome} />}
      {NAMES.map((name) => (rows[name]?.length === 0 ? null : (
        <section key={name} className="home-list" data-list={name} aria-busy={lists[name].loading || undefined}>
          <h2>{strings[name]}</h2>
          {rows[name]
            ? <div className="list">{rows[name].map(draw[name])}</div>
            : <ListState name={name} list={lists[name]} onRetry={() => read([name])} />}
        </section>
      )))}
      {!folder && <SharedWithMe entries={sharedEntries({ folders: tree, dashboards: lists.dashboards.rows, reports: lists.reports.rows })} />}
      {parts}
    </div>
  );
}
