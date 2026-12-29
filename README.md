# @llazyemail/render-template

Deterministic HTML template renderer. Define a template as an ordered list of
parts plus a `compose` step; the renderer runs each part, records a trace, and
returns the final HTML.

- **Deterministic** — same template + props always produce the same HTML.
- **Stateless** — nothing is remembered between calls.
- **Traceable** — every part gets a row with `status`, `chars`, `ms`, and
  optional `error`.
- **Two error modes** — fail fast (`'throw'`) or collect-and-continue
  (`'collect'`).
- **String parts only** — each part must return a string. Lit `TemplateResult`s,
  Promises, or other non-strings are errors. Convert Lit output to a string
  before it reaches a part.

Working on this repo with an AI agent? Start at [AGENTS.md](./AGENTS.md).

## Install

Published to GitHub Packages, not npmjs. Point the scope at it first, with a
token that has `read:packages`:

```ini
# .npmrc
@llazyemail:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

```sh
npm install @llazyemail/render-template
# or
pnpm add @llazyemail/render-template
```

## Usage

```ts
import { renderMany, renderTemplate, type RenderJob, type Template } from '@llazyemail/render-template';

interface Props {
  name: string;
}

const welcome: Template<Props> = {
  id: 'welcome',
  parts: [
    { id: 'greeting', render: (ctx) => `<h1>Hello, ${ctx.props.name}</h1>` },
    { id: 'body', render: () => `<p>Welcome aboard.</p>` },
  ],
  compose: (r) => r.greeting + r.body,
};

const result = renderTemplate(welcome, { name: 'Ada' });

console.log(result.html);
// <h1>Hello, Ada</h1><p>Welcome aboard.</p>

const jobs: RenderJob<Props>[] = [{ template: welcome, props: { name: 'Ada' } }];
const batch = renderMany(jobs, { onError: 'collect' });
```

## Error modes

By default, a broken part throws a `RenderError`. In CI or batch pipelines,
prefer `collect` so one bad template doesn't stop the run:

```ts
const result = renderTemplate(welcome, { name: 'Ada' }, { onError: 'collect' });

if (!result.ok) {
  for (const row of result.parts) {
    if (row.status === 'error') console.error(row.id, row.error);
  }
}
```

`renderMany` uses the same `RenderOptions.onError`. `throw` skips later jobs.
`collect` records the failure and continues.

## Types

All public types are re-exported from the package root:
`Template`, `TemplatePart`, `RenderContext`, `RenderOptions`, `RenderResult`,
`PartTrace`, `PartFailure`, `SlotValue`, `RenderJob`, `ErrorMode`, `PartStatus`.

`renderTemplate` and `renderMany` live in `src/api`.

## Related packages

- `template-runtime-display` — email shell helpers (`defineEmailTemplate`,
  `renderEmail`) on top of this runtime.
- `generate-template` — catalog, payload resolution, and disk writes. Consumers
  should inject their render functions into `createGenerator` rather than
  reimplementing generation logic.

## Slots and `defineTemplate`

`defineTemplate` validates a template once (non-empty ids, no duplicate part
ids, `compose` present, `compose` is a reserved part id), then copies and
freezes it so later edits to your arrays cannot change it.

Slots are caller-supplied fragments. A slot is a string or a function of the
render context. Read them with `slot(ctx, id)` (missing → `''`) and
`hasSlot(ctx, id)` (true even for an empty string):

```ts
import { defineTemplate, hasSlot, renderTemplate, slot } from '@llazyemail/render-template';

const card = defineTemplate<{ title: string }>({
  id: 'card',
  parts: [
    { id: 'title', render: (ctx) => `<h2>${ctx.props.title}</h2>` },
    {
      id: 'footer',
      render: (ctx) => (hasSlot(ctx, 'footer') ? `<footer>${slot(ctx, 'footer')}</footer>` : ''),
    },
  ],
  compose: (r) => r.title + r.footer,
});

renderTemplate(card, { title: 'Hi' }, { slots: { footer: (ctx) => `by ${ctx.templateId}` } }).html;
// <h2>Hi</h2><footer>by card</footer>

