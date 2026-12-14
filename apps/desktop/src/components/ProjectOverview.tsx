// The overview of an open project: title, authors, story and problems.

import { useId } from 'react';
import { t } from '../text';
import { storyEntries, type OpenProject } from '../project/load-project';
import { ProblemList } from './ProblemList';
import { StoryList } from './StoryList';

export interface ProjectOverviewProps {
  project: OpenProject;
  onOpenResult: (id: string) => void;
}

export function ProjectOverview({ project, onOpenResult }: ProjectOverviewProps) {
  const titleId = useId();
  const storyId = useId();
  const problemsId = useId();
  const data = project.report.index.project;
  const authors = data?.authors ?? [];
  return (
    <article className="overview" aria-labelledby={titleId}>
      <h1 id={titleId} className="project-title" data-testid="project-title">
        {data?.title ?? t('project.no_title')}
      </h1>
      <dl className="details" aria-label={t('project.details_label')}>
        <div>
          <dt>{t('project.authors')}</dt>
          <dd>
            {authors.length === 0 ? (
              t('project.no_authors')
            ) : (
              <ul className="authors" data-testid="authors">
                {authors.map((author, position) => (
                  <li key={`${author.name}:${position}`}>{author.name}</li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        {data !== null && (
          <div>
            <dt>{t('project.profile')}</dt>
            <dd>{data.profile}</dd>
          </div>
        )}
        <div>
          <dt>{t('project.folder')}</dt>
          <dd>
            <code>{project.root}</code>
          </dd>
        </div>
      </dl>
      {project.check === 'partial' && <p className="note">{t('project.check_partial')}</p>}
      <section className="overview-section" aria-labelledby={storyId}>
        <h2 id={storyId}>{t('project.story')}</h2>
        <StoryList
          story={storyEntries(project.report)}
          headingLevel={3}
          onOpenResult={onOpenResult}
        />
      </section>
      <section className="overview-section" aria-labelledby={problemsId}>
        <h2 id={problemsId}>{t('problems.title')}</h2>
        <ProblemList report={project.report} />
      </section>
    </article>
  );
}
