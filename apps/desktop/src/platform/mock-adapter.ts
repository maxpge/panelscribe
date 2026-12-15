// The mock adapter for the browser build and for tests.
// It keeps an in-memory copy of fixtures/projects/minimal and all M1 state: one session, snapshots, the trash,
// the recovery state and the events. It obeys the path rules and the error codes of the Rust backend
// (docs/IPC.md). It does not write to the disk. A reload of the page starts again from the first state.

import {
  FORMAT_VERSION,
  PROJECT_FILE,
  checkWindowsPath,
  displayCharacter,
  explainInvalidId,
  isAbsolutePath,
  parseFigureYaml,
  parseTableYaml,
  type AdapterError,
  type AppInfo,
  type BulkChange,
  type BulkChangeKind,
  type CloudFolderInfo,
  type CloudProvider,
  type ConflictCopy,
  type ConflictPattern,
  type FileChange,
  type HistoryInfo,
  type HistoryLocation,
  type HistorySize,
  type InterruptedChange,
  type KeepRecoveredResult,
  type LinkField,
  type LinkedFileNotStored,
  type MigrationStep,
  type ProjectEvent,
  type ReadOnlyReason,
  type RecentProject,
  type RecoveredEdit,
  type RecoveryState,
  type RestoreResult,
  type RestoredLinkedFile,
  type SessionInfo,
  type SidecarStatus,
  type SnapshotInfo,
  type SnapshotKind,
  type SnapshotResult,
  type TextFile,
  type TrashEntry,
  type TrashRestoreResult,
  type Unsubscribe,
  type WriteCondition,
  type WriteResult,
} from '@panelscribe/core';
import {
  ancestorFolders,
  baseName,
  joinAbsolute,
  normalizeProjectPath,
  parentPath,
  reservedPathError,
} from './mock-paths';
import type { MockFile } from './mock-project';
import { scenarioFiles } from './mock-scenarios';
import { createMockSpelling } from './mock-spelling';
import { sha256Text, utf8Length } from './sha256';
import {
  emptyEditorState,
  type AppEvent,
  type DesktopAdapter,
  type EditorStateFile,
  type TextSnapshotKind,
} from './types';

export { normalizeProjectPath } from './mock-paths';

/** The project root that the mock folder dialog gives. */
export const MOCK_PROJECT_ROOT = '/mock/x-growth-paper';
/** A recent project of the mock adapter that does not exist. */
export const MOCK_MISSING_ROOT = '/mock/old-paper';
/** The other folder with the same project ID in the scenario "shared-id". */
export const MOCK_COPY_ROOT = '/mock/x-growth-paper-copy';
/** The linked script of figures/growth/figure.yaml ("../../../analysis/fig2.R"). It is outside the project. */
export const MOCK_LINKED_SCRIPT = '/mock/analysis/fig2.R';
/** The application data folder of the mock adapter. */
const MOCK_APP_DATA = '/mock/app-data';

/** The start states of the mock adapter. Select one with ?mockScenario=<name> in the URL. */
export const MOCK_SCENARIOS = [
  'recovery',
  'interrupted',
  'cloud',
  'too-new',
  'needs-migration',
  'conflict-copy',
  'shared-id',
  'read-only-locked',
  // M3 (docs/M3-DESIGN.md Section 16.3, mock-scenarios.ts).
  'rich',
  'large',
  'limits',
  'hostile',
  'manylabels',
  'spellcheck',
] as const;
export type MockScenario = (typeof MOCK_SCENARIOS)[number];

/** Give the scenario of a URL query, for example "?mockScenario=recovery". Return null for no scenario or an unknown name. */
export function scenarioFromSearch(search: string): MockScenario | null {
  const name = new URLSearchParams(search).get('mockScenario');
  return (MOCK_SCENARIOS as readonly string[]).includes(name ?? '') ? (name as MockScenario) : null;
}

export interface MockAdapterOptions {
  /** The project files. The default is the copy of fixtures/projects/minimal. */
  files?: ReadonlyMap<string, MockFile>;
  /** Files outside the project, with absolute paths. The default contains MOCK_LINKED_SCRIPT. */
  outsideFiles?: ReadonlyMap<string, MockFile>;
  /** The result of selectProjectFolder(). The default is MOCK_PROJECT_ROOT. */
  selectResult?: string | null;
  /** The start state. The default is the normal state. */
  scenario?: MockScenario | null;
  /** True to start with an example history: one milestone and one automatic snapshot. The default is true. */
  exampleHistory?: boolean;
  /** True to start with two recent projects (the example project and a missing folder). The default is true. */
  exampleRecent?: boolean;
  /** The clock in milliseconds. The default is Date.now. */
  now?: () => number;
  /** A random number from 0 to 1. The default is Math.random. */
  random?: () => number;
  /** The time from a simulated change to its event, in milliseconds. The default is 50. */
  eventDelayMs?: number;
  /**
   * The storage for editor-state.json. A reload of the page keeps the state (docs/M3-DESIGN.md Section 11).
   * The default is window.sessionStorage if it exists. Null keeps the state in memory only.
   */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** The time after a close request with no answer before the window closes. The default is 10,000 ms. */
  closeTimeoutMs?: number;
}

/** The mock spell check knows the words of the project files of this length or less. */
const SPELLING_SOURCE_LIMIT = 1024 * 1024;

/** The maximum size of editor-state.json in bytes (FORMAT.md, Section 13.6). */
export const MAX_EDITOR_STATE_BYTES = 256 * 1024;
/** The maximum number of files in editor-state.json. The oldest entries go first. */
export const MAX_EDITOR_STATE_FILES = 500;
/** The maximum length of a URL for openExternalLink() (docs/M3-DESIGN.md rule S3). */
export const MAX_LINK_LENGTH = 2048;

const BLOCK_HASH_PATTERN = /^[0-9a-f]{8}$/;

/**
 * Check the content of editor-state.json as the backend does. Return the state with at most 500 files
 * (the entries with the oldest time go first), or null if the state is not valid.
 */
export function normalizeEditorState(value: unknown): EditorStateFile | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.formatVersion !== 1) return null;
  const language = record.spellingLanguage;
  if (language !== null && language !== 'en-US' && language !== 'en-GB') return null;
  const files = record.files;
  if (files === null || typeof files !== 'object' || Array.isArray(files)) return null;
  const entries: [string, EditorStateFile['files'][string]][] = [];
  for (const [path, place] of Object.entries(files as Record<string, unknown>)) {
    if (normalizeProjectPath(path) !== path || path === '') return null;
    if (place === null || typeof place !== 'object') return null;
    const item = place as Record<string, unknown>;
    const { block, offset, blockHash, at } = item;
    if (!Number.isSafeInteger(block) || (block as number) < 0) return null;
    if (!Number.isSafeInteger(offset) || (offset as number) < 0) return null;
    if (typeof blockHash !== 'string' || !BLOCK_HASH_PATTERN.test(blockHash)) return null;
    if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null;
    entries.push([path, { block: block as number, offset: offset as number, blockHash, at }]);
  }
  entries.sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return {
    formatVersion: 1,
    spellingLanguage: language,
    files: Object.fromEntries(entries.slice(0, MAX_EDITOR_STATE_FILES)),
  };
}

/**
 * Check a URL for openExternalLink() as the backend does (docs/M3-DESIGN.md rule S3). Return the parsed
 * URL text, or throw the error "link.invalid".
 */
export function checkExternalUrl(url: string): string {
  const invalid = (): AdapterError =>
    adapterError('link.invalid', 'error.link_invalid', { url: [...url].slice(0, 200).join('') });
  if (url.length > MAX_LINK_LENGTH) throw invalid();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw invalid();
  }
  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) throw invalid();
  if (parsed.username !== '' || parsed.password !== '') throw invalid();
  if (parsed.protocol !== 'mailto:' && parsed.hostname === '') throw invalid();
  return parsed.href;
}

const TEXT_SNAPSHOT_KINDS: readonly TextSnapshotKind[] = ['before-save', 'before-load'];
/** The files that takeSnapshotWithText() accepts: a Markdown file in sections/ or results/. */
const SNAPSHOT_TEXT_PATH = /^(?:sections|results)\/[^/]+\.md$/;

