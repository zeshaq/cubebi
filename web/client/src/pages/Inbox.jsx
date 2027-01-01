import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import ChatSchedule from '../components/ChatSchedule.jsx';
import DownloadButtons from '../components/DownloadButtons.jsx';
import { notice } from '../components/inbox/notices.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import './Inbox.css';

const strings = {
  title: 'Inbox', all: 'Mark all as read', read: 'Mark as read', unread: 'Unread',
  empty: 'Shared reports, dashboards and folders appear here, along with new matches from your daily alerts.',
  viewAs: 'The inbox is hidden while viewing as another role. Stop viewing as to see your own inbox.',
  failed: 'The inbox could not be loaded', failedWrite: 'The inbox could not be updated',
  more: 'Show older notifications', loading: 'Loading…',
  showAnswer: 'Read answer', hideAnswer: 'Hide answer', unavailable: 'This answer is no longer available.',
  leave: 'Leave schedule', leaveTitle: 'Leave this schedule?',
  leaveBody: 'You will stop receiving links to this dashboard from this sender, even if they recreate the schedule.',
  leaveFailed: 'Could not leave this schedule. Please try again.',
};

function answerText(data) {
  const { answer, answeredAt } = data ?? {};
  if (typeof answer !== 'string' || !answer.trim() || new TextEncoder().encode(answer).length > 16 * 1024 ||
      typeof answeredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(answeredAt) ||
      !Number.isFinite(Date.parse(answeredAt))) return null;
  return answer;
}

function Answer({ id, unread, writing, onRead, summary }) {
  const [text, setText] = useState(undefined);
  const marked = useRef(false);

  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api.get(`/api/inbox/${id}/answer`, { signal, cancelOnAbort: true })
      .then((data) => { if (!signal.aborted) setText(answerText(data)); })
      .catch(() => { if (!signal.aborted) setText(null); });
    return () => controller.abort();
  }, [id]);

  useEffect(() => {
    if (text && unread && !writing && !marked.current) {
      marked.current = true;
      onRead();
    }
  }, [text, unread, writing, onRead]);

  return (
    <div id={`answer-${id}`} className="inbox-answer" role="status">
      {summary && text && <div className="muted small">AI summary from this run. Check figures against the dashboard.</div>}
      {text === undefined ? strings.loading : text ?? strings.unavailable}
    </div>
  );
}

function DashboardDownloads({ item, writing, onRead }) {
  const [downloaded, setDownloaded] = useState(false);

  useEffect(() => {
    if (!downloaded || writing) return;
    setDownloaded(false);
    if (!item.readAt) onRead();
  }, [downloaded, writing, item.readAt, onRead]);

  return <DownloadButtons kind="dashboard" id={item.object.id} noticeId={item.id}
    dashboardName={item.object.name} onDownloaded={() => setDownloaded(true)} />;
}

