// The section screen: the outline, the text and the context panel "In this section"
// (docs/M3-DESIGN.md Section 5.1).

import { useId } from 'react';
import { sectionFilePath } from '../views';
import { EditorArea, type EditorAreaProps } from './EditorArea';

export interface SectionScreenProps extends Omit<
  EditorAreaProps,
  'layout' | 'name' | 'file' | 'todo'
> {
  sessionId: string;
  /** The section ID of panelscribe.yaml, for example "methods". */
  id: string;
  /** The navigator label of the section, or the ID for an unknown ID. */
  title: string;
}

export function SectionScreen({ sessionId, id, title, ...area }: SectionScreenProps) {
  const titleId = useId();
  return (
    <section
      className="section-editor-screen"
      aria-labelledby={titleId}
      data-testid="section-screen"
    >
      <h1 id={titleId} className="section-editor-title">
        {title}
      </h1>
      <EditorArea
        {...area}
        layout="screen"
        name={title}
        file={{ sessionId, relativePath: sectionFilePath(id), kind: 'section' }}
      />
    </section>
  );
}
