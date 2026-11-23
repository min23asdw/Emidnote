/**
 * Streaming mbox splitter (guide B3 "MboxSplitter"). Works on bytes, never decodes a whole message, accepts CRLF and
 * LF, and un-escapes mboxrd `>From ` lines. Feed chunks with push(); each complete message is emitted without its
 * `From ` separator line.
 */
import { isDimeHeader } from './dimeEmail';

export const MAX_MESSAGE_BYTES = 50 * 1024 * 1024;
/** Enough to hold the header block of any real mail; an oversized message keeps only this much to learn its sender. */
const HEAD_BYTES = 16 * 1024;

const LF = 0x0a;
const CR = 0x0d;
const FROM = [0x46, 0x72, 0x6f, 0x6d, 0x20]; // "From "

function startsWithFrom(line: Uint8Array, offset: number): boolean {
  return FROM.every((b, i) => line[offset + i] === b);
}

/**
 * A strict mbox From_ separator: `From <addr|MAILER-DAEMON> <asctime date ending in a 4-digit year>`. Lets an exporter
 * that omits the blank line still split; prose such as "From me to you" does not match.
 */
const FROM_LINE_RE =
  /^From \S+ +(?:[A-Z][a-z]{2} +)?[A-Z][a-z]{2} +\d{1,2} +\d{2}:\d{2}(?::\d{2})?(?: +[A-Z]{3,4}| +[+-]\d{4})? +(?:[+-]\d{4} +)?\d{4}\s*$/;
const MAX_FROM_LINE = 512;

function isFromSeparator(line: Uint8Array): boolean {
  if (!startsWithFrom(line, 0) || line.length > MAX_FROM_LINE) return false;
  return FROM_LINE_RE.test(String.fromCharCode(...line));
}

function isBlank(line: Uint8Array): boolean {
  return line.length === 0 || (line.length === 1 && line[0] === CR);
}

export interface SplitterStats {
  messages: number;
  oversized: number;
}

export class MboxSplitter {
  private carry: Uint8Array = new Uint8Array(0);
  private parts: Uint8Array[] = [];
  private size = 0;
  private inMessage = false;
  private oversized = false;
  private head: Uint8Array[] = [];
  private headSize = 0;
  private prevBlank = true; // the first line of the file counts as "after a blank line"
  private lastBlankPart = -1; // index in parts of a trailing blank line (it belongs to the separator)
  readonly stats: SplitterStats = { messages: 0, oversized: 0 };

  constructor(
    private readonly onMessage: (raw: Uint8Array) => void,
    private readonly maxBytes: number = MAX_MESSAGE_BYTES,
  ) {}

  push(chunk: Uint8Array): void {
    const data = this.carry.length ? concat([this.carry, chunk]) : chunk;
    let start = 0;
    for (let i = data.indexOf(LF); i !== -1; i = data.indexOf(LF, start)) {
      this.line(data.subarray(start, i + 1));
      start = i + 1;
    }
    this.carry = data.slice(start);
  }

  end(): void {
    if (this.carry.length) this.line(this.carry);
    this.carry = new Uint8Array(0);
    this.flush();
  }

  private line(withEol: Uint8Array): void {
    const body = withEol[withEol.length - 1] === LF ? withEol.subarray(0, -1) : withEol;
    if ((this.prevBlank && startsWithFrom(body, 0)) || isFromSeparator(body)) {
      this.flush();
      this.inMessage = true;
      this.prevBlank = false;
      return;
    }
    this.prevBlank = isBlank(body);
    if (!this.inMessage) return;
    this.lastBlankPart = this.prevBlank ? this.parts.length : -1;
    // mboxrd: ">From " → "From ", ">>From " → ">From "
    let out = withEol;
    let gt = 0;
    while (out[gt] === 0x3e) gt++;
    if (gt > 0 && startsWithFrom(out, gt)) out = out.subarray(1);
    this.size += out.length;
    if (this.headSize < HEAD_BYTES) {
      this.head.push(out.slice());
      this.headSize += out.length;
    }
    if (this.size > this.maxBytes) {
      this.oversized = true;
      this.parts = [];
      return;
    }
    if (!this.oversized) this.parts.push(out.slice());
  }

  private flush(): void {
    if (!this.inMessage) return;
    if (this.oversized) {
      // A big non-Dime mail is skipped silently: only Dime mail the user would miss counts as "too large".
      if (isDimeHeader(concat(this.head))) this.stats.oversized++;
    } else {
      // The blank line before the next "From " belongs to the separator, not the message.
      const parts = this.lastBlankPart === this.parts.length - 1 ? this.parts.slice(0, -1) : this.parts;
      this.stats.messages++;
      this.onMessage(concat(parts));
    }
    this.parts = [];
    this.head = [];
    this.headSize = 0;
    this.size = 0;
    this.oversized = false;
    this.inMessage = false;
    this.lastBlankPart = -1;
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
