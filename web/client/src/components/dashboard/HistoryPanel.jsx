import { useEffect, useId, useRef, useState } from 'react';
import Button from '../../ui/Button.jsx';
import EmptyState from '../../ui/EmptyState.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import SidePanel from '../../ui/SidePanel.jsx';
import Skeleton from '../../ui/Skeleton.jsx';

const strings = {
  title: 'History',
  intro: 'Restoring a version replaces the current draft. It does not change the published version until you publish.',
  loadFailed: 'History could not be loaded',
  updateFailed: 'History could not be updated',
  empty: 'No published versions yet.',
  current: 'Current',
  restore: 'Restore',
  restoring: 'Restoring…',
  confirm: (number) => `Restore version ${number} into the draft?`,
  confirmDetail: 'This replaces the current draft. The published version stays unchanged until you publish.',
  confirmAction: (number) => `Restore version ${number}`,
  cancel: 'Cancel',
};

function formatPublished(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export default function HistoryPanel({ versions, current, onRestore, onClose, busy, error, retry }) {
  const [pendingRestore, setPendingRestore] = useState(null);
  const confirmRef = useRef(null);
  const restoreRefs = useRef({});
  const id = useId();
  const isBusy = Boolean(busy);
  const errorMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : error ? String(error) : '';

  useEffect(() => {
    if (pendingRestore !== null) confirmRef.current?.focus();
  }, [pendingRestore]);

  useEffect(() => {
    if (pendingRestore !== null && (!Array.isArray(versions) || !versions.some((version) => version?.number === pendingRestore) || pendingRestore === current)) {
      setPendingRestore(null);
    }
  }, [versions, current, pendingRestore]);

  const startRestore = (number) => {
    if (isBusy || number === current || !onRestore) return;
    setPendingRestore(number);
  };

  const cancelRestore = () => {
    const number = pendingRestore;
    setPendingRestore(null);
    if (number !== null) restoreRefs.current[number]?.focus();
  };

  const confirmRestore = () => {
    if (isBusy || pendingRestore === null || pendingRestore === current || !onRestore) return;
    const number = pendingRestore;
    setPendingRestore(null);
    restoreRefs.current[number]?.focus();
    onRestore(number);
  };

  return (
    <SidePanel open title={strings.title} onClose={onClose}>
      <p className="muted small">{strings.intro}</p>
      {errorMessage && (
        <ErrorState
          what={Array.isArray(versions) ? strings.updateFailed : strings.loadFailed}
          message={errorMessage}
          onRetry={retry}
          retrying={isBusy && versions === null}
        />
      )}
      {versions === null && !errorMessage && <Skeleton lines={3} />}
      {Array.isArray(versions) && versions.length === 0 && !errorMessage && <EmptyState message={strings.empty} />}
      {Array.isArray(versions) && versions.length > 0 && (
        <ol className="history-list">
          {versions.map((version) => {
            const number = version?.number;
            const isCurrent = number === current;
            const confirming = pendingRestore === number;
            const confirmId = `${id}-confirm-${number}`;
            return (
              <li key={number}>
                <strong>Version {number} · {version.name}</strong>
                <span className="muted small">{version.item_count} {version.item_count === 1 ? "tile" : "tiles"}</span>
                {isCurrent && <span aria-current="true"> {strings.current}</span>}
                {version?.published_at && (
                  <>
                    {' '}
                    <time dateTime={version.published_at}>{formatPublished(version.published_at)}</time>
                  </>
                )}
                {version?.published_by_name && <> · {version.published_by_name}</>}
                <div className="row">
                  <Button
                    ref={(element) => {
                      if (element) restoreRefs.current[number] = element;
                      else delete restoreRefs.current[number];
                    }}
                    aria-label={`Choose version ${number}`}
                    disabled={isBusy || isCurrent || !onRestore}
                    onClick={() => startRestore(number)}
                  >
                    {strings.restore}
                  </Button>
                </div>
                {confirming && (
                  <div className="history-confirm" role="group" aria-labelledby={confirmId}>
                    <p id={confirmId}>{strings.confirm(number)} {strings.confirmDetail}</p>
                    <div className="row">
                      <Button
                        ref={confirmRef}
                        variant="primary"
                        aria-label={strings.confirmAction(number)}
                        disabled={isBusy}
                        onClick={confirmRestore}
                      >
                        {isBusy ? strings.restoring : strings.confirmAction(number)}
                      </Button>
                      <Button aria-label={`Cancel restore of version ${number}`} disabled={isBusy} onClick={cancelRestore}>
                        {strings.cancel}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </SidePanel>
  );
}
