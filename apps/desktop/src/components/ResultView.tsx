// The screen of one Result: the data of the front matter, then the pane "Text" with the editor of the body
// (docs/M3-DESIGN.md Section 5.2). The figure and the legend come later.

import { resultPath } from '@panelscribe/core';
import { useId, type ReactNode } from 'react';
import { t } from '../text';
import type { StoryEntry } from '../project/load-project';
import { StatusBadge } from './StatusDot';

export interface ResultViewProps {
  entry: StoryEntry;
  /** The position in the story, from 1. */
  number: number;
  /** False in a read-only session. */
  canWrite: boolean;
  /** Ask for a confirmation, then move the Result file to the trash of the project. */
  onMoveToTrash: (path: string) => void;
  /** The editor of the body (layout 'pane'), or null if the Result file cannot be read. */
  textPane?: ReactNode;
}

export function ResultView({ entry, number, canWrite, onMoveToTrash, textPane }: ResultViewProps) {
  const titleId = useId();
  const textId = useId();
  const data = entry.result?.frontMatter;
  const file = resultPath(entry.id);

  return (
    <article className="result-view" aria-labelledby={titleId}>
      <p className="eyebrow">{t('project.result_number', { number })}</p>
      <h1 id={titleId}>{data?.title ?? entry.id}</h1>
      {data === undefined ? (
        <p className="story-problem">{t('project.result_unreadable', { id: entry.id, file })}</p>
      ) : (
        <dl className="details">
          <div>
            <dt>{t('project.key_message')}</dt>
            <dd>{data.key_message}</dd>
          </div>
          <div>
            <dt>{t('project.status')}</dt>
            <dd>
              <StatusBadge status={data.status} />
            </dd>
          </div>
          <div>
            <dt>{t('project.figures')}</dt>
            <dd>
              {data.figures.length === 0 ? t('project.result_no_figures') : data.figures.join(', ')}
            </dd>
          </div>
        </dl>
      )}
      {textPane !== undefined && textPane !== null && (
        <section className="result-text" aria-labelledby={textId} data-testid="result-text">
          <h2 id={textId}>{t('result.text')}</h2>
          {textPane}
        </section>
      )}
      <p className="note">{t('result.workspace_not_available')}</p>
      {data !== undefined && (
        <div className="actions">
          <button
            type="button"
            className="button"
            disabled={!canWrite}
            onClick={() => onMoveToTrash(file)}
          >
            {t('result.move_to_trash')}
          </button>
        </div>
      )}
    </article>
  );
}
