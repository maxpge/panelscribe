// The Results in story order, as cards with the title, the key message, the status and the figures.

import { resultPath } from '@panelscribe/core';
import { t } from '../text';
import type { StoryEntry } from '../project/load-project';
import { StatusBadge } from './StatusDot';

export interface StoryListProps {
  story: StoryEntry[];
  /** The heading level of the card titles. */
  headingLevel: 2 | 3;
  onOpenResult: (id: string) => void;
}

export function StoryList({ story, headingLevel, onOpenResult }: StoryListProps) {
  if (story.length === 0) return <p className="empty">{t('project.story_empty')}</p>;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <ol className="story" data-testid="story">
      {story.map((entry, position) => {
        const data = entry.result?.frontMatter;
        return (
          <li key={entry.id} className="story-card">
            <p className="eyebrow">{t('project.result_number', { number: position + 1 })}</p>
            <Heading className="story-title">
              <button type="button" className="link-button" onClick={() => onOpenResult(entry.id)}>
                {data?.title ?? entry.id}
              </button>
            </Heading>
            {data === undefined ? (
              <p className="story-problem">
                {t('project.result_unreadable', { id: entry.id, file: resultPath(entry.id) })}
              </p>
            ) : (
              <>
                <p className="story-message">{data.key_message}</p>
                <p className="story-meta">
                  <StatusBadge status={data.status} />
                  <span>
                    {data.figures.length === 0
                      ? t('project.result_no_figures')
                      : t('project.result_figures', { figures: data.figures.join(', ') })}
                  </span>
                </p>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
