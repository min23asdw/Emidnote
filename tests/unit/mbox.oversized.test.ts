import { describe, expect, it } from 'vitest';
import { MboxSplitter } from '@/email/mbox';

const enc = (s: string) => new TextEncoder().encode(s);

function run(from: string): MboxSplitter {
  const s = new MboxSplitter(() => {}, 100); // tiny limit instead of allocating 50 MB
  s.push(enc(`From a\nFrom: ${from}\nSubject: x\n\n${'A'.repeat(500)}\n\nFrom b\nSubject: s\n\nok\n`));
  s.end();
  return s;
}

describe('oversized messages (QA review 2)', () => {
  it('a big non-Dime message is skipped without counting as oversized', () => {
    expect(run('shop@news.test').stats).toEqual({ messages: 1, oversized: 0 });
  });
  it('a big Dime message is counted as oversized', () => {
    expect(run('Dime <no-reply@dime.co.th>').stats).toEqual({ messages: 1, oversized: 1 });
  });
  it('a lookalike domain is not Dime', () => {
    expect(run('x@dime.co.th.evil.test').stats.oversized).toBe(0);
  });
});
