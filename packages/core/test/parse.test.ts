import { describe, expect, it } from 'vitest';
import {
  parseFigureYaml,
  parseProfileYaml,
  parseProjectYaml,
  parseReferencesLock,
  parseResultMarkdown,
  parseTableYaml,
  splitFrontMatter,
  typeNames,
} from '../src/index.js';

const codes = (result: { issues: { code: string }[] }): string[] =>
  result.issues.map((item) => item.code);

const PROJECT = `format_version: 1
project_id: 3f8e2c1a-9b4d-4e6f-8a2b-7c5d1e0f9a3b
title: A title
authors: []
profile: nature
sections: [abstract, results]
story: [x-up]
`;

describe('parseProjectYaml', () => {
  it('parses a valid project file', () => {
    const result = parseProjectYaml(PROJECT);
    expect(result.ok).toBe(true);
    expect(result.data?.story).toEqual(['x-up']);
    expect(result.issues).toEqual([]);
  });

  it('reports a YAML syntax error with the line number', () => {
    const result = parseProjectYaml('format_version: 1\nstory: [a, b\n');
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe('yaml.syntax');
    expect(result.issues[0]?.params.line).toBeGreaterThanOrEqual(2);
  });

  it('reports a duplicate key', () => {
    const result = parseProjectYaml(`${PROJECT}title: Second\n`);
    expect(codes(result)).toEqual(['yaml.duplicate_key']);
    expect(result.issues[0]?.params.line).toBe(8);
  });

  it('reports a file with no fields', () => {
    expect(codes(parseProjectYaml(''))).toEqual(['schema.not_mapping']);
    expect(codes(parseProjectYaml('- a\n- b\n'))).toEqual(['schema.not_mapping']);
  });

  it('reports missing fields, a wrong type and a newer format version', () => {
    expect(codes(parseProjectYaml('format_version: 1\n'))).toContain('schema.required');
    const typed = parseProjectYaml(PROJECT.replace('story: [x-up]', 'story: x-up'));
    expect(typed.issues).toMatchObject([
      { code: 'schema.type', params: { field: 'story', expected: 'list' } },
    ]);
    const newer = parseProjectYaml(PROJECT.replace('format_version: 1', 'format_version: 2'));
    expect(newer.issues).toMatchObject([
      { code: 'schema.format_version', params: { value: '2', supported: '1' } },
    ]);
  });

  it('reports an unknown field as a warning only', () => {
    const result = parseProjectYaml(`${PROJECT}colour: blue\n`);
    expect(result.ok).toBe(true);
    expect(result.issues).toMatchObject([
      { code: 'schema.unknown_field', severity: 'warning', params: { field: 'colour' } },
    ]);
  });

  it('reports an incorrect project_id and duplicate list entries', () => {
    const id = parseProjectYaml(PROJECT.replace('3f8e2c1a', '3F8E2C1A'));
    expect(id.issues).toMatchObject([
      {
        code: 'schema.pattern',
        messageKey: 'validate.project_id_pattern',
        params: { field: 'project_id' },
      },
    ]);
    const story = parseProjectYaml(PROJECT.replace('story: [x-up]', 'story: [x-up, x-up]'));
    expect(story.issues).toMatchObject([{ code: 'story.duplicate', params: { id: 'x-up' } }]);
    const sections = parseProjectYaml(
      PROJECT.replace('[abstract, results]', '[abstract, abstract]'),
    );
    expect(sections.issues).toMatchObject([
      { code: 'sections.duplicate', params: { id: 'abstract' } },
    ]);
  });

  it('reports invalid IDs with the reason and the field', () => {
    const result = parseProjectYaml(PROJECT.replace('story: [x-up]', 'story: [x-up, Model.2]'));
    expect(result.issues).toMatchObject([
      {
        code: 'id.invalid',
        messageKey: 'id.problem.contains_dot',
        params: { id: 'Model.2', field: 'story[2]', reason: 'contains_dot' },
      },
    ]);
  });

  it('checks author fields', () => {
    const result = parseProjectYaml(
      PROJECT.replace(
        'authors: []',
        'authors:\n  - name: A\n    orcid: 1234\n    email: not-an-address\n',
      ),
    );
    expect(result.issues.map((item) => item.messageKey)).toEqual([
      'validate.field_type',
      'validate.email_format',
    ]);
    // The message uses the type names of docs/FORMAT.md, not the JSON Schema names.
    expect(result.issues[0]?.params.expected).toBe('text');
  });
});

