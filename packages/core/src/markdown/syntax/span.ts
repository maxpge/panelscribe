// Bracketed spans (docs/M2B-DESIGN.md Section 7.2, rules SP1 to SP4).
//
// The span uses the label starts of micromark: `[` and `![` push a label start token. At "]" with
// a valid attribute block directly after it, the span end construct takes the innermost open label
// start. Thus the content of a span is normal inline content, as the label text of a link.
//
// The construct does not move events. It changes the type of the label start token. The mdast
// handlers open the node at the label start and close it at the span end. The emphasis markers in
// the span cannot pair with markers outside the span: the span end resolves them first.

/* eslint-disable @typescript-eslint/no-this-alias -- micromark gives the tokenize context as `this`. The state functions use it later. */
import { attention } from 'micromark-core-commonmark';
import { normalizeIdentifier } from 'micromark-util-normalize-identifier';
import type {
  Code,
  Construct,
  Event,
  Resolver,
  State,
  Token,
  TokenizeContext,
} from 'micromark-util-types';
import type { AttributeBlock } from './attributes.js';
import { inlineAttributes, type ParseState } from './state.js';
import { DataWriter } from './stream.js';

const RIGHT_BRACKET = 93;
const LEFT_BRACE = 123;
const VIRTUAL_SPACE = -1;

/** An emphasis marker run that no span has resolved, with the index of its enter event. */
interface MarkerEntry {
  token: Token;
  index: number;
}

/** The span end of the last `tokenize` call, for `resolveTo`. */
interface PendingSpan {
  start: Token;
  /** The index of the enter event of the span end token. */
  endIndex: number;
}

/**
 * Put `items` in place of `count` events at `start`. A splice with very many arguments can
 * overflow the stack, thus the function adds the items in parts.
 */
function spliceEvents(events: Event[], start: number, count: number, items: Event[]): void {
  const tail = events.splice(start + count);
  events.length = start;
  for (const item of items) events.push(item);
  for (const item of tail) events.push(item);
}

/** Make the constructs of the bracketed spans. */
export function createSpans(state: ParseState): {
  end: Construct;
  attention: Construct;
} {
  /** For each text tokenizer: the marker runs that no span has resolved, in source order. */
  const markers = new WeakMap<TokenizeContext, MarkerEntry[]>();
  let pending: PendingSpan | null = null;

  // The emphasis marker runs. The construct records each run for the span end.
  const trackedAttention: Construct = {
    ...attention,
    name: 'pandocAttention',
    tokenize(effects, ok, nok) {
      const self = this;
      return attention.tokenize.call(
        self,
        effects,
        (code: Code) => {
          const index = self.events.length - 2;
          const event = self.events[index];
          if (event && event[0] === 'enter' && event[1].type === 'attentionSequence') {
            let list = markers.get(self);
            if (!list) {
              list = [];
              markers.set(self, list);
            }
            list.push({ token: event[1], index });
          }
          return ok(code);
        },
        nok,
      );
    },
  };

  /**
   * Resolve the emphasis markers in the span (rule SP3). Only the marker runs after the span start
   * that no span has resolved take part. The indexes of these runs did not change: an earlier
   * change of the events starts at a label start before them, and then resolves them.
   */
  const resolveSpan: Resolver = (events, context) => {
    const span = pending;
    pending = null;
    const list = markers.get(context);
    if (!span || !list) return events;
    const startOffset = span.start.start.offset;
    let first = -1;
    for (let entry = list[list.length - 1]; entry; entry = list[list.length - 1]) {
      if (entry.token.start.offset < startOffset) break;
      list.pop();
      if (entry.token.type === 'attentionSequence') first = entry.index;
    }
    if (first < 0 || !attention.resolveAll) return events;
    const content = events.slice(first, span.endIndex);
    const resolved = attention.resolveAll(content, context);
    spliceEvents(events, first, span.endIndex - first, resolved);
    return events;
  };

  const end: Construct = {
    name: 'pandocSpanEnd',
    resolveTo: resolveSpan,
    tokenize(effects, ok, nok) {
      const self = this;
      const data = new DataWriter(effects);
      const starts = self._labelStarts;
      let labelStart: Token | undefined;
      if (starts) {
        while (starts.length > 0 && starts[starts.length - 1]?._balanced) starts.pop();
        labelStart = starts[starts.length - 1];
      }
      let block: AttributeBlock;
      return start;

      function start(code: Code): State | undefined {
        if (code !== RIGHT_BRACKET || !labelStart) return nok(code);
        const brace = self.now().offset + 1;
        if (state.source.charCodeAt(brace) !== LEFT_BRACE) return nok(code);
        const found = inlineAttributes(state, brace);
        // Rule AT10: two or more ID items keep the M2a raw node (`raw.span`).
        if (!found || found.attributes === null || found.idItems > 1) return nok(code);
        if (labelStart.type === 'labelImage') {
          // Rule SP4: with a definition of the label, the image construct applies.
          const label = self.sliceSerialize({ start: labelStart.end, end: self.now() });
          if (self.parser.defined.includes(normalizeIdentifier(label))) return nok(code);
        }
        block = found;
        effects.enter('pandocSpanEnd');
        effects.enter('pandocSpanMarker');
        effects.consume(code);
        effects.exit('pandocSpanMarker');
        effects.enter('pandocSpanAttributes');
        return inside;
      }

      /** The attribute block. Its next lines must be in the same inline text. */
      function inside(code: Code): State | undefined {
        if (self.now().offset >= block.end && code !== VIRTUAL_SPACE) return finish(code);
        if (code === null) return nok(code);
        data.consume(code);
        return inside;
      }

      function finish(code: Code): State | undefined {
        data.close();
        effects.exit('pandocSpanAttributes');
        const token = effects.exit('pandocSpanEnd');
        const open = labelStart as Token;
        state.spans.set(open.start.offset, block);
        open.type = open.type === 'labelImage' ? 'pandocSpanImage' : 'pandocSpanStart';
        starts?.pop();
        let endIndex = self.events.length - 1;
        for (; endIndex >= 0; endIndex -= 1) {
          const event = self.events[endIndex];
          if (event && event[0] === 'enter' && event[1] === token) break;
        }
        pending = { start: open, endIndex };
        return ok(code);
      }
    },
  };

  return { end, attention: trackedAttention };
}
