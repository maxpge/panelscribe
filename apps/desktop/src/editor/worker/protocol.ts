// The messages between the editor and the Markdown workers (docs/M3-DESIGN.md Section 7.9).
//
// The messages are structured-clone data. The client ignores a message with an unknown type (rule S10).

import type {
  CitationOccurrence,
  ExportChangePlace,
  LabelOccurrence,
  ManuscriptWordCount,
  MarkdownTreeProblem,
} from '@panelscribe/core';

/** The kind of the file: a section has no front matter, a Result has front matter. */
export type FileKind = 'section' | 'result';

export type WorkerRequest =
  | { id: number; type: 'open'; path: string; text: string; kind: FileKind }
  | { id: number; type: 'serialize'; path: string; doc: unknown; frontMatter: string | null }
  | {
      id: number;
      type: 'serializeUnchecked';
      path: string;
      doc: unknown;
      frontMatter: string | null;
    }
  | { id: number; type: 'labels'; path: string; text: string }
  | { id: number; type: 'pasteMarkdown'; text: string }
  | { id: number; type: 'compare'; mine: string; theirs: string };

export type WorkerRequestType = WorkerRequest['type'];

/** The facts of a file that the outline, the context panel and the label index use. */
export interface FileFacts {
  labels: LabelOccurrence[];
  citations: CitationOccurrence[];
  words: ManuscriptWordCount;
}

/** The reasons of an open that gives a read-only file with the plain text. */
export type OpenReadOnlyReason = 'check' | 'tooDeep' | 'frontMatter';

export interface CompareBlock {
  kind: 'same' | 'mine' | 'theirs';
  text: string;
}

export type WorkerResult =
  | {
      type: 'open';
      doc: unknown;
      frontMatter: string | null;
      savedText: string;
      canonical: boolean;
      exportChanges: ExportChangePlace[];
      facts: FileFacts;
    }
  | {
      type: 'openReadOnly';
      reason: OpenReadOnlyReason;
      problems: MarkdownTreeProblem[];
      depth: number | null;
      /** True if the editor form of the file does not give the same text again (OP7b). */
      mappingChange: boolean;
      message: string | null;
    }
  | { type: 'serialize'; text: string; checked: true; facts: FileFacts }
  | {
      /** The map or the check of the save found a problem (SV10). */
      type: 'serializeFailed';
      problems: MarkdownTreeProblem[];
      /** The path of content indexes of the node, if the error gives it. */
      path: number[] | null;
      message: string;
    }
  | { type: 'serializeUnchecked'; text: string; checked: false; problems: MarkdownTreeProblem[] }
  | { type: 'labels'; labels: LabelOccurrence[]; words: ManuscriptWordCount }
  | { type: 'pasteMarkdown'; slice: unknown; depth: number }
  | { type: 'compare'; blocks: CompareBlock[] };

export type WorkerResponse =
  | { id: number; ok: true; result: WorkerResult; ms: number }
  | { id: number; ok: false; error: { kind: 'exception'; message: string } };

/** The result type of each request type. */
export interface WorkerResultByRequest {
  open: Extract<WorkerResult, { type: 'open' | 'openReadOnly' }>;
  serialize: Extract<WorkerResult, { type: 'serialize' | 'serializeFailed' }>;
  serializeUnchecked: Extract<WorkerResult, { type: 'serializeUnchecked' }>;
  labels: Extract<WorkerResult, { type: 'labels' }>;
  pasteMarkdown: Extract<WorkerResult, { type: 'pasteMarkdown' }>;
  compare: Extract<WorkerResult, { type: 'compare' }>;
}

/** The request types and the result types that each request type can give (rule S10). */
export const RESULT_TYPES: Readonly<Record<WorkerRequestType, readonly WorkerResult['type'][]>> = {
  open: ['open', 'openReadOnly'],
  serialize: ['serialize', 'serializeFailed'],
  serializeUnchecked: ['serializeUnchecked'],
  labels: ['labels'],
  pasteMarkdown: ['pasteMarkdown'],
  compare: ['compare'],
};

/** The limits of Section 7.9. */
export const WORKER_LIMITS = {
  /** The time for each request, in milliseconds. */
  timeMs: 2000,
  /** The size of a text file, in bytes of UTF-8. */
  textBytes: 5 * 1024 * 1024,
  /** The depth of a document: block containers and inline containers. */
  depth: 100,
  /** The size of a text for "Paste as Markdown", in characters. */
  pasteChars: 1_000_000,
} as const;