describe('parseFigureYaml', () => {
  const FIGURE = `id: growth
kind: main
parent: null
file: growth.pdf
status: draft
panels:
  - { id: volume, box: [0.02, 0.03, 0.31, 0.46] }
  - { id: weight }
`;

  it('parses a valid figure file', () => {
    const result = parseFigureYaml(FIGURE);
    expect(result.ok).toBe(true);
    expect(result.data?.panels.map((panel) => panel.id)).toEqual(['volume', 'weight']);
  });

  it('reports duplicate panel IDs', () => {
    const result = parseFigureYaml(FIGURE.replace('id: weight', 'id: volume'));
    expect(result.issues).toMatchObject([{ code: 'panel.duplicate_id', params: { id: 'volume' } }]);
  });

  it('reports a panel box outside the figure and an empty box', () => {
    expect(codes(parseFigureYaml(FIGURE.replace('0.31, 0.46', '0.99, 0.46')))).toEqual([
      'panel.box_outside',
    ]);
    expect(codes(parseFigureYaml(FIGURE.replace('0.31, 0.46', '0, 0.46')))).toEqual([
      'panel.box_empty',
    ]);
    expect(codes(parseFigureYaml(FIGURE.replace('0.31, 0.46]', '0.31]')))).toEqual([
      'schema.item_count',
    ]);
    expect(codes(parseFigureYaml(FIGURE.replace('0.31, 0.46', '1.5, 0.46')))).toEqual([
      'schema.range',
    ]);
  });

  it('reports a parent on a main figure', () => {
    expect(codes(parseFigureYaml(FIGURE.replace('parent: null', 'parent: x-up')))).toEqual([
      'parent.on_main',
    ]);
  });

  it('gives a warning for an absolute path', () => {
    const result = parseFigureYaml(FIGURE.replace('file: growth.pdf', 'file: C:\\data\\fig2.pdf'));
    expect(result.ok).toBe(true);
    expect(result.issues).toMatchObject([
      { code: 'path.absolute', severity: 'warning', params: { field: 'file' } },
    ]);
  });

  it('reports the field of a panel ID problem', () => {
    const result = parseFigureYaml(FIGURE.replace('id: weight', 'id: con'));
    expect(result.issues).toMatchObject([
      { code: 'id.invalid', params: { field: 'panels[2].id', reason: 'reserved_name' } },
    ]);
  });
});

describe('parseTableYaml', () => {
  it('parses a table and refuses an unknown kind', () => {
    expect(parseTableYaml('id: cohort\nkind: main\nfile: table.csv\nstatus: draft\n').ok).toBe(
      true,
    );
    expect(codes(parseTableYaml('id: cohort\nkind: big\nstatus: draft\n'))).toEqual([
      'schema.enum',
    ]);
  });
});

describe('front matter', () => {
  it('splits front matter and body', () => {
    const split = splitFrontMatter('\uFEFF---\r\nid: a\r\n---\r\nText\r\n');
    expect(split).toEqual({ kind: 'ok', yaml: 'id: a', body: 'Text\r\n', yamlStartLine: 2 });
    expect(splitFrontMatter('Text')).toEqual({ kind: 'missing' });
    expect(splitFrontMatter('---\nid: a\n')).toEqual({ kind: 'unclosed' });
    expect(splitFrontMatter('---\nid: a\n...\nBody').kind).toBe('ok');
  });

  it('parses a result file', () => {
    const result = parseResultMarkdown(
      '---\nid: growth\ntitle: Growth\nfigures: [growth]\nstatus: idea\nkey_message: ""\nno_results_heading: true\n---\n\nText.\n',
    );
    expect(result.ok).toBe(true);
    expect(result.data?.frontMatter.no_results_heading).toBe(true);
    expect(result.data?.body).toBe('\nText.\n');
  });

  it('reports YAML errors in front matter with the line number in the file', () => {
    const result = parseResultMarkdown('---\nid: growth\nid: again\n---\n');
    expect(result.issues).toMatchObject([{ code: 'yaml.duplicate_key', params: { line: 3 } }]);
  });

  it('reports missing and unclosed front matter', () => {
    expect(codes(parseResultMarkdown('Text'))).toEqual(['front_matter.missing']);
    expect(codes(parseResultMarkdown('---\nid: a\n'))).toEqual(['front_matter.unclosed']);
  });

  it('reports a figure that is two times in the list', () => {
    const result = parseResultMarkdown(
      '---\nid: a\ntitle: A\nfigures: [b, b]\nstatus: idea\nkey_message: ""\n---\n',
    );
    expect(result.issues).toMatchObject([{ code: 'result.figure_duplicate', params: { id: 'b' } }]);
  });
});