/** Functions that simulate a different program. The browser build makes them available as window.__panelscribeMock. */
export interface MockControls {
  readonly scenario: MockScenario | null;
  /** A different program writes a project file. The event comes after the event delay. */
  externalWrite(path: string, text: string): void;
  /** A different program removes a project file or folder. */
  externalDelete(path: string): void;
  /** A sync program makes a conflict copy of a file. */
  addConflictCopy(
    path: string,
    originalPath: string,
    provider: CloudProvider,
    pattern?: ConflictPattern,
  ): void;
  /** A different program writes a file outside the project, for example a linked figure. No event comes. */
  writeLinkedFile(absolutePath: string, text: string): void;
  /** Read a file outside the project. Return null if it does not exist or is not text. */
  readLinkedFile(absolutePath: string): string | null;
  /** Read a project file. Return null if it does not exist or is not text. */
  readFile(path: string): string | null;
  /**
   * Read an old linked file that a restore wrote. Give its restoredPath, or its absolutePath for a
   * project in a sync folder. Return null if it does not exist or is not text.
   */
  readRestoredFile(path: string): string | null;
  /** Read a file of a snapshot. Return null if the snapshot or the file does not exist, or if it is not text. */
  readSnapshotFile(snapshotId: string, path: string): string | null;
  /**
   * The next calls of a method fail with the error, or with "io.failed" if no error is given.
   * Use it to test the "Cannot save" paths (docs/M3-DESIGN.md Section 7.2 and 7.6).
   */
  failNext(method: MockFailingMethod, count?: number, error?: AdapterError): void;
  /**
   * The user closes the window (docs/M3-DESIGN.md Section 7.7). With a subscriber of the app events, the
   * window stays open until confirmClose() or 10 s. With no subscriber, the window closes at once.
   */
  requestClose(): void;
  /** The state of the window: the close requests, the answers of confirmClose() and the closed flag. */
  windowState(): MockWindowState;
  /** The URLs that openExternalLink() opened, in order. */
  openedLinks(): string[];
  /**
   * The calls of recordEdit(), takeSnapshotWithText() and writeProjectFile(), in order. A test uses
   * them to make sure that an open with no edit writes nothing (docs/M3-DESIGN.md Section 7.1).
   */
  writeCalls(): MockWriteCall[];
}

/** One call of a method that writes (MockControls.writeCalls). */
export interface MockWriteCall {
  method: 'recordEdit' | 'takeSnapshotWithText' | 'writeProjectFile';
  path: string;
  /** The length of the text of the call. */
  length: number;
}

/** The adapter methods that MockControls.failNext() can make fail. */
export type MockFailingMethod =
  | 'takeSnapshotWithText'
  | 'writeProjectFile'
  | 'recordEdit'
  | 'readProjectText'
  | 'checkSpelling'
  | 'writeEditorState';

/** The state of the window of the mock adapter. */
export interface MockWindowState {
  closeRequests: number;
  /** The arguments of each confirmClose() call. */
  answers: boolean[];
  /** True after a close. The mock page stays usable; this flag only records the close. */
  closed: boolean;
}

/** The mock adapter. */
export interface MockAdapter extends DesktopAdapter {
  readonly kind: 'mock';
  readonly controls: MockControls;
}

declare global {
  interface Window {
    /** The controls of the mock adapter. Only the browser build has them. */
    __panelscribeMock?: MockControls;
  }
}

/** Make the controls available as window.__panelscribeMock. Only the browser build calls this function. */
export function installMockControls(adapter: MockAdapter, scope: Window = window): void {
  scope.__panelscribeMock = adapter.controls;
}

/** The status of the pinned sidecars. The browser build has no sidecars. */
export function mockSidecars(): SidecarStatus[] {
  return [
    { name: 'pandoc', pinnedVersion: __PINNED_VERSIONS__.pandoc, foundVersion: null },
    { name: 'typst', pinnedVersion: __PINNED_VERSIONS__.typst, foundVersion: null },
  ];
}

// ---------------------------------------------------------------------------
// Errors, IDs and hashes.
// ---------------------------------------------------------------------------

function adapterError(
  code: string,
  messageKey: string,
  params?: Record<string, string | number>,
): AdapterError {
  return params === undefined ? { code, messageKey } : { code, messageKey, params };
}

const pathError = (code: string, messageKey: string, path: string): AdapterError =>
  adapterError(code, messageKey, { path });

/** The ID pattern of snapshots, trash entries and restores (docs/FORMAT.md, Section 12). */
export const TIME_ID_PATTERN = /^[0-9]{8}-[0-9]{6}-[0-9]{3}-[0-9a-f]{8}$/;
const EDIT_ID_PATTERN = /^[0-9a-f]{16}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_TEXT_BYTES = 64 * 1024 * 1024;
const MAX_MILESTONE_NAME = 100;

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/** Give the hash of a mock file. A binary file has only a URL, so the hash is the hash of the URL. */
const hashCache = new WeakMap<MockFile, string>();
function fileHash(file: MockFile): string {
  let hash = hashCache.get(file);
  if (hash === undefined) {
    hash = sha256Text(file.kind === 'text' ? file.text : `binary:${file.url}`);
    hashCache.set(file, hash);
  }
  return hash;
}

/** Give the size of a mock file in bytes. The mock adapter does not know the size of a binary file. */
function fileSize(file: MockFile): number {
  return file.kind === 'text' ? utf8Length(file.text) : 0;
}

// ---------------------------------------------------------------------------
// The head of panelscribe.yaml and the read-only rules.
// ---------------------------------------------------------------------------

interface ProjectHead {
  formatVersion: number | null;
  projectId: string | null;
  title: string | null;
}

