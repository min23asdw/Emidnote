// Usage: node scripts/unpack-report.mjs <file-with-the-email-body>   (or pipe the body in on stdin)
// Finds the "[zip: ...]" block of an Emidnote problem report and prints the full report.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const text = readFileSync(process.argv[2] ?? 0, 'utf8');
const m = text.match(/\[zip:[^\]]*\]\s*([A-Za-z0-9_-]+)/);
if (!m) {
  console.error('No [zip: ...] block found.');
  process.exit(1);
}
console.log(inflateRawSync(Buffer.from(m[1], 'base64url')).toString('utf8'));
