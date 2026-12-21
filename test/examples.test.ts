import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplesDir = path.join(repoRoot, 'examples');

/** Expected stdout (trimmed) for every runnable example. */
const expected: Record<string, string> = {
  '01-basic-render.mjs': [
    'ok: true',
    'html: <h1>Hello, Ada</h1><p>Welcome aboard.</p>',
    'part greeting: ok (19 chars)',
    'part body: ok (22 chars)',
  ].join('\n'),
  '02-render-many.mjs': [
    'job 1 [card] ok=true html=<h2>First</h2>',
    'job 2 [broken] ok=false html= failed: title (missing title data)',
    'job 3 [card] ok=true html=<h2>Third</h2>',
    'rendered ok: 2 of 3',
  ].join('\n'),
  '03-error-modes.mjs': [
    'throw: RenderError at part bad',
    'throw: message template "digest" failed at part "bad": boom',
    'throw: trace ok=ok, bad=error, later=skipped',
    'collect: ok false',
    'collect: html AC',
    'collect: trace ok=ok, bad=error, later=ok',
  ].join('\n'),
  '04-dynamic-slots.mjs': [
    'function slot: <h2>Hi</h2><footer>by card for Hi</footer>',
    'string slot: <h2>Hi</h2><footer>static text</footer>',
    'no slot: <h2>Hi</h2> (footer status: empty)',
  ].join('\n'),
};

const exampleFiles = readdirSync(examplesDir)
  .filter((name) => name.endsWith('.mjs'))
  .sort();

function runExample(name: string): string {
  return execFileSync(process.execPath, [path.join('examples', name)], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

describe('examples', () => {
  beforeAll(() => {
    // Examples import ../dist/index.js, like sandbox/example.mjs.
    if (!existsSync(path.join(repoRoot, 'dist', 'index.js'))) {
      execFileSync('npm', ['run', 'build'], { cwd: repoRoot, stdio: 'ignore' });
    }
  }, 60_000);

  it('ships the documented examples and documents each one', () => {
    expect(exampleFiles).toEqual(Object.keys(expected).sort());
    expect(existsSync(path.join(examplesDir, 'README.md'))).toBe(true);
  });

  it.each(exampleFiles)('%s runs cleanly with the expected output', (name) => {
    expect(runExample(name)).toBe(expected[name]);
  });
});
