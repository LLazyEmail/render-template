import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as source from '../src/index';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageName = '@llazyemail/render-template';

const runtimeExports = [
  'RenderError',
  'assertTemplate',
  'createContext',
  'defineTemplate',
  'describeError',
  'finish',
  'hasSlot',
  'normalizeHtml',
  'okTrace',
  'publish',
  'renderMany',
  'renderTemplate',
  'skippedTrace',
  'slot',
];

const typeExports = [
  'ErrorMode',
  'PartFailure',
  'PartStatus',
  'PartTrace',
  'RenderContext',
  'RenderJob',
  'RenderOptions',
  'RenderResult',
  'SlotValue',
  'Template',
  'TemplatePart',
];

interface Manifest {
  name: string;
  version: string;
  type: string;
  sideEffects: boolean;
  main: string;
  module: string;
  types: string;
  exports: Record<string, { types: string; import: string; require: string }>;
  files: string[];
  engines: { node: string };
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

let temp = '';
let consumer = '';
let installed = '';
let packed = '';
let manifest: Manifest;

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    return entry.isDirectory()
      ? listFiles(path.join(dir, entry.name), relative)
      : [relative];
  }).sort();
}

function node(script: string): string {
  return execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: consumer,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function entryPoints(): string[] {
  return [
    manifest.main,
    manifest.module,
    manifest.types,
    ...Object.values(manifest.exports).flatMap((entry) => Object.values(entry)),
  ];
}

// Build and pack a separate copy so these tests always exercise the current
// source without rebuilding dist while other test files are using it.
describe('public package export contract', () => {
  beforeAll(() => {
    temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'render-template-package-')));
    packed = path.join(temp, 'staging');
    consumer = path.join(temp, 'consumer');
    installed = path.join(consumer, 'node_modules', '@llazyemail', 'render-template');
    mkdirSync(packed);
    mkdirSync(path.dirname(installed), { recursive: true });

    const excluded = new Set(['.git', 'node_modules', 'dist', 'coverage']);
    for (const entry of readdirSync(repoRoot)) {
      if (!excluded.has(entry)) {
        cpSync(path.join(repoRoot, entry), path.join(packed, entry), { recursive: true });
      }
    }
    symlinkSync(path.join(repoRoot, 'node_modules'), path.join(packed, 'node_modules'), 'junction');

    execFileSync('npm', ['run', 'build'], {
      cwd: packed,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    // Keep dependencies linked because some npm versions rebuild during pack.

    const archives = path.join(temp, 'archives');
    mkdirSync(archives);
    execFileSync(
      'npm',
      ['pack', '--ignore-scripts', '--offline', '--pack-destination', archives],
      { cwd: packed, stdio: 'pipe', shell: process.platform === 'win32' },
    );
    const tarballs = readdirSync(archives).filter((name) => name.endsWith('.tgz'));
    expect(tarballs).toHaveLength(1);
    const unpacked = path.join(temp, 'unpacked');
    mkdirSync(unpacked);
    execFileSync('tar', ['-xzf', path.join(archives, tarballs[0] as string), '-C', unpacked]);
    renameSync(path.join(unpacked, 'package'), installed);
    manifest = readJson<Manifest>(path.join(installed, 'package.json'));
  }, 60_000);

  afterAll(() => {
    if (!temp) return;
    const linked = path.join(temp, 'staging', 'node_modules');
    if (existsSync(linked)) unlinkSync(linked);
    rmSync(temp, { recursive: true, force: true });
  });

  it('preserves package metadata and stays free of runtime dependencies', () => {
    const original = readJson<Manifest>(path.join(repoRoot, 'package.json'));
    expect(manifest.name).toBe(packageName);
    expect(manifest.version).toBe(original.version);
    expect(manifest.type).toBe('module');
    expect(manifest.sideEffects).toBe(false);
    expect(manifest.engines.node).toBe('>=22');
    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.peerDependencies ?? {}).toEqual({});
    expect(manifest.optionalDependencies ?? {}).toEqual({});
  });

  it('declares matching legacy and conditional entry points', () => {
    expect(Object.keys(manifest.exports)).toEqual(['.']);
    const root = manifest.exports['.'];
    expect(root).toEqual({
      types: './dist/index.d.ts',
      import: './dist/index.js',
      require: './dist/index.cjs',
    });
    // Consumers stop at the first matching condition, so types must come first.
    expect(Object.keys(root ?? {})[0]).toBe('types');
    expect(manifest.main).toBe(root?.require);
    expect(manifest.module).toBe(root?.import);
    expect(manifest.types).toBe(root?.types);
  });

  it('ships every declared entry point as a non-empty file', () => {
    const files = listFiles(installed);
    for (const entry of entryPoints()) {
      expect(entry).toMatch(/^\.\/dist\//);
      const relative = entry.slice(2);
      expect(files).toContain(relative);
      const stats = statSync(path.join(installed, relative));
      expect(stats.isFile()).toBe(true);
      expect(stats.size).toBeGreaterThan(0);
    }
  });

  it('packs only build output, license, documentation, and the manifest', () => {
    expect(manifest.files).toEqual(['dist', 'README.md', 'LICENSE']);
    const files = listFiles(installed);
    for (const required of ['LICENSE', 'README.md', 'package.json']) {
      expect(files).toContain(required);
    }
    const unexpected = files.filter(
      (file) =>
        !['LICENSE', 'README.md', 'package.json'].includes(file) &&
        !(file.startsWith('dist/') && /\.(js|cjs|d\.ts)(\.map)?$/.test(file)),
    );
    expect(unexpected).toEqual([]);
    expect(readFileSync(path.join(installed, 'LICENSE'), 'utf8')).toBe(
      readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8'),
    );
  });

  it('resolves the package name to the correct build for import and require', () => {
    const result = JSON.parse(
      node(
        [
          "import { createRequire } from 'node:module';",
          "import { pathToFileURL } from 'node:url';",
          "const require = createRequire(pathToFileURL(process.cwd() + '/consumer.cjs'));",
          "console.log(JSON.stringify({",
          "  esm: import.meta.resolve('" + packageName + "'),",
          "  cjs: require.resolve('" + packageName + "'),",
          '}));',
        ].join('\n'),
      ),
    ) as { esm: string; cjs: string };
    expect(result.esm).toBe(pathToFileURL(path.join(installed, manifest.module)).href);
    expect(result.cjs).toBe(path.join(installed, manifest.main));
  });

  it.each(['./dist/index.js', './dist/index.cjs', './dist/index.d.ts', './src/index.ts'])(
    'rejects consumer access to internal path %s',
    (internal) => {
      const specifier = packageName + internal.slice(1);
      const result = JSON.parse(
        node(
          [
            "import { createRequire } from 'node:module';",
            "import { pathToFileURL } from 'node:url';",
            "const require = createRequire(pathToFileURL(process.cwd() + '/consumer.cjs'));",
            'const codes = [];',
            'try { await import(' + JSON.stringify(specifier) + '); codes.push(null); } catch (e) { codes.push(e.code); }',
            'try { require(' + JSON.stringify(specifier) + '); codes.push(null); } catch (e) { codes.push(e.code); }',
            'console.log(JSON.stringify(codes));',
          ].join('\n'),
        ),
      ) as (string | null)[];
      expect(result).toEqual(['ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_PACKAGE_PATH_NOT_EXPORTED']);
    },
  );

  it('exposes the same runtime API from source, ESM, and CommonJS', () => {
    expect(Object.keys(source).sort()).toEqual(runtimeExports);
    const result = JSON.parse(
      node(
        [
          "import { createRequire } from 'node:module';",
          "import { pathToFileURL } from 'node:url';",
          'import * as esm from ' + JSON.stringify(packageName) + ';',
          "const require = createRequire(pathToFileURL(process.cwd() + '/consumer.cjs'));",
          'const cjs = require(' + JSON.stringify(packageName) + ');',
          'console.log(JSON.stringify({',
          '  esm: Object.keys(esm).sort(),',
          '  cjs: Object.keys(cjs).filter((key) => key !== "__esModule").sort(),',
          '  functions: Object.keys(esm).every((key) => typeof esm[key] === "function" && typeof cjs[key] === "function"),',
          '}));',
        ].join('\n'),
      ),
    ) as { esm: string[]; cjs: string[]; functions: boolean };
    expect(result).toEqual({ esm: runtimeExports, cjs: runtimeExports, functions: true });
  });

  it.each(['esm', 'cjs'])('renders and reports errors through the packed %s build', (format) => {
    const load =
      format === 'esm'
        ? 'import * as api from ' + JSON.stringify(packageName) + ';'
        : "import { createRequire } from 'node:module';\n" +
          "import { pathToFileURL } from 'node:url';\n" +
          "const api = createRequire(pathToFileURL(process.cwd() + '/consumer.cjs'))(" +
          JSON.stringify(packageName) +
          ');';
    const result = JSON.parse(
      node(
        [
          load,
          "import assert from 'node:assert/strict';",
          "const template = api.defineTemplate({",
          "  id: 'greeting',",
          "  parts: [{ id: 'body', render: (ctx) => '<p>' + ctx.props.name + '</p>' + api.slot(ctx, 'footer') }],",
          "  compose: (parts) => parts.body,",
          '});',
          "const rendered = api.renderTemplate(template, { name: 'Ada' }, { slots: { footer: '' } });",
          "const broken = { ...template, parts: [{ id: 'body', render: () => 42 }] };",
          'let failure;',
          "try { api.renderTemplate(broken, { name: 'Ada' }); } catch (error) {",
          '  assert.ok(error instanceof api.RenderError);',
          '  failure = { name: error.name, partId: error.partId };',
          '}',
          "const collected = api.renderTemplate(broken, { name: 'Ada' }, { onError: 'collect' });",
          'console.log(JSON.stringify({',
          '  html: rendered.html,',
          '  ok: rendered.ok,',
          '  failure,',
          '  collected: { ok: collected.ok, html: collected.html, status: collected.parts[0].status },',
          '}));',
        ].join('\n'),
      ),
    ) as unknown;
    expect(result).toEqual({
      html: '<p>Ada</p>',
      ok: true,
      failure: { name: 'RenderError', partId: 'body' },
      collected: { ok: false, html: '', status: 'error' },
    });
  });

  it('ships every declaration referenced by the packaged declaration files', () => {
    const declarations = listFiles(installed).filter((file) => file.endsWith('.d.ts'));
    expect(declarations).toContain('dist/index.d.ts');
    for (const file of declarations) {
      const text = readFileSync(path.join(installed, file), 'utf8');
      const specifiers = [...text.matchAll(/(?:from\s+|import\s*\()['"]([^'"]+)['"]/g)].map(
        (match) => match[1] as string,
      );
      for (const specifier of specifiers) {
        expect(specifier.startsWith('.'), file + ' depends on ' + specifier).toBe(true);
        const target = path.resolve(path.dirname(path.join(installed, file)), specifier);
        const candidates = specifier.endsWith('.js')
          ? [target.slice(0, -'.js'.length) + '.d.ts']
          : [target + '.d.ts', path.join(target, 'index.d.ts')];
        expect(
          candidates.some((candidate) => existsSync(candidate)),
          file + ' cannot resolve ' + specifier,
        ).toBe(true);
      }
    }
  });

  it('includes source maps referenced by the packaged output', () => {
    const outputs = listFiles(installed).filter(
      (file) => file.startsWith('dist/') && !file.endsWith('.map'),
    );
    expect(outputs.length).toBeGreaterThan(0);
    for (const file of outputs) {
      const text = readFileSync(path.join(installed, file), 'utf8');
      const reference = text.match(/\/\/# sourceMappingURL=(\S+)/)?.[1];
      expect(reference, file + ' has no source map').toBeDefined();
      const mapPath = path.resolve(path.dirname(path.join(installed, file)), reference ?? '');
      expect(mapPath).toBe(path.join(installed, file + '.map'));
      const map = readJson<{ version: number; sources: string[] }>(mapPath);
      expect(map.version).toBe(3);
      expect(map.sources.length).toBeGreaterThan(0);
    }
  });

  // The project uses bundler resolution. Published declarations currently use
  // extensionless relative imports, which NodeNext resolution rejects.
  it(
    'type-checks an ESM consumer using only the packed declarations (bundler)',
    () => {
      const file = path.join(consumer, 'consumer.mts');
      writeFileSync(
        file,
        [
          'import {',
          '  RenderError, defineTemplate, renderTemplate,',
          '  type ' + typeExports.join(', type '),
          '} from ' + JSON.stringify(packageName) + ';',
          'type AllTypes = [',
          ...typeExports.map((name) => {
            if (name === 'RenderJob' || name === 'RenderOptions' || name === 'RenderContext' ||
                name === 'SlotValue' || name === 'Template' || name === 'TemplatePart') {
              return '  ' + name + '<{ name: string }>,';
            }
            return '  ' + name + ',';
          }),
          '];',
          'const template = defineTemplate<{ name: string }>({',
          "  id: 'typed',",
          "  parts: [{ id: 'body', render: (ctx) => ctx.props.name }],",
          "  compose: (parts) => parts['body'] ?? '',",
          '});',
          "const result: RenderResult = renderTemplate(template, { name: 'Ada' });",
          '// @ts-expect-error props must match the template',
          'renderTemplate(template, { name: 42 });',
          'export type { AllTypes };',
          'export { RenderError, result };',
        ].join('\n'),
      );
      const config = path.join(consumer, 'tsconfig.json');
      writeFileSync(
        config,
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            lib: ['ES2022'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noEmit: true,
            skipLibCheck: false,
            types: [],
          },
          files: ['consumer.mts'],
        }),
      );
      const checked = spawnSync(
        process.execPath,
        [path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', config],
        { cwd: consumer, encoding: 'utf8' },
      );
      expect(checked.stdout + checked.stderr).toBe('');
      expect(checked.status).toBe(0);
    },
    60_000,
  );
});
