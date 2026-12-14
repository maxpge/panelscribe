// The screen of a navigator item that has no content in M0. "Results" shows the story.

import { useId } from 'react';
import { t } from '../text';
import { sectionLabel, type SectionView } from '../views';
import type { StoryEntry } from '../project/load-project';
import { StoryList } from './StoryList';

export interface SectionScreenProps {
  id: SectionView;
  story: StoryEntry[];
  onOpenResult: (id: string) => void;
}

export function SectionScreen({ id, story, onOpenResult }: SectionScreenProps) {
  const titleId = useId();
  return (
    <section className="section-screen" aria-labelledby={titleId}>
      <h1 id={titleId}>{t(sectionLabel(id))}</h1>
      {id === 'results' ? (
        <StoryList story={story} headingLevel={2} onOpenResult={onOpenResult} />
      ) : (
        <p className="note">{t('view.not_available')}</p>
      )}
    </section>
  );
}
