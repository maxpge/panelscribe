// The spell check service of a project session (docs/M3-DESIGN.md Sections 10.4, 10.7 and 10.8).
// It keeps the cache, the project dictionary and the ignore set. The backend checks the words.

import {
  addToProjectDictionary,
  hasWordForm,
  isAdapterError,
  isScienceWord,
  makeWordForms,
  parseProjectDictionary,
  PROJECT_DICTIONARY_FILE,
  type WriteCondition,
} from '@panelscribe/core';
import type { DesktopAdapter, SpellingLanguage } from '../../platform/types';
import { withoutAccents } from './words';

export const CACHE_LIMIT = 50_000;
export const CHECK_LIMIT = 5000;
export const SUGGEST_TIME_MS = 2000;
export const SUGGESTION_COUNT = 5;

export class SpellingService {
  private readonly cache = new Map<string, boolean>();
  private readonly ignored = new Set<string>();
  private dictionary: Set<string> = new Set();
  private readonly listeners = new Set<() => void>();
  private suggestion: Promise<unknown> = Promise.resolve();
  private loaded: Promise<void> | null = null;
  /** False after an error of the backend. The marks stop until the next open. */
  available = true;

  constructor(
    private readonly adapter: DesktopAdapter,
    private readonly sessionId: string,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Read dictionary.txt (Section 10.4). A missing file gives an empty dictionary. */
  loadDictionary(): Promise<void> {
    this.loaded = (async () => {
      try {
        const file = await this.adapter.readProjectText(this.sessionId, PROJECT_DICTIONARY_FILE);
        this.dictionary = makeWordForms(parseProjectDictionary(file.text).words);
      } catch {
        this.dictionary = new Set();
      }
      this.changed();
    })();
    return this.loaded;
  }

  private key(language: SpellingLanguage, word: string): string {
    return `${language}\u0000${word}`;
  }

  /** True or false if the service knows the answer with no backend call, else null. */
  known(language: SpellingLanguage, word: string): boolean | null {
    if (this.ignored.has(word) || hasWordForm(this.dictionary, word) || isScienceWord(word))
      return true;
    return this.cache.get(this.key(language, word)) ?? null;
  }

  private remember(language: SpellingLanguage, word: string, value: boolean): void {
    if (this.cache.size >= CACHE_LIMIT) {
      const first = this.cache.keys().next();
      if (first.done !== true) this.cache.delete(first.value);
    }
    this.cache.set(this.key(language, word), value);
  }

  /** The unknown words of the list. One backend call for each group of 5,000 words. */
  async unknownWords(language: SpellingLanguage, words: Iterable<string>): Promise<Set<string>> {
    if (this.loaded !== null) await this.loaded;
    const unknown = new Set<string>();
    const ask = new Set<string>();
    for (const word of new Set(words)) {
      const known = this.known(language, word);
      if (known === false) unknown.add(word);
      else if (known === null) ask.add(word);
    }
    const list = [...ask];
    for (let start = 0; start < list.length && this.available; start += CHECK_LIMIT) {
      const group = list.slice(start, start + CHECK_LIMIT);
      // SP9: an unknown word with accents is correct if the backend knows its form with no accents.
      const plain = group.map(withoutAccents);
      const extra = plain.filter((word, index) => word !== group[index]);
      let indexes: number[];
      try {
        indexes = await this.adapter.checkSpelling(language, [...group, ...extra]);
      } catch {
        this.available = false;
        break;
      }
      const bad = new Set(indexes);
      const knownExtra = new Set(extra.filter((_word, index) => !bad.has(group.length + index)));
      group.forEach((word, index) => {
        const isKnown = !bad.has(index) || knownExtra.has(plain[index] ?? '');
        this.remember(language, word, isKnown);
        if (!isKnown) unknown.add(word);
      });
    }
    return unknown;
  }

  /** Up to 5 suggestions, with a time limit of 2 s. One request runs at a time. */
  suggest(language: SpellingLanguage, word: string): Promise<string[]> {
    const run = async (): Promise<string[]> => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<string[]>((resolve) => {
        timer = setTimeout(() => resolve([]), SUGGEST_TIME_MS);
      });
      try {
        const result = await Promise.race([
          this.adapter.suggestSpelling(language, word).catch(() => [] as string[]),
          timeout,
        ]);
        return result.slice(0, SUGGESTION_COUNT);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    };
    const result = this.suggestion.then(run, run);
    this.suggestion = result.catch(() => undefined);
    return result;
  }

  /** "Ignore": the word is correct until the next open of the project. */
  ignore(word: string): void {
    this.ignored.add(word);
    this.changed();
  }

  /** "Add to the project dictionary": read, add, write with a condition, a maximum of 3 tries. */
  async addToDictionary(word: string): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      let text = '';
      let condition: WriteCondition = { kind: 'absent' };
      try {
        const file = await this.adapter.readProjectText(this.sessionId, PROJECT_DICTIONARY_FILE);
        text = file.text;
        condition = { kind: 'hash', hash: file.contentHash };
      } catch (error) {
        if (!isAdapterError(error) || error.code !== 'path.not_found') return false;
      }
      let next: string;
      try {
        next = addToProjectDictionary(text, word);
      } catch {
        return false;
      }
      try {
        await this.adapter.writeProjectFile(
          this.sessionId,
          PROJECT_DICTIONARY_FILE,
          next,
          condition,
        );
        this.dictionary = makeWordForms(parseProjectDictionary(next).words);
        this.changed();
        return true;
      } catch (error) {
        if (!isAdapterError(error) || error.code !== 'file.conflict') return false;
      }
    }
    return false;
  }
}

const services = new Map<string, SpellingService>();

/** The service of a project session. The first call reads dictionary.txt. */
export function spellingService(adapter: DesktopAdapter, sessionId: string): SpellingService {
  let service = services.get(sessionId);
  if (service === undefined) {
    service = new SpellingService(adapter, sessionId);
    services.set(sessionId, service);
    void service.loadDictionary();
  }
  return service;
}

/** The service of a project session if it exists, else null. */
export function findSpellingService(sessionId: string): SpellingService | null {
  return services.get(sessionId) ?? null;
}

/** Forget the service of a closed session. The ignore set goes with it (Section 10.4). */
export function disposeSpellingService(sessionId: string): void {
  services.delete(sessionId);
}