renderTemplate(card, { title: 'Hi' }).html;
// <h2>Hi</h2>   (footer part traced as status "empty")
```

A slot that is not a string or function, or a function slot that returns a
non-string, throws a `RenderError`.

## Trace rows and `RenderResult`

`renderTemplate` returns a frozen `RenderResult`:

| Field | Meaning |
| --- | --- |
| `templateId` | The template id |
| `ok` | `false` if any part or compose failed |
| `html` | Output of `compose` (`''` if compose failed in `collect` mode) |
| `parts` | One `PartTrace` per part, in template order |
| `composeError` | `{ name, message }` when compose failed in `collect` mode |

Each `PartTrace` row is `{ id, status, html, chars, ms, error? }`, where
`status` is one of:

| Status | When |
| --- | --- |
| `ok` | Part returned a non-empty string |
| `empty` | Part returned `''`, `null` or `undefined` |
| `error` | Part threw or returned a non-string (`error` holds `{ name, message }`) |
| `skipped` | `throw` mode only: parts after the first failure |

What each mode does with a failing part `bad` between `ok` (`'A'`) and `later` (`'C'`):

| Mode | Result |
| --- | --- |
| `throw` (default) | Throws `RenderError` with `partId: 'bad'`, message `template "b" failed at part "bad": boom`, and `trace` = ok / error / skipped. The original error is `cause` |
| `collect` | Returns `ok: false`, `html: 'AC'`: the failed part contributes `''` to `compose`, and later parts still run |

`RenderError` also covers invalid templates (`partId: 'template'`) and compose
failures (`partId: 'compose'`).

## Lower-level exports

These are exported for wrappers such as `template-runtime-display`; most
callers only need `renderTemplate`, `renderMany`, `defineTemplate`, `slot`
and `hasSlot`.

| Export | Purpose |
| --- | --- |
| `assertTemplate(template)` | The validation `defineTemplate` runs, without copying |
| `createContext(templateId, props, slots)` | Build the frozen `RenderContext` |
| `normalizeHtml(partId, value)` | `null`/`undefined` → `''`, string → string, anything else → `TypeError` |
| `finish(template, ctx, rendered, trace, ok, onError)` | Run `compose` and build the `RenderResult` |
| `okTrace`, `skippedTrace`, `describeError`, `publish` | Build and freeze trace rows |

### Helper usage examples

All helpers below are exported from the package root. They are the same
functions `renderTemplate` uses internally, so a wrapper can rebuild the
pipeline step by step.

```ts
import {
  assertTemplate,
  createContext,
  defineTemplate,
  describeError,
  finish,
  normalizeHtml,
  okTrace,
  publish,
  skippedTrace,
} from '@llazyemail/render-template';

interface Props {
  name: string;
}

// Validate, copy, and freeze once; assertTemplate only validates.
const card = defineTemplate<Props>({
  id: 'card',
  parts: [{ id: 'title', render: (ctx) => `<h2>${ctx.props.name}</h2>` }],
  compose: (r) => `<section>${r.title ?? ''}</section>`,
});
assertTemplate(card); // throws RenderError (partId "template") if invalid

// Build the context parts receive. Slots are copied and frozen.
const ctx = createContext('card', { name: 'Ada' }, { footer: 'by card' });

// Normalize what a part returned: null/undefined become ''.
const html = normalizeHtml('title', card.parts[0]?.render(ctx)); // '<h2>Ada</h2>'

// Record trace rows.
const rows = [okTrace('title', html, 0)]; // status "ok", chars 12
okTrace('empty', '', 0).status;          // 'empty'
skippedTrace('later').status;           // 'skipped'
describeError('boom');                 // { name: 'Error', message: 'boom' }
publish(rows);                         // freezes rows and the array

