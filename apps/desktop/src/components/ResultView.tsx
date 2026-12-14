// The screen of one Result. In M0, it shows the data of the Result file. The Figure Workspace comes later.

import { resultPath } from '@panelscribe/core';
import { useId } from 'react';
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
}

export function ResultView({ entry, number, canWrite, onMoveToTrash }: ResultViewProps) {
  const titleId = useId();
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
