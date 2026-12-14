// The bars at the top of the work area: read-only access, the format change, the cloud folder offer,
// a failure of the file watcher and a damaged history store (docs/M1-DESIGN.md, Section 13.1).
// The bars are not modal dialogs. The user can continue to work.

import type { AdapterError, HistoryLocation, ReadOnlyReason, SessionInfo } from '@panelscribe/core';
import { useId, useState } from 'react';
import { providerName } from '../project/session-issues';
import { errorText, type MigrationState } from '../project/use-project';
import { messageText, t, type TextKey } from '../text';
import { CloseIcon } from './Icon';

const READ_ONLY_KEYS: Record<ReadOnlyReason, TextKey> = {
  format_too_new: 'error.project_read_only_format_too_new',
  format_needs_migration: 'error.project_read_only_needs_migration',
  project_file_invalid: 'error.project_read_only_file_invalid',
  locked_by_other_process: 'error.project_read_only_locked',
};

export interface SessionBarsProps {
  session: SessionInfo;
  migration: MigrationState;
  watcherError: AdapterError | null;
  onStartMigration: () => Promise<void>;
  onRestoreSnapshot: (snapshotId: string) => Promise<void>;
  onSetHistoryLocation: (location: HistoryLocation) => Promise<void>;
}

export function SessionBars({
  session,
  migration,
  watcherError,
  onStartMigration,
  onRestoreSnapshot,
  onSetHistoryLocation,
}: SessionBarsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The session in which the user closed the message about the damaged history store. */
  const [damageClosedFor, setDamageClosedFor] = useState<string | null>(null);

  const act = (work: () => Promise<void>): void => {
    setBusy(true);
    setError(null);
    work().then(
      () => setBusy(false),
      (reason: unknown) => {
        setBusy(false);
        setError(errorText(reason));
      },
    );
  };

  const history = session.history;
  const showCloudOffer = session.cloud !== null && history !== null && !history.locationDecided;
  const damagedPath =
    history?.damagedStoreMovedTo != null && damageClosedFor !== session.sessionId
      ? history.damagedStoreMovedTo
      : null;

  return (
    <div className="session-bars">
      {session.access === 'read_only' && session.readOnlyReason !== null && (
        <ReadOnlyBar
          session={session}
          reason={session.readOnlyReason}
          migration={migration}
          busy={busy}
          onStart={() => act(onStartMigration)}
          onRestore={(snapshotId) => act(() => onRestoreSnapshot(snapshotId))}
        />
      )}
      {showCloudOffer && session.cloud !== null && (
        <CloudOffer
          provider={providerName(session.cloud.provider)}
          busy={busy}
          onSelect={(location) => act(() => onSetHistoryLocation(location))}
        />
      )}
      {watcherError !== null && (
        <div className="bar bar-warning" role="alert" data-testid="watcher-bar">
          <p>{messageText(watcherError.messageKey, watcherError.params)}</p>
        </div>
      )}
      {damagedPath !== null && (
        <div className="bar bar-warning" role="status" data-testid="damaged-bar">
          <p>{t('history.damaged_moved', { path: damagedPath })}</p>
          <button
            type="button"
            className="icon-button"
            aria-label={t('dialog.close')}
            title={t('dialog.close')}
            onClick={() => setDamageClosedFor(session.sessionId)}
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {error !== null && (
        <p role="alert" className="alert bar-alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ReadOnlyBar({
  session,
  reason,
  migration,
  busy,
  onStart,
  onRestore,
}: {
  session: SessionInfo;
  reason: ReadOnlyReason;
  migration: MigrationState;
  busy: boolean;
  onStart: () => void;
  onRestore: (snapshotId: string) => void;
}) {
  const titleId = useId();
  const found = session.formatVersion ?? 0;
  const supported = session.supportedFormatVersion;

  if (reason !== 'format_needs_migration') {
    return (
      <div className="bar" role="status" data-testid="read-only-bar">
        <span className="tag tag-strong">{t('session.read_only')}</span>
        <p>{t(READ_ONLY_KEYS[reason], { found, supported })}</p>
      </div>
    );
  }

  return (
    <section className="bar bar-column" aria-labelledby={titleId} data-testid="migration-bar">
      <div className="bar-head">
        <span className="tag tag-strong">{t('session.read_only')}</span>
        <h2 id={titleId} className="bar-title">
          {t('migration.title')}
        </h2>
      </div>
      <p>{t('migration.text', { found, supported })}</p>
      {migration.status === 'not_available' && (
        <p role="alert" className="alert">
          {t('migration.not_available', { found })}
        </p>
      )}
      {migration.status === 'failed' && (
        <p role="alert" className="alert">
          {t('migration.failed')}
        </p>
      )}
      <div className="actions">
        {migration.status === 'failed' ? (
          <button
            type="button"
            className="button button-primary"
            disabled={busy}
            onClick={() => onRestore(migration.snapshotId)}
          >
            {t('history.restore_button')}
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary"
            disabled={
              busy || migration.status === 'running' || migration.status === 'not_available'
            }
            onClick={onStart}
          >
            {t('migration.start')}
          </button>
        )}
      </div>
    </section>
  );
}

function CloudOffer({
  provider,
  busy,
  onSelect,
}: {
  provider: string;
  busy: boolean;
  onSelect: (location: HistoryLocation) => void;
}) {
  const titleId = useId();
  return (
    <section className="bar bar-column" aria-labelledby={titleId} data-testid="cloud-offer">
      <h2 id={titleId} className="bar-title">
        {t('cloud.offer_title', { provider })}
      </h2>
      <p>{t('cloud.offer_text')}</p>
      <div className="actions">
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() => onSelect('app_data')}
        >
          {t('cloud.offer_app_data')}
        </button>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => onSelect('project')}
        >
          {t('cloud.offer_project')}
        </button>
      </div>
    </section>
  );
}
