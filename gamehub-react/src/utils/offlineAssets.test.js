import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '../..');

const EXTERNAL_CDN_PATTERN = /https?:\/\/(?!localhost\b|127\.0\.0\.1\b)[^\s"'`<>)]+/gi;

const collectFiles = (dir, exts, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, exts, out);
    } else if (exts.includes(path.extname(entry.name)) && !entry.name.endsWith('.test.js')) {
      out.push(full);
    }
  }
  return out;
};

describe('offline production asset guard', () => {
  it('index.html has zero external http(s) CDN links', () => {
    const html = fs.readFileSync(path.join(frontendRoot, 'index.html'), 'utf-8');
    const matches = html.match(EXTERNAL_CDN_PATTERN) || [];
    assert.deepEqual(matches, [], `Found external URLs in index.html: ${matches.join(', ')}`);
  });

  it('frontend source files contain zero external CDN URLs', () => {
    const files = collectFiles(path.join(frontendRoot, 'src'), ['.js', '.jsx', '.css']);
    const violations = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf-8');
      const matches = text.match(EXTERNAL_CDN_PATTERN) || [];
      const nonSvgSpec = matches.filter((url) => !url.startsWith('http://www.w3.org/'));
      if (nonSvgSpec.length) {
        violations.push(`${path.relative(frontendRoot, file)}: ${nonSvgSpec.join(', ')}`);
      }
    }
    assert.deepEqual(violations, [], `Found external URLs in frontend source:\n${violations.join('\n')}`);
  });
});