// Compose and build the RenderResult yourself.
const result = finish(card, ctx, { title: html }, rows, true, 'throw');
result.html; // '<section><h2>Ada</h2></section>'
```

| Helper | Edge cases |
| --- | --- |
| `createContext(templateId, props, slots)` | `slots` may be `undefined` (gives `{}`); the result `slots` is a frozen shallow copy |
| `normalizeHtml(partId, value)` | `null`/`undefined` → `''`; non-strings throw `TypeError` with the part id |
| `assertTemplate(template)` | Rejects an empty template id, empty/reserved (`compose`)/duplicate part ids, and a missing `compose` |
| `defineTemplate(template)` | Same checks as `assertTemplate`; returns a frozen copy, so later edits to your `parts` array have no effect |
| `okTrace(id, html, ms)` | `status` is `empty` when `html` is `''`, otherwise `ok` |
| `describeError(error)` | `Error` instances keep their `name`; other thrown values get `name: 'Error'` and `String(value)` |
| `finish(...)` | In `collect` mode a compose failure gives `ok: false`, `html: ''` and `composeError`; in `throw` mode it throws `RenderError` with `partId: 'compose'` |
| `slot(ctx, id)` / `hasSlot(ctx, id)` | A function slot returning `null`/`undefined` gives `''`; invalid slot values throw `RenderError` |

The direct unit tests for these helpers live in `test/helpers.test.ts`.

## Layout

```text
src/
├── index.ts              public surface (re-exports below)
├── types.ts              Template, TemplatePart, RenderContext, RenderResult, …
├── errors.ts             RenderError
├── api/
│   ├── render.ts         renderTemplate, finish
│   └── renderMany.ts     renderMany
└── helpers/
    ├── defineTemplate.ts validate + freeze
    ├── validation.ts     assertTemplate
    ├── context.ts        createContext
    ├── slot.ts           slot, hasSlot
    ├── html.ts           normalizeHtml
    └── trace.ts          trace rows + publish
test/                     Vitest suites (coverage thresholds in vitest.config.ts)
sandbox/example.mjs       renders sandbox/generated/*.html for the Sandbox HTML workflow
```

Portable slot and diagnostic fixtures live in `test/fixtures/pipeline-contract.json` and run through `test/pipeline-contract.test.ts`. See [Shared pipeline contract fixtures](docs/slots-and-diagnostics.md#5-shared-pipeline-contract-fixtures) for the format.

## CI / GitHub Actions

| Workflow | File | Runs on | What it does |
| --- | --- | --- | --- |
| Build | `build.yml` | Push and PRs to `main` | On Node 22 and 24: `npm ci`, `npm run typecheck`, `npm run test:coverage` (fails under the thresholds in `vitest.config.ts`: 95% statements/lines/functions, 90% branches), `npm run build`, then checks every `dist/` entry point exists and uploads `dist/` as an artifact. |
| Sandbox HTML | `sandbox.yml` | PRs, push to `main`, manual | Runs `npm run sandbox` (`sandbox/example.mjs`) through [email-template-workflows](https://github.com/LLazyEmail/email-template-workflows) and uploads the rendered HTML as the `sandbox-html` artifact. On PRs it also posts a comment with the file list and sizes, and the run summary shows the same table. |
| Version packages | `changesets.yml` | Push to `main` | Uses [Changesets](https://github.com/changesets/changesets). While `.changeset/*.md` fragments are pending, opens or updates a **Version packages** PR that bumps `package.json`, the lockfile and `CHANGELOG.md`. When that PR merges, publishes the new version to GitHub Packages with `npx changeset publish` (built-in `GITHUB_TOKEN`), pushes the `v<version>` tag, and creates the GitHub Release. |
| Add changeset | `add-changeset.yml` | Manual | Writes a patch, minor or major changeset for `@llazyemail/render-template` and opens a PR with it, so a release can be prepared without running `npx changeset` locally. |
| Publish to GitHub Packages | `publish.yml` | A published GitHub release, or manual | Typecheck, test and build, set the package version from the release tag (`v1.2.3` → `1.2.3`), then `npm publish` to GitHub Packages with the built-in `GITHUB_TOKEN`. A manual run publishes the version already in `package.json`, or only runs `npm publish --dry-run` when **dry-run** is checked. |

There are no scheduled jobs or report issues in this repo.

## Releasing

Versions are managed with [Changesets](https://github.com/changesets/changesets):

1. In the PR that changes the package, add a changeset: run `npm run changeset` and commit the generated `.changeset/*.md` file, or run **Actions → Add changeset** with a bump and summary.
2. After the PR merges to `main`, **Version packages** opens or updates a **Version packages** PR that bumps the version, the lockfile and `CHANGELOG.md`.
3. Merge the **Version packages** PR. **Version packages** then publishes the new version to GitHub Packages, pushes the `v<version>` tag and creates the GitHub Release.

Publishing a GitHub Release by hand, or running **Publish to GitHub Packages** manually, still works as before through `publish.yml`.

## License

MIT