export default function Inbox() {
  const [page, setPage] = useState(null);
  const [cursor, setCursor] = useState({ before: null });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [writing, setWriting] = useState(false);
  const writePending = useRef(false);
  const [open, setOpen] = useState(null);
  const [leave, setLeave] = useState(null);

  const leaveId = leave && !page?.viewAs && page?.items.some((item) =>
    item.id === leave.id && notice(item).leaveId === leave.id) ? leave.id : null;

  const openItem = open && !page?.viewAs && page?.items.find((item) => {
    if (item.id !== open.id) return false;
    const { answerId, href } = notice(item);
    return answerId === open.id && href === open.href;
  });

  useEffect(() => {
    if (open && !openItem) setOpen(null);
  }, [open, openItem]);

  useEffect(() => {
    const controller = new AbortController();
    const { before } = cursor;
    setError(null);
    setLeave(null);
    setBusy(true);
    api.get('/api/inbox' + (before ? '?before=' + before : ''), { signal: controller.signal })
      .then(({ items, viewAs, hasQuestion }) => {
        if (controller.signal.aborted) return;
        setPage((last) => ({
          items: viewAs ? [] : before ? [...last.items, ...items] : items,
          viewAs, hasQuestion, more: !viewAs && items.length === 50,
        }));
      })
      .catch((e) => { if (!controller.signal.aborted) setError({ message: e.message }); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [cursor]);

  function beginWrite() {
    if (writePending.current) return false;
    writePending.current = true;
    setWriting(true);
    setError(null);
    return true;
  }

  function endWrite() {
    writePending.current = false;
    setWriting(false);
  }

  async function mark(item) {
    if (!beginWrite()) return;
    const through = page.items[0].id;
    try {
      await api.post('/api/inbox/read', item ? { ids: [item.id] } : { through });
      setPage((last) => ({ ...last, items: last.items.map((i) =>
        (item ? i.id === item.id : i.id <= through) ? { ...i, readAt: i.readAt || new Date().toISOString() } : i) }));
      window.dispatchEvent(new Event('cubebi-inbox'));
    } catch (e) {
      setError({ message: e.message, retry: () => mark(item) });
    } finally {
      endWrite();
    }
  }

  async function leaveSchedule() {
    if (!leaveId || busy || !beginWrite()) return;
    setLeave({ id: leaveId });
    try {
      await api.post(`/api/inbox/${leaveId}/leave`, {});
      setLeave(null);
      setOpen(null);
      setPage(null);
      setBusy(true);
      setCursor({ before: null });
      window.dispatchEvent(new Event('cubebi-inbox'));
    } catch {
      setLeave({ id: leaveId, error: strings.leaveFailed });
    } finally {
      endWrite();
    }
  }

  const anyUnread = page?.items.some((i) => !i.readAt) || page?.more;
  return (
    <div className="page">
      <PageHeader title={strings.title} controls={page?.hasQuestion && !page.viewAs && <ChatSchedule
        onOpen={() => setOpen(null)}
        onChange={() => setCursor({ before: null })}
      />}
        primary={anyUnread &&
        <Button disabled={writing || busy} onClick={() => mark(null)}>{strings.all}</Button>} />
      {error && <ErrorState what={error.retry ? strings.failedWrite : strings.failed} message={error.message}
        onRetry={error.retry || (() => setCursor({ ...cursor }))} />}
      {!page && busy && <Skeleton lines={4} />}
      {page && !page.items.length && <EmptyState message={page.viewAs ? strings.viewAs : strings.empty} />}
      <div className="list">
        {page?.items.map((item) => {
          const { title, caption, href, answerId, leaveId: sharedId } = notice(item);
          const dashboardReady = !page.viewAs && item.kind === 'dashboard_ready' && !sharedId && href &&
            item.object && Number.isSafeInteger(item.id) && item.id > 0;
          const expanded = item === openItem;
          const detail = (
            <>
              <strong>{title}</strong>
              <span className="muted small">
                {!item.readAt && <strong>{strings.unread} · </strong>}
                {caption && <>{caption} · </>}
                <time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString()}</time>
              </span>
            </>
          );
          return (
            <div key={item.id} className={dashboardReady || sharedId ? 'list-row inbox-dashboard-row' :
              answerId ? 'list-row inbox-answer-row' : 'list-row'}>
              {href ? <a className="list-main" href={href} onClick={() => { if (!item.readAt) mark(item); }}>{detail}</a>
                : <div className="list-main">{detail}</div>}
              {answerId && !page.viewAs && <Button aria-expanded={expanded} aria-controls={expanded ? `answer-${answerId}` : undefined}
                onClick={() => setOpen(expanded ? null : { id: answerId, href })}>
                {dashboardReady ? (expanded ? 'Hide summary' : 'Read summary')
                  : (expanded ? strings.hideAnswer : strings.showAnswer)}
              </Button>}
              {sharedId && !page.viewAs &&
                <Button disabled={writing || busy} onClick={() => setLeave({ id: sharedId })}>{strings.leave}</Button>}
              {!item.readAt &&
                <Button disabled={writing} onClick={() => mark(item)}>{strings.read}</Button>}
              {expanded && <Answer summary={dashboardReady} id={answerId} unread={!item.readAt} writing={writing} onRead={() => mark(item)} />}
              {dashboardReady && <DashboardDownloads item={item} writing={writing} onRead={() => mark(item)} />}
            </div>
          );
        })}
      </div>
      {page?.more && <Button disabled={busy || writing} onClick={() => setCursor({ before: page.items.at(-1).id })}>
        {busy ? strings.loading : strings.more}
      </Button>}
      <Dialog open={!!leaveId} title={strings.leaveTitle} confirmLabel={strings.leave}
        busy={writing} error={leave?.error} onConfirm={leaveSchedule} onCancel={() => setLeave(null)}>
        {strings.leaveBody}
      </Dialog>
    </div>
  );
}
