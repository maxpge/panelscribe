// The small editors of atoms, links and attributes (docs/M3-DESIGN.md Section 5.9).
// Each editor shows over the text. Enter applies, Esc cancels. Values go into the document only
// after the core validate functions accept them.

import { useEffect, useRef, useState } from 'react';
import type { MdAttributes, MdCitationItem } from '@panelscribe/core';
import { findReservedPrefix } from '@panelscribe/core';
import { t } from '../../text';
import { usePopupPosition, type PopupPosition } from '../popup-position';
import { coreAttrsValid } from '../schema/extensions';
import { safeLinkHref } from '../schema/attributes';
import { loadKatex, MATH_LENGTH_LIMIT, renderMath } from './math';

/** Rule S13: no spelling, correction or capital service of the system changes the text of a field. */
const NO_CORRECTION = { spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off' } as const;

export type AtomTarget =
  | { kind: 'math'; display: boolean; latex: string; label: string }
  | { kind: 'citation'; mode: 'bracketed' | 'textual'; items: MdCitationItem[] }
  | { kind: 'link'; href: string }
  | { kind: 'attributes'; node: 'heading' | 'div' | 'span'; attributes: MdAttributes | null };

export type AtomResult =
  | { kind: 'math'; latex: string; attributes: MdAttributes | null }
  | { kind: 'citation'; mode: 'bracketed' | 'textual'; items: MdCitationItem[] }
  | { kind: 'link'; href: string | null }
  | { kind: 'attributes'; attributes: MdAttributes | null };

export interface AtomEditorProps {
  target: AtomTarget;
  position: PopupPosition;
  /** True if a different span has the ID (G3). */
  idUsed(id: string): boolean;
  onApply(result: AtomResult): void;
  onCancel(): void;
}

function emptyAttributes(): MdAttributes {
  return { id: null, classes: [], keyValues: [] };
}

function MathPreview({ latex, display }: { latex: string; display: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let current = true;
    void loadKatex().then(
      (katex) => {
        if (current && ref.current !== null) renderMath(ref.current, latex, display, katex);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [latex, display]);
  return <span ref={ref} className="ps-math-preview" aria-label={t('editor.math.preview')} />;
}

export function AtomEditor(props: AtomEditorProps) {
  const { target, position, idUsed, onApply, onCancel } = props;
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  usePopupPosition(formRef, position);

  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>('input, textarea, select')?.focus();
  }, []);

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };

  let body: React.ReactNode;
  let submit: () => void;

  if (target.kind === 'math') {
    body = <MathFields target={target} />;
    submit = () => {
      const data = new FormData(formRef.current ?? undefined);
      const latex = String(data.get('latex') ?? '').trim();
      const label = String(data.get('label') ?? '').trim();
      if (latex.length > MATH_LENGTH_LIMIT) {
        setError(t('atom.math_error'));
        return;
      }
      let attributes: MdAttributes | null = null;
      if (target.display && label !== '') {
        if (!label.startsWith('eq:')) {
          setError(t('editor.math.label_invalid'));
          return;
        }
        attributes = { ...emptyAttributes(), id: label };
      }
      const name = target.display ? 'displayMath' : 'inlineMath';
      const attrs = target.display ? { latex, attributes } : { latex };
      // G6: an empty TeX text removes the node.
      if (latex !== '' && !coreAttrsValid('nodes', name, attrs)) {
        setError(t('editor.math.label_invalid'));
        return;
      }
      onApply({ kind: 'math', latex, attributes });
    };
  } else if (target.kind === 'link') {
    body = (
      <label className="ps-field">
        <span>{t('editor.link.url')}</span>
        <input
          {...NO_CORRECTION}
          name="href"
          type="url"
          defaultValue={target.href}
          autoComplete="off"
        />
      </label>
    );
    submit = () => {
      const value = String(new FormData(formRef.current ?? undefined).get('href') ?? '').trim();
      if (value === '') {
        onApply({ kind: 'link', href: null });
        return;
      }
      const href = safeLinkHref(value);
      if (href === null) setError(t('editor.link.invalid'));
      else onApply({ kind: 'link', href });
    };
  } else if (target.kind === 'citation') {
    body = <CitationFields target={target} />;
    submit = () => {
      const data = new FormData(formRef.current ?? undefined);
      const mode = data.get('mode') === 'textual' ? 'textual' : 'bracketed';
      const items: MdCitationItem[] = [];
      for (let index = 0; data.has(`key-${index}`); index += 1) {
        const key = String(data.get(`key-${index}`) ?? '').trim();
        if (key === '') continue;
        items.push({
          key,
          kind: findReservedPrefix(key) === null ? 'citation' : 'reference',
          prefix: String(data.get(`prefix-${index}`) ?? '').trim(),
          suffix: String(data.get(`suffix-${index}`) ?? ''),
          suppressAuthor: data.get(`suppress-${index}`) === 'on',
        });
      }
      if (mode === 'textual' && items[0] !== undefined) items[0] = { ...items[0], prefix: '' };
      if (items.length === 0 || !coreAttrsValid('nodes', 'citation', { mode, items })) {
        setError(t('editor.citation.invalid'));
        return;
      }
      onApply({ kind: 'citation', mode, items });
    };
  } else {
    body = <AttributeFields target={target} />;
    submit = () => {
      const data = new FormData(formRef.current ?? undefined);
      const id = String(data.get('id') ?? '').trim();
      const classes = String(data.get('classes') ?? '')
        .split(/\s+/)
        .map((name) => name.replace(/^\./, ''))
        .filter((name) => name !== '' && name !== 'unnumbered');
      if (data.get('unnumbered') === 'on') classes.push('unnumbered');
      const old = target.attributes ?? emptyAttributes();
      const attributes: MdAttributes = {
        id: id === '' ? null : id,
        classes,
        keyValues: old.keyValues,
      };
      const empty =
        attributes.id === null && classes.length === 0 && attributes.keyValues.length === 0;
      const value = empty && target.node === 'heading' ? null : attributes;
      if (target.node === 'span' && id !== '' && id !== old.id && idUsed(id)) {
        setError(t('editor.attributes.id_used'));
        return;
      }
      const type = target.node === 'span' ? 'marks' : 'nodes';
      const extra = target.node === 'heading' ? { level: 1 } : {};
      if (!coreAttrsValid(type, target.node, { ...extra, attributes: value })) {
        setError(t('editor.attributes.invalid'));
        return;
      }
      onApply({ kind: 'attributes', attributes: value });
    };
  }

  const titleKey =
    target.kind === 'math'
      ? 'editor.math.title'
      : target.kind === 'link'
        ? 'editor.link.title'
        : target.kind === 'citation'
          ? 'editor.citation.title'
          : 'editor.attributes.title';

  return (
    <form
      ref={formRef}
      className="ps-atom-editor"
      role="dialog"
      aria-label={t(titleKey)}
      onKeyDown={keys}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {body}
      {error === null ? null : (
        <p className="ps-field-error" role="alert">
          {error}
        </p>
      )}
      <div className="ps-atom-editor-buttons">
        <button type="submit">{t('editor.link.apply')}</button>
        <button type="button" onClick={onCancel}>
          {t('editor.link.cancel')}
        </button>
      </div>
    </form>
  );
}