describe('parseReferencesLock', () => {
  it('parses a lock file and warns about a reserved prefix', () => {
    const result = parseReferencesLock(
      JSON.stringify({
        format_version: 1,
        items: { 'fig:x': { uri: null, csl: { type: 'book' } } },
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.issues).toMatchObject([
      {
        code: 'lock.reserved_prefix',
        severity: 'warning',
        params: { key: 'fig:x', prefix: 'fig:' },
      },
    ]);
  });

  it('reports a JSON syntax error with the line and column', () => {
    const result = parseReferencesLock('{\n  "format_version": 1,\n}');
    expect(result.issues).toMatchObject([{ code: 'json.syntax', params: { line: 3, column: 1 } }]);
  });

  it('reports an invalid citation key and a missing CSL type', () => {
    const result = parseReferencesLock(
      JSON.stringify({ format_version: 1, items: { '-bad': { uri: 'x', csl: {} } } }),
    );
    expect(codes(result)).toEqual(['citation_key.invalid', 'schema.pattern', 'schema.required']);
  });
});

describe('parseProfileYaml', () => {
  const PROFILE = `id: cell
name: Cell
streams:
  figures:
    figure: [main]
    figure-s: [extended, supplementary]
  tables:
    table: [main]
    table-s: [extended, supplementary]
labels:
  figure: { singular: Figure, plural: Figures }
  figure-s: { singular: Figure, number_prefix: S }
  table: { singular: Table }
  table-s: { singular: Table, number_prefix: S }
  eq: { singular: equation }
  box: { singular: Box }
  note: { singular: Supplementary Note }
  vid: { singular: Supplementary Video }
counters:
  main_numbering: story
  supporting_numbering: flat
  panel_case: upper
limits:
  display_items: 7
`;

  it('parses a complete profile', () => {
    const result = parseProfileYaml(PROFILE);
    expect(result.issues).toEqual([]);
    expect(result.data?.streams?.figures?.['figure-s']).toEqual(['extended', 'supplementary']);
  });

  it('reports a kind in two streams, a kind with no stream and a missing label', () => {
    const result = parseProfileYaml(
      PROFILE.replace(
        'figure-s: [extended, supplementary]\n  tables',
        'figure-s: [main, extended]\n  tables',
      ).replace('  vid: { singular: Supplementary Video }\n', ''),
    );
    expect(result.issues).toMatchObject([
      { code: 'profile.kind_in_two_streams', params: { kind: 'main', group: 'figures' } },
      { code: 'profile.kind_without_stream', params: { kind: 'supplementary', group: 'figures' } },
      { code: 'profile.label_missing', params: { name: 'vid' } },
    ]);
  });

  it('accepts a partial profile that extends a different profile', () => {
    const result = parseProfileYaml(
      'id: my-cell\nname: My Cell\nextends: cell\nlimits:\n  references: 80\n',
    );
    expect(result.issues).toEqual([]);
  });

  it('reports a stream name in figures and in tables, and an invalid stream name', () => {
    expect(codes(parseProfileYaml(PROFILE.replace('table: [main]', 'figure: [main]')))).toContain(
      'profile.stream_name_duplicate',
    );
    expect(parseProfileYaml(PROFILE.replace('figure: [main]', 'Fig: [main]')).issues).toMatchObject(
      [{ code: 'id.invalid', params: { id: 'Fig', field: 'streams.figures.Fig' } }],
    );
  });
});

describe('typeNames', () => {
  it('gives the type names of docs/FORMAT.md', () => {
    expect(typeNames('string')).toBe('text');
    expect(typeNames('array')).toBe('list');
    expect(typeNames('boolean')).toBe('true or false');
    expect(typeNames('object')).toBe('group of fields');
    expect(typeNames(['string', 'null'])).toBe('text or null');
    expect(typeNames('integer')).toBe('integer');
  });
});