/** Read the head of panelscribe.yaml with simple line rules. The backend reads the YAML; the mock does not need more. */
function readHead(text: string): ProjectHead {
  const version = /^format_version:[ \t]*(-?\d+)[ \t]*(?:#.*)?$/m.exec(text)?.[1];
  const id = /^project_id:[ \t]*(["']?)([0-9a-f-]+)\1[ \t]*(?:#.*)?$/m.exec(text)?.[2];
  const title = /^title:[ \t]*(.+?)[ \t]*$/m.exec(text)?.[1];
  return {
    formatVersion: version === undefined ? null : Number(version),
    projectId: id !== undefined && UUID_PATTERN.test(id) ? id : null,
    title: title ?? null,
  };
}

/** Replace the UUID on the line "project_id: <uuid>". All other characters stay the same. */
function replaceProjectId(text: string, newId: string): string | null {
  const pattern = /^(project_id:[ \t]*["']?)[0-9a-f-]{36}(["']?[ \t]*(?:#.*)?)$/m;
  if (!pattern.test(text)) return null;
  return text.replace(pattern, `$1${newId}$2`);
}

/** The error of a write command in a read-only session (docs/IPC.md, Section 9.2). */
function readOnlyError(info: SessionInfo): AdapterError {
  const versions = {
    found: info.formatVersion ?? 0,
    supported: info.supportedFormatVersion,
  };
  const keys: Record<ReadOnlyReason, string> = {
    format_too_new: 'error.project_read_only_format_too_new',
    format_needs_migration: 'error.project_read_only_needs_migration',
    project_file_invalid: 'error.project_read_only_file_invalid',
    locked_by_other_process: 'error.project_read_only_locked',
  };
  const reason = info.readOnlyReason ?? 'project_file_invalid';
  const withVersions = reason === 'format_too_new' || reason === 'format_needs_migration';
  return adapterError('project.read_only', keys[reason], withVersions ? versions : undefined);
}

// ---------------------------------------------------------------------------
// Linked files (docs/M1-DESIGN.md, Section 5.4).
// ---------------------------------------------------------------------------

const FIGURE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'pdf',
  'tif',
  'tiff',
  'eps',
  'ai',
  'webp',
  'bmp',
];
const TABLE_EXTENSIONS = ['csv', 'tsv', 'md', 'txt', 'xlsx', 'xls', 'ods'];
const SCRIPT_EXTENSIONS = ['r', 'rmd', 'qmd', 'py', 'ipynb', 'jl', 'm', 'do', 'sas', 'sps', 'sh'];
const SECRET_PATTERNS = [
  'id_rsa*',
  'id_dsa*',
  'id_ecdsa*',
  'id_ed25519*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  '*.kdbx',
  '*.gpg',
  '*.asc',
  'credentials*',
  '*.netrc',
  '*.pgpass',
  '*.env',
  '*secret*',
  '*password*',
  '*token*',
].map((glob) => new RegExp(`^${glob.replace(/[.]/g, '\\.').replace(/\*/g, '.*')}$`, 'i'));

interface LinkCandidate {
  declaredIn: string;
  field: LinkField;
  link: string;
  /** The permitted extensions, or null for source_data. */
  extensions: readonly string[] | null;
}

/** A linked file that a snapshot contains. */
interface StoredLinkedFile {
  declaredIn: string;
  field: LinkField;
  link: string;
  file: MockFile;
}

function linkCandidates(files: ReadonlyMap<string, MockFile>): LinkCandidate[] {
  const candidates: LinkCandidate[] = [];
  for (const [path, file] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (file.kind !== 'text') continue;
    if (/^figures\/[^/]+\/figure\.yaml$/.test(path)) {
      const parsed = parseFigureYaml(file.text, path);
      if (!parsed.ok) continue;
      const data = parsed.data;
      if (data.file) {
        candidates.push({
          declaredIn: path,
          field: 'file',
          link: data.file,
          extensions: FIGURE_EXTENSIONS,
        });
      }
      if (data.source?.script) {
        candidates.push({
          declaredIn: path,
          field: 'source.script',
          link: data.source.script,
          extensions: SCRIPT_EXTENSIONS,
        });
      }
      for (const link of data.source_data ?? []) {
        candidates.push({ declaredIn: path, field: 'source_data', link, extensions: null });
      }
    } else if (/^tables\/[^/]+\/table\.yaml$/.test(path)) {
      const parsed = parseTableYaml(file.text, path);
      if (parsed.ok && parsed.data.file) {
        candidates.push({
          declaredIn: path,
          field: 'file',
          link: parsed.data.file,
          extensions: TABLE_EXTENSIONS,
        });
      }
    }
  }
  return candidates;
}

function linkPermitted(candidate: LinkCandidate, absolute: string): boolean {
  const parts = absolute.split('/').filter(Boolean);
  if (parts.some((part) => part.startsWith('.'))) return false;
  const name = parts[parts.length - 1] ?? '';
  if (candidate.extensions === null) return !SECRET_PATTERNS.some((pattern) => pattern.test(name));
  const dot = name.lastIndexOf('.');
  const extension = dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  return candidate.extensions.includes(extension);
}

/** Make the name of a restored linked file: "<n>-<name>" with the Windows name rules on all systems. */
function restoredName(position: number, link: string): string {
  let name = baseName(link);
  if (name === '' || name === '.' || name === '..') name = 'file';
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]$/, '_');
  return `${position}-${name}`;
}

// ---------------------------------------------------------------------------
// The state of the mock project.
// ---------------------------------------------------------------------------

interface Snapshot {
  info: SnapshotInfo;
  files: ReadonlyMap<string, MockFile>;
  linked: StoredLinkedFile[];
}

interface TrashItem {
  entry: TrashEntry;
  /** The files of the item, with their original paths. */
  files: Map<string, MockFile>;
  /** The empty folders of the item, with their original paths. */
  folders: string[];
}

interface MockEdit {
  editId: string;
  path: string;
  recordedAt: string;
  baseHash: string | null;
  text: string;
}

interface Session {
  info: SessionInfo;
  listeners: Map<string, (event: ProjectEvent) => void>;
}

/** A demonstration step for the scenario "needs-migration": format version 1 to version 2. */
const DEMO_MIGRATION: MigrationStep = {
  from: 1,
  to: 2,
  async run(files) {
    const project = await files.readText(PROJECT_FILE);
    if (project === null) return [];
    return [
      {
        path: PROJECT_FILE,
        text: project.text.replace(/^format_version:[ \t]*1[ \t]*$/m, 'format_version: 2'),
        baseHash: project.contentHash,
      },
    ];
  },
};

/** Make the mock adapter. */
export function createMockAdapter(options: MockAdapterOptions = {}): MockAdapter {
  const selectResult =
    options.selectResult === undefined ? MOCK_PROJECT_ROOT : options.selectResult;
  const scenario = options.scenario ?? null;
  const random = options.random ?? Math.random;
  const clock = options.now ?? Date.now;
  const eventDelay = options.eventDelayMs ?? 50;
  const supportedFormatVersion = scenario === 'needs-migration' ? 2 : FORMAT_VERSION;

  let lastTime = 0;
  /** The time of the next operation. Each call gives a later time, so the IDs sort in time order. */
  const now = (): number => {
    lastTime = Math.max(clock(), lastTime + 1);
    return lastTime;
  };
  const iso = (ms: number): string => new Date(ms).toISOString();
  const hex = (digits: number): string =>
    Array.from({ length: digits }, () => Math.floor(random() * 16).toString(16)).join('');
  const timeId = (ms: number): string => {
    const d = new Date(ms);
    return (
      `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-` +
      `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-` +
      `${pad(d.getUTCMilliseconds(), 3)}-${hex(8)}`
    );
  };
  const uuid = (): string =>
    `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(random() * 4)] ?? '8'}${hex(3)}-${hex(12)}`;

  // The project files, the empty folders and the files outside the project.
  const files = new Map<string, MockFile>(options.files ?? scenarioFiles(scenario));
  const folders = new Set<string>();
  const outside = new Map<string, MockFile>(
    options.outsideFiles ?? [
      [
        MOCK_LINKED_SCRIPT,
        { kind: 'text', text: '# Figure 2: tumour growth\nlibrary(ggplot2)\nplot_growth()\n' },
      ],
    ],
  );
  const restored = new Map<string, MockFile>();
  const snapshots: Snapshot[] = [];
  const trash: TrashItem[] = [];
  let recovered: MockEdit[] = [];
  const pendingEdits = new Map<string, MockEdit>();
  let interrupted: InterruptedChange | null = null;
  let conflictCopies: ConflictCopy[] = [];
  let historyLocation: HistoryLocation | null = null;
  let bulk: { kind: BulkChangeKind; snapshotId: string } | null = null;
  let session: Session | null = null;
  let panelscribeFolder = false;
  const cloud: CloudFolderInfo | null =
    scenario === 'cloud' ? { provider: 'dropbox', syncRoot: '/mock' } : null;

  // M3: the spell check, editor-state.json, the links and the window (docs/M3-DESIGN.md Section 15).
  // The words of the large files of the scenario "limits" are not necessary. Their scan takes time.
  const spelling = createMockSpelling(
    [...files.values()].flatMap((file) =>
      file.kind === 'text' && file.text.length <= SPELLING_SOURCE_LIMIT ? [file.text] : [],
    ),
  );
  const storage =
    options.storage === undefined
      ? typeof sessionStorage === 'undefined'
        ? null
        : sessionStorage
      : options.storage;
  const editorStates = new Map<string, EditorStateFile>();
  const appListeners = new Map<string, (event: AppEvent) => void>();
  const windowState: MockWindowState = { closeRequests: 0, answers: [], closed: false };
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  const closeTimeout = options.closeTimeoutMs ?? 10_000;
  const links: string[] = [];
  const writeCalls: MockWriteCall[] = [];
  const failures = new Map<MockFailingMethod, { count: number; error: AdapterError }>();

  /** Throw the planned error of a method, if one is left. */
  function planned(method: MockFailingMethod): void {
    const failure = failures.get(method);
    if (failure === undefined || failure.count <= 0) return;
    failure.count -= 1;
    if (failure.count === 0) failures.delete(method);
    throw failure.error;
  }

  const recent: RecentProject[] = [];
  const startTime = clock();
  /** The head of panelscribe.yaml before a scenario changes it. */
  const firstHead = readHead(textOf(PROJECT_FILE) ?? '');
  if (options.exampleRecent ?? true) {
    recent.push(
      {
        root: MOCK_PROJECT_ROOT,
        projectId: firstHead.projectId,
        title: firstHead.title,
        lastOpenedAt: iso(startTime - 26 * 3600_000),
        exists: true,
      },
      {
        root: MOCK_MISSING_ROOT,
        projectId: null,
        title: 'Old paper about X',
        lastOpenedAt: iso(startTime - 40 * 24 * 3600_000),
        exists: false,
      },
    );
  }

  function textOf(path: string): string | null {
    const file = files.get(path);
    return file?.kind === 'text' ? file.text : null;
  }

  function isFolder(path: string): boolean {
    if (path === '' || folders.has(path)) return true;
    const prefix = `${path}/`;
    for (const key of files.keys()) if (key.startsWith(prefix)) return true;
    for (const key of folders) if (key.startsWith(prefix)) return true;
    return false;
  }

  function exists(path: string): boolean {
    return files.has(path) || isFolder(path);
  }

  /** Keep the parent folders of a path that a different operation removes. A real folder stays when its last file goes. */
  function keepParents(path: string): void {
    for (const folder of ancestorFolders(path)) folders.add(folder);
  }

  function listNames(dir: string): string[] | null {
    if (files.has(dir) || !isFolder(dir)) return null;
    const prefix = dir === '' ? '' : `${dir}/`;
    const names = new Set<string>();
    for (const path of [...files.keys(), ...folders]) {
      if (!path.startsWith(prefix)) continue;
      const name = path.slice(prefix.length).split('/')[0];
      if (name) names.add(name);
    }
    if (dir === '' && panelscribeFolder) names.add('.panelscribe');
    return [...names].sort();
  }

  // -------------------------------------------------------------------------
  // Snapshots.
  // -------------------------------------------------------------------------

  function collectLinked(source: ReadonlyMap<string, MockFile>): {
    stored: StoredLinkedFile[];
    notStored: LinkedFileNotStored[];
  } {
    const stored: StoredLinkedFile[] = [];
    const notStored: LinkedFileNotStored[] = [];
    for (const candidate of linkCandidates(source)) {
      const { declaredIn, field, link } = candidate;
      if (link === '' || isAbsolutePath(link) || link.includes('://')) continue;
      const absolute = joinAbsolute(`${MOCK_PROJECT_ROOT}/${parentPath(declaredIn)}`, link);
      if (absolute === MOCK_PROJECT_ROOT || absolute.startsWith(`${MOCK_PROJECT_ROOT}/`)) continue;
      const file = outside.get(absolute);
      if (file === undefined) {
        notStored.push({ declaredIn, field, link, reason: 'missing' });
      } else if (cloud !== null && historyStore() === 'project') {
        // Rule 6: a history store in a sync folder gets no file from outside the project folder.
        notStored.push({ declaredIn, field, link, reason: 'outside_sync_root' });
      } else if (!linkPermitted(candidate, absolute)) {
        notStored.push({ declaredIn, field, link, reason: 'not_permitted' });
      } else {
        stored.push({ declaredIn, field, link, file });
      }
    }
    return { stored, notStored };
  }

  function treeKey(source: ReadonlyMap<string, MockFile>, linked: StoredLinkedFile[]): string {
    const entries = [...source].map(([path, file]) => `${path}\u0000${fileHash(file)}`).sort();
    return [
      ...entries,
      ...linked.map((item) => `link\u0000${item.link}\u0000${fileHash(item.file)}`),
    ].join('\n');
  }

  function newestSnapshot(): Snapshot | undefined {
    return snapshots.reduce<Snapshot | undefined>(
      (newest, item) =>
        newest === undefined || item.info.createdAt >= newest.info.createdAt ? item : newest,
      undefined,
    );
  }

  function addSnapshot(
    kind: SnapshotKind,
    name: string | null,
    source: ReadonlyMap<string, MockFile>,
    time: number,
  ): Snapshot {
    const copy = new Map(source);
    const { stored } = collectLinked(copy);
    const snapshot: Snapshot = {
      info: {
        snapshotId: timeId(time),
        kind,
        name,
        createdAt: iso(time),
        fileCount: copy.size,
        linkedFileCount: stored.length,
      },
      files: copy,
      linked: stored,
    };
    snapshots.push(snapshot);
    if (historyStore() === 'project') panelscribeFolder = true;
    return snapshot;
  }

  /** Make a snapshot of the current files. With dedupe, give the newest snapshot if nothing changed. */
  function snapshot(kind: SnapshotKind, name: string | null, dedupe: boolean): SnapshotResult {
    const { stored, notStored } = collectLinked(files);
    const newest = newestSnapshot();
    if (
      dedupe &&
      newest !== undefined &&
      treeKey(newest.files, newest.linked) === treeKey(files, stored)
    ) {
      return {
        snapshot: newest.info,
        created: false,
        largeFiles: [],
        linkedFilesNotStored: [],
        skippedFiles: [],
      };
    }
    const made = addSnapshot(kind, name, files, now());
    emit({ type: 'historyChanged', sessionId: session?.info.sessionId ?? '', reason: 'snapshot' });
    return {
      snapshot: made.info,
      created: true,
      largeFiles: [],
      linkedFilesNotStored: notStored,
      skippedFiles: [],
    };
  }

  function historyStore(): HistoryLocation {
    return historyLocation ?? (cloud === null ? 'project' : 'app_data');
  }

  function historyInfo(projectId: string): HistoryInfo {
    const location = historyStore();
    return {
      location,
      locationDecided: historyLocation !== null || cloud === null,
      path:
        location === 'project'
          ? `${MOCK_PROJECT_ROOT}/.panelscribe/history`
          : `${MOCK_APP_DATA}/projects/${projectId}/history`,
      damagedStoreMovedTo: null,
    };
  }

  // -------------------------------------------------------------------------
  // The example history and the scenarios.
  // -------------------------------------------------------------------------

  if (options.exampleHistory ?? true) {
    const draft = new Map(files);
    const xUp = textOf('results/x-up.md');
    if (xUp !== null) {
      draft.set('results/x-up.md', {
        kind: 'text',
        text: xUp.replace('title: X is up in tumours', 'title: X is up in tumour cells'),
      });
    }
    addSnapshot('milestone', 'First full draft', draft, startTime - 2 * 24 * 3600_000);
    addSnapshot('auto', null, files, startTime - 3 * 3600_000);
  }

  switch (scenario) {
    case 'recovery': {
      const growth = textOf('results/growth.md') ?? '';
      const introduction = textOf('sections/introduction.md') ?? '';
      recovered = [
        {
          editId: 'a1b2c3d4e5f60718',
          path: 'results/growth.md',
          recordedAt: iso(startTime - 5 * 60_000),
          baseHash: sha256Text(growth),
          text: growth.replace(
            'key_message: Loss of X halves tumour growth in vivo.',
            'key_message: Loss of X halves tumour growth in two mouse models.',
          ),
        },
        {
          editId: '0f1e2d3c4b5a6978',
          path: 'sections/introduction.md',
          recordedAt: iso(startTime - 4 * 60_000),
          baseHash: sha256Text('An older version of the introduction.\n'),
          text: `${introduction}\nA new paragraph that the editor did not save.\n`,
        },
      ];
      break;
    }
    case 'interrupted': {
      const before = addSnapshot('before-bulk-rewrite', null, files, startTime - 20 * 60_000);
      const xUp = textOf('results/x-up.md') ?? '';
      files.set('results/x-up.md', {
        kind: 'text',
        text: xUp.replace('title: X is up in tumours', 'title: X IS UP IN TUMOURS'),
      });
      interrupted = {
        kind: 'bulk-rewrite',
        startedAt: before.info.createdAt,
        snapshotId: before.info.snapshotId,
      };
      break;
    }
    case 'too-new': {
      const project = textOf(PROJECT_FILE) ?? '';
      files.set(PROJECT_FILE, {
        kind: 'text',
        text: project.replace(/^format_version:.*$/m, `format_version: ${FORMAT_VERSION + 1}`),
      });
      break;
    }
    case 'conflict-copy': {
      const copyPath = "sections/introduction (Ada's conflicted copy 2026-12-14).md";
      files.set(copyPath, {
        kind: 'text',
        text: `${textOf('sections/introduction.md') ?? ''}\nA sentence from a different computer.\n`,
      });
      conflictCopies = [
        {
          path: copyPath,
          originalPath: 'sections/introduction.md',
          pattern: 'dropbox_conflicted_copy',
          provider: 'dropbox',
        },
      ];
      break;
    }
    default:
      break;
  }

  // -------------------------------------------------------------------------
  // Sessions and events.
  // -------------------------------------------------------------------------

  function emit(event: ProjectEvent): void {
    const target = session;
    if (target === null) return;
    const sessionEvent = { ...event, sessionId: target.info.sessionId } as ProjectEvent;
    setTimeout(() => {
      if (session !== target) return;
      for (const listener of [...target.listeners.values()]) listener(sessionEvent);
    }, eventDelay);
  }

  function emitChanges(changes: FileChange[]): void {
    if (changes.length > 0 && session !== null) {
      emit({ type: 'filesChanged', sessionId: session.info.sessionId, changes });
    }
  }

  function requireSession(sessionId: string): Session {
    if (session === null || session.info.sessionId !== sessionId) {
      throw adapterError('session.not_found', 'error.session_not_found');
    }
    return session;
  }

  function canWrite(target: Session): boolean {
    if (target.info.access === 'read_write') return true;
    return target.info.readOnlyReason === 'format_needs_migration' && bulk?.kind === 'migration';
  }

  function requireWrite(target: Session): void {
    if (!canWrite(target)) throw readOnlyError(target.info);
  }

  /**
   * The history commands (snapshot, milestone, restore) work in a read-write session. They also work
   * in a session with the reason `format_needs_migration`. Thus the user can restore the snapshot
   * from before a format change (IPC.md, Section 7).
   */
  function requireHistoryAccess(target: Session): void {
    if (target.info.access === 'read_write') return;
    if (target.info.readOnlyReason === 'format_needs_migration') return;
    throw readOnlyError(target.info);
  }

  /** Make the session data from the files and the scenario. */
  function sessionInfo(sessionId: string): SessionInfo {
    const head = readHead(textOf(PROJECT_FILE) ?? '');
    let readOnlyReason: ReadOnlyReason | null = null;
    if (scenario === 'read-only-locked') readOnlyReason = 'locked_by_other_process';
    else if (head.projectId === null || head.formatVersion === null || head.formatVersion < 1) {
      readOnlyReason = 'project_file_invalid';
    } else if (head.formatVersion > supportedFormatVersion) readOnlyReason = 'format_too_new';
    else if (head.formatVersion < supportedFormatVersion) readOnlyReason = 'format_needs_migration';
    const noStore =
      readOnlyReason === 'project_file_invalid' || readOnlyReason === 'locked_by_other_process';
    const withLog = !noStore;
    return {
      sessionId,
      root: MOCK_PROJECT_ROOT,
      projectId: head.projectId,
      formatVersion: head.formatVersion,
      supportedFormatVersion,
      access: readOnlyReason === null ? 'read_write' : 'read_only',
      readOnlyReason,
      cloud,
      history: noStore || head.projectId === null ? null : historyInfo(head.projectId),
      caseSensitive: true,
      recoveredEditCount: withLog ? recovered.length : 0,
      interruptedChange: withLog ? interrupted : null,
      conflictCopies: [...conflictCopies],
      // In the scenario "shared-id", the copy has the first project ID. A new ID ends the sharing.
      projectIdSharedWith:
        scenario === 'shared-id' &&
        head.projectId !== null &&
        head.projectId === firstHead.projectId
          ? MOCK_COPY_ROOT
          : null,
    };
  }

  function addRecent(info: SessionInfo): void {
    const head = readHead(textOf(PROJECT_FILE) ?? '');
    const index = recent.findIndex((item) => item.root === info.root);
    if (index !== -1) recent.splice(index, 1);
    recent.unshift({
      root: info.root,
      projectId: info.projectId,
      title: head.title,
      lastOpenedAt: iso(now()),
      exists: true,
    });
    recent.splice(10);
  }

  function openSession(): SessionInfo {
    if (session !== null) return session.info;
    if (!files.has(PROJECT_FILE)) {
      throw adapterError('project.file_missing', 'validate.project_file_missing');
    }
    const info = sessionInfo(hex(32));
    session = { info, listeners: new Map() };
    // A session that holds the lock writes .panelscribe/.gitignore at open (docs/M1-DESIGN.md, Section 11.1).
    if (info.history !== null) panelscribeFolder = true;
    // The first snapshot of a project with an empty store. The backend takes it at the next tick.
    if (info.access === 'read_write' && snapshots.length === 0)
      addSnapshot('auto', null, files, now());
    addRecent(info);
    return info;
  }

  /** Resolve a frontend path: the reserved rules first, then the root rule. */
  function resolve(relativePath: string): string {
    const reserved = reservedPathError(relativePath);
    if (reserved !== null) throw reserved;
    const path = normalizeProjectPath(relativePath);
    if (path === null)
      throw pathError('path.outside_project', 'error.path_outside_project', relativePath);
    return path;
  }

  function checkRoot(projectRoot: string): void {
    if (projectRoot !== MOCK_PROJECT_ROOT && !recent.some((item) => item.root === projectRoot)) {
      throw pathError('path.outside_project', 'error.root_not_selected', projectRoot);
    }
    if (projectRoot !== MOCK_PROJECT_ROOT) {
      throw pathError('path.not_found', 'error.path_not_found', projectRoot);
    }
  }

  /** Check a new name with the Windows rules. Throw the error "path.invalid_name". */
  function checkNewName(path: string): void {
    const check = checkWindowsPath(path);
    if (check === null) return;
    const keys = {
      windows_reserved: 'error.name_windows_reserved',
      invalid_character: 'error.name_invalid_character',
      trailing_dot_or_space: 'error.name_trailing_dot_or_space',
      name_too_long: 'error.name_too_long',
      path_too_long: 'error.path_too_long',
    } as const;
    const params: Record<string, string | number> = { path };
    if (check.name !== undefined) params.name = check.name;
    if (check.character !== undefined) params.character = displayCharacter(check.character);
    if (check.problem === 'name_too_long') params.limit = 255;
    if (check.problem === 'path_too_long') params.limit = 200;
    throw adapterError('path.invalid_name', keys[check.problem], params);
  }

  /** Move a file or a folder to the trash. Return the entry. */
  function moveToTrash(path: string, reason: 'delete' | 'restore'): TrashEntry {
    const time = now();
    const item: TrashItem = {
      entry: {
        entryId: timeId(time),
        originalPath: path,
        kind: files.has(path) ? 'file' : 'folder',
        deletedAt: iso(time),
        reason,
        fileCount: 0,
        size: 0,
      },
      files: new Map(),
      folders: [],
    };
    const prefix = `${path}/`;
    for (const [key, file] of [...files]) {
      if (key === path || key.startsWith(prefix)) {
        item.files.set(key, file);
        files.delete(key);
      }
    }
    for (const folder of [...folders]) {
      if (folder === path || folder.startsWith(prefix)) {
        item.folders.push(folder);
        folders.delete(folder);
      }
    }
    item.entry.fileCount = item.files.size;
    item.entry.size = [...item.files.values()].reduce((sum, file) => sum + fileSize(file), 0);
    keepParents(path);
    trash.push(item);
    panelscribeFolder = true;
    return { ...item.entry };
  }

  function findSnapshot(snapshotId: string): Snapshot {
    const found = TIME_ID_PATTERN.test(snapshotId)
      ? snapshots.find((item) => item.info.snapshotId === snapshotId)
      : undefined;
    if (found === undefined) {
      throw adapterError('history.not_found', 'error.snapshot_not_found', { snapshotId });
    }
    return found;
  }

  function requireHistory(target: Session): HistoryInfo {
    if (target.info.history === null) throw readOnlyError(target.info);
    return target.info.history;
  }

  function checkEditIds(editIds: string[]): void {
    for (const editId of editIds) {
      if (!EDIT_ID_PATTERN.test(editId) || !recovered.some((edit) => edit.editId === editId)) {
        throw adapterError('recovery.not_found', 'error.recovered_edit_not_found', { editId });
      }
    }
  }

  /** Run a function and give its result or its error as a promise. */
  function run<T>(work: () => T): Promise<T> {
    try {
      return Promise.resolve(work());
    } catch (error) {
      return Promise.reject(error as AdapterError);
    }
  }

  // -------------------------------------------------------------------------
  // The controls.
  // -------------------------------------------------------------------------

  const controlPath = (path: string): string => {
    const normalized = normalizeProjectPath(path);
    if (normalized === null || normalized === '')
      throw new Error(`The mock path ${path} is not valid.`);
    return normalized;
  };

  const controls: MockControls = {
    scenario,
    externalWrite(path, text) {
      const target = controlPath(path);
      const changes: FileChange[] = ancestorFolders(target)
        .filter((folder) => !isFolder(folder))
        .map((folder) => ({ path: folder, change: 'created', kind: 'folder', contentHash: null }));
      const existed = files.has(target);
      files.set(target, { kind: 'text', text });
      changes.push({
        path: target,
        change: existed ? 'modified' : 'created',
        kind: 'file',
        contentHash: sha256Text(text),
      });
      emitChanges(changes);
    },
    externalDelete(path) {
      const target = controlPath(path);
      const changes: FileChange[] = [];
      const prefix = `${target}/`;
      for (const key of [...files.keys()]) {
        if (key === target || key.startsWith(prefix)) {
          files.delete(key);
          changes.push({ path: key, change: 'removed', kind: 'file', contentHash: null });
        }
      }
      const wasFolder = folders.has(target) || changes.some((change) => change.path !== target);
      for (const folder of [...folders])
        if (folder === target || folder.startsWith(prefix)) folders.delete(folder);
      if (wasFolder)
        changes.push({ path: target, change: 'removed', kind: 'folder', contentHash: null });
      if (changes.length > 0) keepParents(target);
      emitChanges(changes);
    },
    addConflictCopy(path, originalPath, provider, pattern) {
      const target = controlPath(path);
      const original = controlPath(originalPath);
      const text = textOf(original);
      files.set(target, { kind: 'text', text: text ?? '' });
      const patterns: Record<CloudProvider, ConflictPattern> = {
        dropbox: 'dropbox_conflicted_copy',
        onedrive: 'onedrive_computer_name',
        google_drive: 'google_drive_conflict',
        icloud_drive: 'icloud_numbered',
        box: 'dropbox_conflicted_copy',
        nextcloud: 'nextcloud_conflicted_copy',
        syncthing: 'syncthing_conflict',
        other: 'dropbox_conflicted_copy',
      };
      conflictCopies = [
        ...conflictCopies.filter((copy) => copy.path !== target),
        {
          path: target,
          originalPath: files.has(original) ? original : null,
          pattern: pattern ?? patterns[provider],
          provider,
        },
      ];
      if (session !== null) session.info = { ...session.info, conflictCopies: [...conflictCopies] };
      emitChanges([
        { path: target, change: 'created', kind: 'file', contentHash: sha256Text(text ?? '') },
      ]);
      if (session !== null) {
        emit({
          type: 'conflictCopies',
          sessionId: session.info.sessionId,
          copies: [...conflictCopies],
        });
      }
    },
    writeLinkedFile(absolutePath, text) {
      outside.set(absolutePath, { kind: 'text', text });
    },
    readLinkedFile(absolutePath) {
      const file = outside.get(absolutePath);
      return file?.kind === 'text' ? file.text : null;
    },
    readFile(path) {
      return textOf(controlPath(path));
    },
    readRestoredFile(path) {
      const file = restored.get(path);
      return file?.kind === 'text' ? file.text : null;
    },
    readSnapshotFile(snapshotId, path) {
      const found = snapshots.find((item) => item.info.snapshotId === snapshotId);
      const file = found?.files.get(controlPath(path));
      return file?.kind === 'text' ? file.text : null;
    },
    failNext(method, count = 1, error) {
      failures.set(method, {
        count,
        error: error ?? adapterError('io.failed', 'error.io_failed', { path: method }),
      });
    },
    requestClose() {
      windowState.closeRequests += 1;
      if (appListeners.size === 0 || closeTimer !== null) {
        // No subscriber, or a second request during the wait: the window closes at once.
        closeWindow();
        return;
      }
      closeTimer = setTimeout(closeWindow, closeTimeout);
      for (const listener of [...appListeners.values()]) listener({ type: 'closeRequested' });
    },
    windowState: () => ({ ...windowState, answers: [...windowState.answers] }),
    openedLinks: () => [...links],
    writeCalls: () => writeCalls.map((call) => ({ ...call })),
  };

  function closeWindow(): void {
    if (closeTimer !== null) clearTimeout(closeTimer);
    closeTimer = null;
    windowState.closed = true;
  }

  /** The key of the editor state of the open project in the storage. */
  function editorStateKey(target: Session): string {
    return `panelscribe.mock.editorState.${target.info.projectId ?? 'none'}`;
  }

  function loadEditorState(target: Session): EditorStateFile {
    const key = editorStateKey(target);
    const kept = editorStates.get(key);
    if (kept !== undefined) return kept;
    let stored: unknown;
    try {
      const text = storage?.getItem(key) ?? null;
      stored = text === null ? null : JSON.parse(text);
    } catch {
      stored = null;
    }
    return normalizeEditorState(stored) ?? emptyEditorState();
  }

  // -------------------------------------------------------------------------
  // The adapter.
  // -------------------------------------------------------------------------

  const adapter: MockAdapter = {
    kind: 'mock',
    controls,
    ...(scenario === 'needs-migration' ? { migrationSteps: [DEMO_MIGRATION] } : {}),

    getAppInfo(): Promise<AppInfo> {
      return Promise.resolve({
        name: 'Panelscribe',
        version: __APP_VERSION__,
        platform: 'browser',
        sidecars: mockSidecars(),
      });
    },

    selectProjectFolder: () => Promise.resolve(selectResult),

    readProjectFile: (projectRoot, relativePath) =>
      run(() => {
        checkRoot(projectRoot);
        const path = resolve(relativePath);
        const file = files.get(path);
        if (file === undefined) {
          if (isFolder(path)) throw pathError('io.failed', 'error.not_a_file', relativePath);
          throw pathError('path.not_found', 'error.path_not_found', relativePath);
        }
        if (file.kind !== 'text')
          throw pathError('path.not_utf8', 'error.path_not_utf8', relativePath);
        return file.text;
      }),

    listProjectDir: (projectRoot, relativePath) =>
      run(() => {
        checkRoot(projectRoot);
        return listNames(resolve(relativePath));
      }),

    openProject: (projectRoot) =>
      run(() => {
        checkRoot(projectRoot);
        return openSession();
      }),

    closeProject: (sessionId) =>
      run(() => {
        const target = requireSession(sessionId);
        if (canWrite(target) && target.info.history !== null) snapshot('auto', null, true);
        target.listeners.clear();
        session = null;
      }),

    listRecentProjects: () => Promise.resolve(recent.map((item) => ({ ...item }))),

    forgetRecentProject: (projectRoot) =>
      run(() => {
        const index = recent.findIndex((item) => item.root === projectRoot);
        if (index !== -1) recent.splice(index, 1);
      }),

    assignNewProjectId: (sessionId) =>
      run(() => {
        const target = requireSession(sessionId);
        if (target.info.projectIdSharedWith === null) {
          throw adapterError('project.id_not_editable', 'error.project_id_not_shared');
        }
        requireWrite(target);
        const text = replaceProjectId(textOf(PROJECT_FILE) ?? '', uuid());
        if (text === null)
          throw adapterError('project.id_not_editable', 'error.project_id_not_editable');
        files.set(PROJECT_FILE, { kind: 'text', text });
        target.listeners.clear();
        session = null;
        return openSession();
      }),

    readProjectText: (sessionId, relativePath) =>
      run((): TextFile => {
        requireSession(sessionId);
        const path = resolve(relativePath);
        planned('readProjectText');
        const file = files.get(path);
        if (file === undefined)
          throw pathError('path.not_found', 'error.path_not_found', relativePath);
        if (file.kind !== 'text')
          throw pathError('path.not_utf8', 'error.path_not_utf8', relativePath);
        return { text: file.text, contentHash: fileHash(file) };
      }),

    writeProjectFile: (sessionId, relativePath, text, condition: WriteCondition) =>
      run((): WriteResult => {
        const target = requireSession(sessionId);
        const path = resolve(relativePath);
        if (path === '' || isFolder(path))
          throw pathError('io.failed', 'error.not_a_file', relativePath);
        const parent = parentPath(path);
        if (!isFolder(parent)) throw pathError('path.not_found', 'error.path_not_found', parent);
        const current = files.get(path);
        if (current === undefined) checkNewName(path);
        if (utf8Length(text) > MAX_TEXT_BYTES) {
          throw adapterError('io.failed', 'error.file_too_large', {
            path: relativePath,
            limit: 64,
          });
        }
        requireWrite(target);
        writeCalls.push({ method: 'writeProjectFile', path, length: text.length });
        planned('writeProjectFile');
        const conflict =
          (condition.kind === 'absent' && current !== undefined) ||
          (condition.kind === 'hash' &&
            (current === undefined || fileHash(current) !== condition.hash));
        if (conflict) throw pathError('file.conflict', 'error.file_conflict', relativePath);
        const file: MockFile = { kind: 'text', text };
        files.set(path, file);
        pendingEdits.delete(path);
        return { contentHash: fileHash(file) };
      }),

    recordEdit: (sessionId, relativePath, text, baseHash) =>
      run(() => {
        const target = requireSession(sessionId);
        const path = resolve(relativePath);
        if (utf8Length(text) > MAX_TEXT_BYTES) {
          throw adapterError('io.failed', 'error.file_too_large', {
            path: relativePath,
            limit: 64,
          });
        }
        requireWrite(target);
        writeCalls.push({ method: 'recordEdit', path, length: text.length });
        planned('recordEdit');
        pendingEdits.set(path, { editId: hex(16), path, recordedAt: iso(now()), baseHash, text });
      }),

    createProjectFolder: (sessionId, relativePath) =>
      run(() => {
        const target = requireSession(sessionId);
        const path = resolve(relativePath);
        if (path === '') throw pathError('path.exists', 'error.path_exists', relativePath);
        requireWrite(target);
        if (exists(path)) throw pathError('path.exists', 'error.path_exists', relativePath);
        for (const folder of [...ancestorFolders(path), path]) {
          if (exists(folder)) {
            if (files.has(folder)) throw pathError('path.exists', 'error.path_exists', folder);
            continue;
          }
          const id = baseName(folder);
          const problem = explainInvalidId(id);
          if (problem !== null) throw adapterError('id.invalid', `id.problem.${problem}`, { id });
          checkNewName(folder);
        }
        folders.add(path);
      }),

    deleteToTrash: (sessionId, relativePath) =>
      run(() => {
        const target = requireSession(sessionId);
        if (normalizeProjectPath(relativePath) === '') {
          throw pathError('path.reserved', 'error.path_reserved', relativePath);
        }
        const path = resolve(relativePath);
        requireWrite(target);
        if (!exists(path)) throw pathError('path.not_found', 'error.path_not_found', relativePath);
        return moveToTrash(path, 'delete');
      }),

    listTrash: (sessionId) =>
      run(() => {
        requireSession(sessionId);
        return trash
          .map((item) => ({ ...item.entry }))
          .sort((a, b) => (a.entryId < b.entryId ? 1 : a.entryId > b.entryId ? -1 : 0));
      }),

    restoreFromTrash: (sessionId, entryId) =>
      run((): TrashRestoreResult => {
        const target = requireSession(sessionId);
        const index = TIME_ID_PATTERN.test(entryId)
          ? trash.findIndex((item) => item.entry.entryId === entryId)
          : -1;
        const item = trash[index];
        if (item === undefined)
          throw adapterError('trash.not_found', 'error.trash_entry_not_found', { entryId });
        requireWrite(target);
        const path = item.entry.originalPath;
        if (exists(path)) throw pathError('path.exists', 'error.path_exists', path);
        for (const [key, file] of item.files) files.set(key, file);
        for (const folder of item.folders) folders.add(folder);
        trash.splice(index, 1);
        return { restoredPath: path };
      }),

    takeSnapshot: (sessionId, kind) =>
      run(() => {
        const target = requireSession(sessionId);
        requireHistory(target);
        requireHistoryAccess(target);
        return snapshot(kind, null, kind === 'auto');
      }),

    saveMilestone: (sessionId, name) =>
      run(() => {
        const target = requireSession(sessionId);
        requireHistory(target);
        requireHistoryAccess(target);
        const trimmed = name.trim();
        if (trimmed === '')
          throw adapterError('history.name_invalid', 'error.milestone_name_empty');
        if ([...trimmed].length > MAX_MILESTONE_NAME) {
          throw adapterError('history.name_invalid', 'error.milestone_name_too_long', {
            limit: MAX_MILESTONE_NAME,
          });
        }
        // eslint-disable-next-line no-control-regex
        if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(trimmed)) {
          throw adapterError('history.name_invalid', 'error.milestone_name_invalid_character');
        }
        return snapshot('milestone', trimmed, false);
      }),

    listSnapshots: (sessionId) =>
      run(() => {
        requireHistory(requireSession(sessionId));
        return snapshots
          .map((item) => ({ ...item.info }))
          .sort((a, b) =>
            a.createdAt !== b.createdAt
              ? a.createdAt < b.createdAt
                ? 1
                : -1
              : a.snapshotId < b.snapshotId
                ? 1
                : -1,
          );
      }),

    restoreSnapshot: (sessionId, snapshotId) =>
      run((): RestoreResult => {
        const target = requireSession(sessionId);
        requireHistory(target);
        const chosen = findSnapshot(snapshotId);
        requireHistoryAccess(target);
        const before = addSnapshot('before-restore', null, files, now());
        let writtenFileCount = 0;
        for (const [path, file] of chosen.files) {
          const current = files.get(path);
          if (current !== undefined && fileHash(current) === fileHash(file)) continue;
          if (current === undefined && isFolder(path)) moveToTrash(path, 'restore');
          for (const folder of ancestorFolders(path))
            if (files.has(folder)) moveToTrash(folder, 'restore');
          files.set(path, file);
          writtenFileCount += 1;
        }
        const movedToTrash: string[] = [];
        for (const path of [...files.keys()].sort()) {
          if (chosen.files.has(path)) continue;
          moveToTrash(path, 'restore');
          movedToTrash.push(path);
        }
        const restoreId = timeId(now());
        const projectId = target.info.projectId ?? '';
        const linkedFiles: RestoredLinkedFile[] = chosen.linked.map((item, position) => {
          const name = restoredName(position, item.link);
          if (cloud !== null) {
            // A project in a sync folder: the old files go outside the project folder. Thus the
            // sync program does not copy them (FORMAT.md, Section 12.5).
            const absolutePath = `${MOCK_APP_DATA}/projects/${projectId}/restored/${restoreId}/${name}`;
            restored.set(absolutePath, item.file);
            return {
              declaredIn: item.declaredIn,
              field: item.field,
              link: item.link,
              restoredPath: null,
              absolutePath,
            };
          }
          const restoredPath = `.panelscribe/restored/${restoreId}/${name}`;
          restored.set(restoredPath, item.file);
          return {
            declaredIn: item.declaredIn,
            field: item.field,
            link: item.link,
            restoredPath,
            absolutePath: `${MOCK_PROJECT_ROOT}/${restoredPath}`,
          };
        });
        if (linkedFiles.length > 0 && cloud === null) panelscribeFolder = true;
        interrupted = null;
        target.info = { ...target.info, interruptedChange: null };
        emit({ type: 'historyChanged', sessionId, reason: 'snapshot' });
        return {
          restoredSnapshotId: chosen.info.snapshotId,
          beforeRestoreSnapshotId: before.info.snapshotId,
          writtenFileCount,
          movedToTrash,
          linkedFiles,
          notRestored: [],
        };
      }),

    getHistorySize: (sessionId) =>
      run((): HistorySize => {
        const history = requireHistory(requireSession(sessionId));
        const contents = new Map<string, number>();
        for (const item of snapshots) {
          for (const file of [...item.files.values(), ...item.linked.map((link) => link.file)]) {
            contents.set(fileHash(file), fileSize(file));
          }
        }
        const milestoneCount = snapshots.filter((item) => item.info.kind === 'milestone').length;
        return {
          bytes:
            [...contents.values()].reduce((sum, size) => sum + size, 0) + snapshots.length * 2048,
          objectCount: contents.size + snapshots.length * 8,
          snapshotCount: snapshots.length - milestoneCount,
          milestoneCount,
          location: history.location,
          path: history.path,
        };
      }),

    setHistoryLocation: (sessionId, location) =>
      run((): HistoryInfo => {
        const target = requireSession(sessionId);
        requireHistory(target);
        requireWrite(target);
        historyLocation = location;
        if (location === 'project') panelscribeFolder = true;
        const info = historyInfo(target.info.projectId ?? '');
        target.info = { ...target.info, history: info };
        emit({ type: 'historyChanged', sessionId, reason: 'location' });
        return info;
      }),

    getRecoveryState: (sessionId) =>
      run((): RecoveryState => {
        const target = requireSession(sessionId);
        const withLog = target.info.history !== null;
        const edits: RecoveredEdit[] = (withLog ? recovered : []).map((edit) => {
          const disk = files.get(edit.path);
          return {
            editId: edit.editId,
            path: edit.path,
            recordedAt: edit.recordedAt,
            baseHash: edit.baseHash,
            diskHash: disk === undefined ? null : fileHash(disk),
            size: utf8Length(edit.text),
            preview: [...edit.text].slice(0, 300).join(''),
          };
        });
        return { edits, interruptedChange: withLog ? interrupted : null };
      }),

    keepRecoveredEdits: (sessionId, editIds) =>
      run((): KeepRecoveredResult => {
        const target = requireSession(sessionId);
        checkEditIds(editIds);
        requireWrite(target);
        const kept = recovered.filter((edit) => editIds.includes(edit.editId));
        const before = kept.length > 0 ? addSnapshot('before-restore', null, files, now()) : null;
        for (const edit of kept) {
          files.set(edit.path, { kind: 'text', text: edit.text });
          keepParents(edit.path);
        }
        recovered = recovered.filter((edit) => !editIds.includes(edit.editId));
        target.info = { ...target.info, recoveredEditCount: recovered.length };
        if (before !== null) emit({ type: 'historyChanged', sessionId, reason: 'snapshot' });
        return {
          written: kept.map((edit) => edit.path),
          beforeSnapshotId: before?.info.snapshotId ?? null,
        };
      }),

    discardRecoveredEdits: (sessionId, editIds) =>
      run(() => {
        const target = requireSession(sessionId);
        checkEditIds(editIds);
        recovered = recovered.filter((edit) => !editIds.includes(edit.editId));
        target.info = { ...target.info, recoveredEditCount: recovered.length };
      }),

    dismissInterruptedChange: (sessionId) =>
      run(() => {
        const target = requireSession(sessionId);
        interrupted = null;
        target.info = { ...target.info, interruptedChange: null };
      }),

    beginBulkChange: (sessionId, kind) =>
      run((): BulkChange => {
        const target = requireSession(sessionId);
        requireHistory(target);
        if (bulk !== null) throw adapterError('bulk.active', 'error.bulk_change_active');
        const migrationAllowed =
          kind === 'migration' && target.info.readOnlyReason === 'format_needs_migration';
        if (target.info.access !== 'read_write' && !migrationAllowed)
          throw readOnlyError(target.info);
        const made = addSnapshot(`before-${kind}`, null, files, now());
        bulk = { kind, snapshotId: made.info.snapshotId };
        emit({ type: 'historyChanged', sessionId, reason: 'snapshot' });
        return { kind, snapshot: made.info };
      }),

    endBulkChange: (sessionId) =>
      run(() => {
        const target = requireSession(sessionId);
        if (bulk === null) throw adapterError('bulk.not_active', 'error.bulk_change_not_active');
        bulk = null;
        target.info = sessionInfo(target.info.sessionId);
        return target.info;
      }),

    takeSnapshotWithText: (sessionId, relativePath, text, kind) =>
      run((): SnapshotResult => {
        const target = requireSession(sessionId);
        const path = resolve(relativePath);
        if (!SNAPSHOT_TEXT_PATH.test(path))
          throw adapterError('input.invalid', 'error.input_invalid', { field: 'relativePath' });
        if (!TEXT_SNAPSHOT_KINDS.includes(kind))
          throw adapterError('input.invalid', 'error.input_invalid', { field: 'kind' });
        if (typeof text !== 'string' || utf8Length(text) > MAX_TEXT_BYTES)
          throw adapterError('input.invalid', 'error.input_invalid', { field: 'text' });
        requireHistory(target);
        requireHistoryAccess(target);
        writeCalls.push({ method: 'takeSnapshotWithText', path, length: text.length });
        planned('takeSnapshotWithText');
        // The snapshot has the project files, but the path has the given text. The disk does not change.
        const copy = new Map(files);
        copy.set(path, { kind: 'text', text });
        const { notStored } = collectLinked(copy);
        const made = addSnapshot(kind, null, copy, now());
        emit({ type: 'historyChanged', sessionId, reason: 'snapshot' });
        return {
          snapshot: made.info,
          created: true,
          largeFiles: [],
          linkedFilesNotStored: notStored,
          skippedFiles: [],
        };
      }),

    checkSpelling: (language, words) =>
      run(() => {
        planned('checkSpelling');
        return spelling.check(language, words);
      }),

    suggestSpelling: (language, word) => run(() => spelling.suggest(language, word)),

    readEditorState: (sessionId) =>
      run(() => structuredClone(loadEditorState(requireSession(sessionId)))),

    writeEditorState: (sessionId, state) =>
      run(() => {
        const target = requireSession(sessionId);
        const normalized = normalizeEditorState(state);
        if (normalized === null)
          throw adapterError('input.invalid', 'error.input_invalid', { field: 'state' });
        const text = JSON.stringify(normalized);
        if (utf8Length(text) > MAX_EDITOR_STATE_BYTES)
          throw adapterError('input.invalid', 'error.input_invalid', { field: 'state' });
        planned('writeEditorState');
        const key = editorStateKey(target);
        editorStates.set(key, normalized);
        try {
          storage?.setItem(key, text);
        } catch {
          // The memory copy stays. A full storage is not an error of the backend.
        }
      }),

    openExternalLink: (url) =>
      run(() => {
        links.push(checkExternalUrl(url));
      }),

    subscribeAppEvents: (onEvent) =>
      run((): Unsubscribe => {
        const subscriptionId = hex(16);
        appListeners.set(subscriptionId, onEvent);
        return () => {
          appListeners.delete(subscriptionId);
          return Promise.resolve();
        };
      }),

    confirmClose: (close) =>
      run(() => {
        windowState.answers.push(close);
        if (close) closeWindow();
        else if (closeTimer !== null) {
          clearTimeout(closeTimer);
          closeTimer = null;
        }
      }),

    subscribeProjectEvents: (sessionId, onEvent) =>
      run((): Unsubscribe => {
        const target = requireSession(sessionId);
        const subscriptionId = hex(16);
        target.listeners.set(subscriptionId, onEvent);
        return () => {
          target.listeners.delete(subscriptionId);
          return Promise.resolve();
        };
      }),
  };
  return adapter;
}
