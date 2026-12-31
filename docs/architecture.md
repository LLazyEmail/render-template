# Architecture

This document describes how `@llazyemail/render-template` is put together and
what it does at each step. Every statement below was checked against the
source in `src/`. For usage, see the [README](../README.md); for agent notes,
see [AGENTS.md](../AGENTS.md).

## Goals and non-goals

- **Deterministic.** The same template, props and slots produce the same HTML.
- **Stateless.** The package keeps nothing between calls.
- **String-only.** Every part and `compose` must return a string (or `null` /
  `undefined` for parts, which become `''`). Anything else is an error.
- **Traceable.** Every part gets one trace row.
- **No I/O and no Lit dependency.** Catalogs, payloads and disk writes belong
  to `@llazyemail/generate-template`; email shell helpers live in
  `@llazyemail/template-runtime-display`.

## Module layout

```text
src/
├── index.ts              public surface (re-exports)
├── types.ts              public types only (no runtime code)
├── errors.ts             RenderError
├── api/
│   ├── index.ts          re-exports render.ts and renderMany.ts
│   ├── render.ts         renderTemplate, finish
│   └── renderMany.ts     renderMany
└── helpers/
    ├── defineTemplate.ts validate, copy and freeze a template
    ├── validation.ts     assertTemplate, RESERVED_PART_ID ("compose")
    ├── context.ts        createContext
    ├── slot.ts           slot, hasSlot
    ├── html.ts           normalizeHtml
    └── trace.ts          okTrace, skippedTrace, describeError, publish
```

- `api/render.ts`: Orchestrates one render: validate, build context, run
  parts, compose, publish
- `api/renderMany.ts`: Maps a list of jobs to `renderTemplate` calls
- `helpers/defineTemplate.ts`: Optional authoring helper that validates and
  freezes a template
- `helpers/validation.ts`: Structural checks on a template
- `helpers/context.ts`: Builds the `RenderContext` handed to parts, slots and
  `compose`
- `helpers/slot.ts`: Reads caller-supplied slots from the context
- `helpers/html.ts`: Turns a part return value into a string or a `TypeError`
- `helpers/trace.ts`: Builds trace rows, describes thrown values, freezes
  published traces
- `errors.ts`: The single error class thrown by the runtime

`src/index.ts` is the only public entry point. The published package
contains `dist/` (ESM, CJS and type declarations), `README.md` and `LICENSE`.

## Public API

- `renderTemplate(template, props, options?)`
  - Kind: function
  - Summary: Render one template
- `renderMany(jobs, options?)`
  - Kind: function
  - Summary: Render a list of jobs
- `finish(...)`
  - Kind: function
  - Summary: Compose step, exported for wrappers
- `defineTemplate(template)`
  - Kind: function
  - Summary: Validate, copy and freeze a template
- `assertTemplate(template)`
  - Kind: function
  - Summary: Validation without copying
- `createContext(templateId, props, slots)`
  - Kind: function
  - Summary: Build a context
- `slot(ctx, id)`, `hasSlot(ctx, id)`
  - Kind: function
  - Summary: Read slots
- `normalizeHtml(partId, value)`
  - Kind: function
  - Summary: Normalize a part return value
- `okTrace`, `skippedTrace`, `describeError`, `publish`
  - Kind: function
  - Summary: Trace helpers
- `RenderError`
  - Kind: class
  - Summary: Error thrown for invalid templates and failures in `throw` mode

## Rendering pipeline

`renderTemplate(template, props, options = {})` runs these steps in order:

1. **Validate.** `assertTemplate(template)` checks:
   - the template id is not `''`;
   - no part id is `''`;
   - no part id is the reserved id `compose`;
   - part ids are unique (exact, case-sensitive match);
   - `compose` is a function.

   A failure throws `RenderError` with `partId: 'template'` and an empty
   `trace`. Validation always throws, regardless of `onError`.
2. **Resolve the error mode.** `onError` defaults to `'throw'`.
3. **Build the context.** `createContext` returns
   `{ templateId, props, slots }`, where `slots` is a frozen shallow copy of
   `options.slots` (or `{}`). Later edits to the caller's slots object are not
   visible. The context object itself and `props` are not frozen.
4. **Run parts in definition order.** For each part:
   - call `part.render(ctx)`;
   - pass the return value through `normalizeHtml`: `null` / `undefined`
     become `''`, a string is kept, anything else throws a `TypeError`;
   - store the HTML in the `rendered` map under the part id;
   - push a trace row (`ok` or `empty`, or `error` on failure).

   On failure, the part contributes `''`. In `throw` mode the remaining parts
   get `skipped` rows and a `RenderError` is thrown. In `collect` mode the
   loop continues with the next part.
5. **Compose.** `finish` calls `template.compose(rendered, ctx)`. If it
   returns a non-string, that counts as a compose failure (`TypeError`).
6. **Publish.** The trace is frozen by `publish` and returned in the
   `RenderResult`.

```text
template ──► assertTemplate ──► createContext
                                     │
                                     ▼
              ┌──────── for each part (in order) ────────┐
              │ part.render(ctx) ─► normalizeHtml        │
              │   ok    → rendered[id] = html, ok/empty  │
              │   fail  → rendered[id] = ''  , error     │
              │           throw mode: skip rest, throw   │
              └──────────────────────────────────────────┘
                                     │
                                     ▼
                    compose(rendered, ctx) ─► RenderResult
```

### The `rendered` map

The map passed to `compose` is created with `Object.create(null)`, so it has
no prototype. This matters for a part whose id is `__proto__`: on a normal
object literal, assigning `rendered['__proto__'] = html` would hit the
inherited `Object.prototype.__proto__` setter and silently drop the HTML.
With a null prototype the id is stored as an ordinary own key. Other
prototype-named ids (`constructor`, `toString`, `valueOf`, `hasOwnProperty`)
work either way because assignment creates an own data property for them.

