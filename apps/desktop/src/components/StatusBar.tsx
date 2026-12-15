// The status bar: the save state, the words and the spelling language of the open file, the form note,
// the read-only reason, the last milestone, quiet messages, the problem count and the About button
// (docs/M3-DESIGN.md Section 5.3).

import type { SnapshotInfo } from '@panelscribe/core';
import { useEffect, useState } from 'react';
import type { EditorStatus, ReadOnlyReason, SaveState } from '../editor/types';
import { formatCount, formatDate, linkAddress } from '../format';
import type { SpellingLanguage } from '../platform/types';
import { t, type TextKey } from '../text';

/** The time before the status bar shows "Saving" (Section 7.8). */
export const SAVING_DELAY_MS = 500;

const READ_ONLY_KEYS: Readonly<Record<ReadOnlyReason, TextKey>> = {
  session: 'statusbar.read_only_session',
  check: 'statusbar.read_only_check',
  timeLimit: 'statusbar.read_only_time_limit',
  tooDeep: 'statusbar.read_only_too_deep',
  tooLarge: 'statusbar.read_only_too_large',
  worker: 'statusbar.read_only_worker',
  frontMatter: 'statusbar.read_only_front_matter',
  exportChange: 'statusbar.read_only_export_change',
  missing: 'statusbar.read_only_missing',
  readFailed: 'statusbar.read_only_read_failed',
};

export const LANGUAGE_KEYS: Readonly<Record<SpellingLanguage, TextKey>> = {
  'en-US': 'spelling_language.en_us',
  'en-GB': 'spelling_language.en_gb',
};

/** The text of a save state, or null if the status bar shows no save state. */
export function saveStateKey(save: SaveState): TextKey | null {
  switch (save.kind) {
    case 'clean':
      return 'statusbar.saved';
    case 'dirty':
      return 'statusbar.not_saved';
    case 'saving':
      return 'statusbar.saving';
    case 'conflict':
      return 'statusbar.conflict';
    case 'cannotSave':
      return 'statusbar.cannot_save';
    default:
      return null;
  }
}

/**
 * The save text that the status bar shows. "Saving" shows only after 500 ms. Before that time, the text
 * stays "Not saved".
 */
function useSaveText(save: SaveState | null): TextKey | null {
  const key = save === null ? null : saveStateKey(save);
  const [late, setLate] = useState(false);
  const saving = key === 'statusbar.saving';
  useEffect(() => {
    if (!saving) return;
    const timer = setTimeout(() => setLate(true), SAVING_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [saving]);
  if (saving && !late) return 'statusbar.not_saved';
  return key;
}

export interface StatusBarProps {
  /** The number of problems, or null if no project is open. */
  problemCount: number | null;
  /** The newest milestone of the open project, or null. */
  lastMilestone: SnapshotInfo | null;
  /** A quiet message, for example after a change from a different program, or null. */
  notice: string | null;
  aboutOpen: boolean;
  onShowProblems: () => void;
  onShowAbout: () => void;
  /** The status of the open file, or null if no file is open. */
  editor?: EditorStatus | null;
  /** The spelling language of the project, or null if no project is open. */
  spellingLanguage?: SpellingLanguage | null;
  /** Move the focus to the message of the editor ("Cannot save" or "Conflict"). */
  onShowEditorMessage?: () => void;
  /** Run the command "Change the spelling language". */
  onChangeSpellingLanguage?: () => void;
}

export function StatusBar({
  problemCount,
  lastMilestone,
  notice,
  aboutOpen,
  onShowProblems,
  onShowAbout,
  editor = null,
  spellingLanguage = null,
  onShowEditorMessage,
  onChangeSpellingLanguage,
}: StatusBarProps) {
  const save = editor?.save ?? null;
  const saveKey = useSaveText(save);
  const problemState = save?.kind === 'conflict' || save?.kind === 'cannotSave';
  return (
    <footer className="statusbar" aria-label={t('statusbar.label')} data-region="statusbar">
      <span className="status-item status-save" aria-live="polite" data-testid="save-state">
        {saveKey !== null && problemState ? (
          <button
            type="button"
            className="status-button status-button-alert"
            title={t('statusbar.show_message_title')}
            onClick={onShowEditorMessage}
          >
            {t(saveKey)}
          </button>
        ) : saveKey === null ? null : (
          t(saveKey)
        )}
      </span>
      {editor !== null && editor.words !== null && (
        <span className="status-item" data-testid="status-words">
          {t('statusbar.words', { count: formatCount(editor.words) })}
        </span>
      )}
      {spellingLanguage !== null && (
        <button
          type="button"
          className="status-button"
          data-testid="spelling-language"
          title={t('statusbar.spelling_language_title')}
          onClick={onChangeSpellingLanguage}
        >
          {t(LANGUAGE_KEYS[spellingLanguage])}
        </button>
      )}
      {editor !== null && !editor.canonical && save !== null && save.kind !== 'readOnly' && (
        <span className="status-item" data-testid="form-note">
          {t('statusbar.form_note')}
        </span>
      )}
      {editor?.link != null && (
        <span className="status-item status-link" data-testid="status-link">
          {t('statusbar.link', { url: linkAddress(editor.link) ?? editor.link })}
        </span>
      )}
      {save?.kind === 'readOnly' && (
        <span className="status-item status-read-only" data-testid="status-read-only">
          {t('statusbar.read_only', { reason: t(READ_ONLY_KEYS[save.reason]) })}
        </span>
      )}
      {lastMilestone !== null && (
        <span className="status-item" data-testid="last-milestone">
          {t('statusbar.last_milestone', {
            name: lastMilestone.name ?? '',
            time: formatDate(lastMilestone.createdAt),
          })}
        </span>
      )}
      {problemCount !== null && (
        <button
          type="button"
          className="status-button"
          data-testid="problem-count"
          title={t('statusbar.problems_title')}
          onClick={onShowProblems}
        >
          {t('statusbar.problems', { count: problemCount })}
        </button>
      )}
      <span className="status-spacer" />
      <span className="status-notice" role="status" data-testid="status-notice">
        {notice}
      </span>
      <button
        type="button"
        className="status-button"
        aria-pressed={aboutOpen}
        onClick={onShowAbout}
      >
        {t('statusbar.about')}
      </button>
    </footer>
  );
}