function MathFields({ target }: { target: Extract<AtomTarget, { kind: 'math' }> }) {
  const [latex, setLatex] = useState(target.latex);
  return (
    <>
      <label className="ps-field">
        <span>{t('editor.math.title')}</span>
        {target.display ? (
          <textarea
            {...NO_CORRECTION}
            name="latex"
            value={latex}
            rows={3}
            maxLength={MATH_LENGTH_LIMIT}
            onChange={(event) => setLatex(event.target.value)}
          />
        ) : (
          <input
            {...NO_CORRECTION}
            name="latex"
            value={latex}
            maxLength={MATH_LENGTH_LIMIT}
            autoComplete="off"
            onChange={(event) => setLatex(event.target.value)}
          />
        )}
      </label>
      {target.display ? (
        <label className="ps-field">
          <span>{t('editor.math.label')}</span>
          <input {...NO_CORRECTION} name="label" defaultValue={target.label} autoComplete="off" />
        </label>
      ) : null}
      <MathPreview latex={latex} display={target.display} />
    </>
  );
}

function CitationFields({ target }: { target: Extract<AtomTarget, { kind: 'citation' }> }) {
  const [count, setCount] = useState(target.items.length);
  const rows = Array.from({ length: count }, (_, index) => target.items[index]);
  return (
    <>
      <label className="ps-field">
        <span>{t('editor.citation.mode')}</span>
        <select name="mode" defaultValue={target.mode}>
          <option value="bracketed">{t('editor.citation.mode_bracketed')}</option>
          <option value="textual">{t('editor.citation.mode_textual')}</option>
        </select>
      </label>
      {rows.map((item, index) => (
        <fieldset key={index} className="ps-citation-row">
          <label className="ps-field">
            <span>{t('editor.citation.prefix')}</span>
            <input
              {...NO_CORRECTION}
              name={`prefix-${index}`}
              defaultValue={item?.prefix ?? ''}
              autoComplete="off"
            />
          </label>
          <label className="ps-field">
            <span>{t('editor.citation.key')}</span>
            <input
              {...NO_CORRECTION}
              name={`key-${index}`}
              defaultValue={item?.key ?? ''}
              autoComplete="off"
            />
          </label>
          <label className="ps-field">
            <span>{t('editor.citation.suffix')}</span>
            <input
              {...NO_CORRECTION}
              name={`suffix-${index}`}
              defaultValue={item?.suffix ?? ''}
              autoComplete="off"
            />
          </label>
          <label className="ps-check">
            <input
              name={`suppress-${index}`}
              type="checkbox"
              defaultChecked={item?.suppressAuthor ?? false}
            />
            <span>{t('editor.citation.suppress_author')}</span>
          </label>
        </fieldset>
      ))}
      <button type="button" onClick={() => setCount((value) => value + 1)}>
        {t('editor.citation.add_item')}
      </button>
    </>
  );
}

function AttributeFields({ target }: { target: Extract<AtomTarget, { kind: 'attributes' }> }) {
  const attributes = target.attributes ?? emptyAttributes();
  const unnumbered = attributes.classes.includes('unnumbered');
  const classes = attributes.classes.filter(
    (name) => name !== 'unnumbered' || target.node !== 'heading',
  );
  return (
    <>
      <label className="ps-field">
        <span>{t('editor.attributes.id')}</span>
        <input {...NO_CORRECTION} name="id" defaultValue={attributes.id ?? ''} autoComplete="off" />
      </label>
      <label className="ps-field">
        <span>{t('editor.attributes.classes')}</span>
        <input
          {...NO_CORRECTION}
          name="classes"
          defaultValue={classes.join(' ')}
          autoComplete="off"
        />
      </label>
      {target.node === 'heading' ? (
        <label className="ps-check">
          <input name="unnumbered" type="checkbox" defaultChecked={unnumbered} />
          <span>{t('editor.attributes.unnumbered')}</span>
        </label>
      ) : null}
    </>
  );
}
