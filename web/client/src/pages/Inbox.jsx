import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { notice } from '../components/inbox/notices.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const strings = {
  title: 'Inbox', all: 'Mark all as read', read: 'Mark as read', unread: 'Unread',
  empty: 'Shared reports, dashboards and folders appear here, along with new matches from your daily alerts.',
  viewAs: 'The inbox is hidden while viewing as another role. Stop viewing as to see your own inbox.',
  failed: 'The inbox could not be loaded', failedWrite: 'The inbox could not be updated',
  more: 'Show older notifications', loading: 'Loading…',
};

export default function Inbox() {
  const [page, setPage] = useState(null);
  const [cursor, setCursor] = useState({ before: null });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { before } = cursor;
    setError(null);
    setBusy(true);
    api.get('/api/inbox' + (before ? '?before=' + before : ''), { signal: controller.signal })
      .then(({ items, viewAs }) => {
        if (controller.signal.aborted) return;
        setPage((last) => ({
          items: before && !viewAs ? [...last.items, ...items] : items,
          viewAs, more: items.length === 50,
        }));
      })
      .catch((e) => { if (!controller.signal.aborted) setError({ message: e.message }); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [cursor]);

  async function mark(item) {
    if (writing) return;
    setWriting(true);
    setError(null);
    const through = page.items[0].id;
    try {
      await api.post('/api/inbox/read', item ? { ids: [item.id] } : { through });
      setPage((last) => ({ ...last, items: last.items.map((i) =>
        (item ? i.id === item.id : i.id <= through) ? { ...i, readAt: i.readAt || new Date().toISOString() } : i) }));
      window.dispatchEvent(new Event('cubebi-inbox'));
    } catch (e) {
      setError({ message: e.message, retry: () => mark(item) });
    } finally {
      setWriting(false);
    }
  }

  const anyUnread = page?.items.some((i) => !i.readAt) || page?.more;
  return (
    <div className="page">
      <PageHeader title={strings.title} primary={anyUnread &&
        <Button disabled={writing || busy} onClick={() => mark(null)}>{strings.all}</Button>} />
      {error && <ErrorState what={error.retry ? strings.failedWrite : strings.failed} message={error.message}
        onRetry={error.retry || (() => setCursor({ ...cursor }))} />}
      {!page && busy && <Skeleton lines={4} />}
      {page && !page.items.length && <EmptyState message={page.viewAs ? strings.viewAs : strings.empty} />}
      <div className="list">
        {page?.items.map((item) => {
          const { title, caption, href } = notice(item);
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
            <div key={item.id} className="list-row">
              {href ? <a className="list-main" href={href} onClick={() => { if (!item.readAt) mark(item); }}>{detail}</a>
                : <div className="list-main">{detail}</div>}
              {!item.readAt && <Button disabled={writing} onClick={() => mark(item)}>{strings.read}</Button>}
            </div>
          );
        })}
      </div>
      {page?.more && <Button disabled={busy || writing} onClick={() => setCursor({ before: page.items.at(-1).id })}>
        {busy ? strings.loading : strings.more}
      </Button>}
    </div>
  );
}