The map is not frozen, and it always contains an entry for every part that
was attempted, including failed parts (as `''`).

### `defineTemplate`

`defineTemplate` calls `assertTemplate`, then returns a frozen copy:
the template object, the parts array, and each part (`{ id, render }`) are
frozen. Because parts are copied, replacing `render` on the caller's part
object afterwards has no effect. `renderTemplate` also accepts templates
that were not passed through `defineTemplate`; it validates them itself.

## Slot resolution

Slots are caller-supplied fragments passed as `options.slots` (or
`job.slots` for `renderMany`). A slot value is a string or a function
`(ctx) => string | null | undefined`.

- `hasSlot(ctx, id)`: `true` only if `id` is an **own** property of
  `ctx.slots` (`Object.hasOwn`). An empty string counts as present
- `slot(ctx, id)`: Returns `''` when the slot is missing

`slot` resolves a present value as follows:

- string: The string itself
- function returning a string: The returned string
- function returning `null` / `undefined`: `''`
- function returning anything else: `RenderError`:
  `slot "<id>" returned <typeof>`
- `null`: `RenderError`: `slot "<id>" is null`
- other non-string, non-function: `RenderError`: `slot "<id>" is <typeof>`

Because lookups use own properties, inherited properties and prototype names
such as `constructor` or `toString` are never mistaken for slots. A slot
literally named `__proto__` works when it is an own property, for example
from `JSON.parse('{"__proto__": "..."}')`.

Errors raised while reading a slot (including a slot function that throws)
happen inside the part that called `slot`, so they are recorded as a failure
of **that part**, with the part's id as `RenderError.partId`. A function slot
receives the same context object as the part.

`renderMany` jobs carry their own `slots`; slots are never shared between
jobs.

## Trace states

Each `PartTrace` row is `{ id, status, html, chars, ms, error? }`.

- `ok`
  - When: Part returned a non-empty string
  - `html`: The string
  - `error`: absent
- `empty`
  - When: Part returned `''`, `null` or `undefined`
  - `html`: `''`
  - `error`: absent
- `error`
  - When: Part threw, returned a non-string, or a slot it read failed
  - `html`: `''`
  - `error`: `{ name, message }`
- `skipped`
  - When: `throw` mode only: parts after the first failure
  - `html`: `''`
  - `error`: absent

- `chars` is `html.length`.
- `ms` is wall-clock time from `Date.now()` around the part call; skipped
  rows have `ms: 0`.
- `publish` freezes every row, every `error` object, and the trace array
  before returning it. The `RenderResult` object itself is not frozen.

## Error modes

`RenderError` extends `Error` and carries `templateId`, `partId`, `trace`
(frozen) and, when there is an underlying error, `cause`.

Thrown values are described by `describeError`: an `Error` becomes
`{ name: error.name, message: error.message }`; anything else (strings,
numbers, `null`, `undefined`, symbols, plain objects) becomes
`{ name: 'Error', message: String(value) }`. The original value is kept as
`cause`.

- Invalid template
  - `throw` (default): Throws `RenderError`, `partId: 'template'`, empty trace
  - `collect`: Same (validation ignores the mode)
- Part fails
  - `throw` (default): Throws `RenderError`, `partId` = failing part; later
    parts are `skipped`; `compose` is not called
  - `collect`: Continues; failed part contributes `''`; result has `ok: false`
- Several parts fail
  - `throw` (default): Stops at the first
  - `collect`: Records every failure
- `compose` throws or returns a non-string
  - `throw` (default): Throws `RenderError`, `partId: 'compose'`
  - `collect`: Returns `ok: false`, `html: ''`,
    `composeError: { name, message }`
- Parts failed and `compose` fails
  - `throw` (default): (never reached)
  - `collect`: Both the part `error` rows and `composeError` are present

A successful result never has a `composeError` property.

### `renderMany`

`renderMany(jobs, options?)` calls
`renderTemplate(job.template, props, options)` for each job, in order:

- missing `job.props` (`undefined`) becomes `{}`; any other value, including
  `null`, is passed through;
- the batch `options.onError` applies to every job;
- `job.slots`, when present, becomes that job's `options.slots`.

In `throw` mode the first failing or invalid job throws and later jobs are
not run. In `collect` mode every job produces a result, with `ok: false` for
failures. The input jobs array, job objects and options are only read, never
modified, and each call returns a new array of new result objects.

## Immutability summary

- Template returned by `defineTemplate` (object, parts array, parts): Yes
- `ctx.slots`: Yes
- Context object and `ctx.props`: No
- Published `parts` trace, rows and error objects: Yes
- `RenderResult` object: No
- `rendered` map passed to `compose`: No
- Caller inputs (template, props, slots, options, jobs): Never mutated

## Tests

- `test/renderTemplate.test.ts`, `test/errors.test.ts`,
  `test/renderMany.test.ts`, `test/trace.test.ts`,
  `test/validation.test.ts` cover the main behaviour.
- `test/render-edge-cases.test.ts` covers the edge cases described here:
  `defineTemplate` freezing and copying, prototype-named part ids and slot
  names, slot value types, trace freezing, non-`Error` throws, multiple
  failures in `collect` mode, large batches, and input immutability.
- `test/pipeline-contract.test.ts` runs the portable fixtures in
  `test/fixtures/pipeline-contract.json`. See
  [Shared pipeline contract fixtures](slots-and-diagnostics.md#5-shared-pipeline-contract-fixtures).

Run everything with:

```sh
npm ci
npm run typecheck
npm run test:coverage
npm run build
```
