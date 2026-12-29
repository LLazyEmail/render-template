import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tsc = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const packageName = '@llazyemail/render-template';

let consumer = '';
let declarations = '';

function listDeclarations(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? listDeclarations(file) : file.endsWith('.d.ts') ? [file] : [];
  });
}

function compile(name: string, module: string, moduleResolution: string) {
  const config = path.join(consumer, `tsconfig.${name}.json`);
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        lib: ['ES2022'],
        types: [],
        module,
        moduleResolution,
        strict: true,
        noEmit: true,
        // Published declarations must resolve their own imports, even when
        // consumers check library declarations.
        skipLibCheck: false,
        exactOptionalPropertyTypes: true,
      },
      files: ['consumer.mts', ...listDeclarations(declarations)],
    }),
  );
  const result = spawnSync(process.execPath, [tsc, '--noEmit', '--project', config, '--pretty', 'false'], {
    cwd: consumer,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('published declarations', () => {
  beforeAll(() => {
    consumer = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'render-template-nodenext-')));
    const installed = path.join(consumer, 'node_modules', '@llazyemail', 'render-template');
    declarations = path.join(installed, 'dist');
    mkdirSync(installed, { recursive: true });
    cpSync(path.join(repoRoot, 'package.json'), path.join(installed, 'package.json'));

    // CI runs tests before building dist. Emit current declarations into an
    // isolated consumer instead of relying on, or clearing, the repo's dist.
    const build = path.join(consumer, 'build-declarations.json');
    writeFileSync(
      build,
      JSON.stringify({
        extends: path.join(repoRoot, 'tsconfig.build.json'),
        compilerOptions: { outDir: declarations, types: [] },
      }),
    );
    execFileSync(process.execPath, [tsc, '--project', build], { cwd: consumer, stdio: 'pipe' });

    writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
    const body = `
const template: Template<{ name: string }> = defineTemplate({
  id: 'greeting',
  parts: [{ id: 'body', render: (ctx) => '<p>' + ctx.props.name + '</p>' }],
  compose: (rendered) => rendered.body ?? '',
});

const result: RenderResult = renderTemplate(template, { name: 'Arthur' });
const jobs: RenderJob<{ name: string }>[] = [{ template, props: { name: 'Arthur' } }];
const options: RenderOptions<{ name: string }> = { onError: 'collect' };
const many: RenderResult[] = renderMany(jobs, options);
const html: string[] = [result.html, ...many.map((item) => item.html)];

// @ts-expect-error props must match the template's declared type
renderTemplate(template, { name: 42 });

export { html };
`;
    writeFileSync(
      path.join(consumer, 'consumer.mts'),
      `import {
  defineTemplate,
  renderMany,
  renderTemplate,
  type RenderJob,
  type RenderOptions,
  type RenderResult,
  type Template,
} from '${packageName}';
${body}`,
    );
  }, 30000);

  afterAll(() => {
    if (consumer) rmSync(consumer, { recursive: true, force: true });
  });

  it('typechecks a consumer under NodeNext', () => {
    expect(compile('nodenext', 'NodeNext', 'NodeNext')).toEqual({ status: 0, output: '' });
  }, 30000);

  it('typechecks a consumer under Bundler resolution', () => {
    expect(compile('bundler', 'ESNext', 'Bundler')).toEqual({ status: 0, output: '' });
  }, 30000);

  it('detects relative imports that omit file extensions', () => {
    const file = path.join(declarations, 'index.d.ts');
    const original = readFileSync(file, 'utf8');
    try {
      const broken = original.replace("'./errors.js'", "'./errors'");
      expect(broken).not.toBe(original);
      writeFileSync(file, broken);
      const result = compile('regression', 'NodeNext', 'NodeNext');
      expect(result.status).not.toBe(0);
      expect(result.output).toContain('TS2834');
    } finally {
      writeFileSync(file, original);
    }
  }, 30000);
});
