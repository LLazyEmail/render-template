# Slots and diagnostics

A practical guide to caller-supplied slots, the two error modes, reading
traces, and batching with `renderMany`. Every statement and snippet below was
checked against the source in `src/` on `main`. For the overall design, see
the [README](../README.md); for agent notes, see [AGENTS.md](../AGENTS.md).

## 1. Slot contracts

A slot is a named fragment the caller passes in `options.slots` (or
`job.slots` for `renderMany`). Its type is:

```ts
type SlotValue<TProps> =
  | string
  | ((ctx: RenderContext<TProps>) => string | null | undefined);
```

Slots reach parts and `compose` through `ctx.slots`, a frozen shallow copy of
the caller's object (`createContext` in `src/helpers/context.ts`). Inherited
properties of the caller's slots object are not copied. The context object
itself is not frozen; only `ctx.slots` is.

There is no `ctx.slot(...)` method. Read slots with the exported helpers
`slot(ctx, id)` and `hasSlot(ctx, id)` from `src/helpers/slot.ts`:

- `hasSlot(ctx, id)`: `true` when the caller passed `id`, including as `''`.
- `slot(ctx, id)` with the slot missing: `''`.
- `slot(ctx, id)` with a string slot: the string (including `''`).
- `slot(ctx, id)` with a function slot: the function is called with the same
  `ctx`; `null` / `undefined` returns become `''`.
- A slot that is not a string or function throws
  `RenderError('slot "<id>" is <type>')` (`null` is reported as `null`).
- A function slot that returns a non-string throws
  `RenderError('slot "<id>" returned <type>')`.

A slot `RenderError` carries `templateId: ctx.templateId`, `partId` set to the
**slot** id, an empty `trace`, and no `cause`.

### Fallback behavior

Because a missing slot and an explicit `''` both read as `''` through
`slot()`, use `hasSlot()` when you need to tell them apart:

```ts
import { hasSlot, renderTemplate, slot, type Template } from '@llazyemail/render-template';

const page: Template<Record<string, never>> = {
  id: 'page',
  parts: [
    {
      id: 'banner',
      // Missing slot -> default. An explicit '' -> no banner at all.
      render: (ctx) =>
        hasSlot(ctx, 'banner') ? slot(ctx, 'banner') : '<p>default banner</p>',
    },
    { id: 'body', render: () => '<p>Body</p>' },
  ],
  compose: (r) => (r.banner ?? '') + (r.body ?? ''),
};

renderTemplate(page, {}).html;
// <p>default banner</p><p>Body</p>

renderTemplate(page, {}, { slots: { banner: '<p>Sale!</p>' } }).html;
// <p>Sale!</p><p>Body</p>

renderTemplate(page, {}, { slots: { banner: '' } }).html;
// <p>Body</p>   (banner part traced as status "empty")
```

If a default is fine whenever the slot renders to nothing, the shorter
`slot(ctx, 'banner') || '<p>default banner</p>'` also works, but then an
explicit `''` falls back to the default too.

### Dynamic slot functions

A function slot is evaluated every time `slot()` reads it, and receives the
render context, so it can use `ctx.props`, `ctx.templateId` and even other
slots:

```ts
renderTemplate(page, {}, {
  slots: {
    banner: (ctx) => `<p>Banner for ${ctx.templateId}</p>`,
  },
}).html;
// <p>Banner for page</p><p>Body</p>
```

If a function slot throws, or returns a non-string, the failure belongs to the
part (or `compose`) that read the slot, and follows the error mode described
below.

### Overrides and precedence

The runtime has a single slots layer per render: whatever you pass in
`options.slots` is what parts see. To implement defaults plus overrides
yourself, merge before rendering; later objects win:

```ts
const defaults = {
  banner: '<p>default banner</p>',
  footer: '<p>(c) Example</p>',
};
const overrides = { banner: '<p>Sale!</p>' };

renderTemplate(page, {}, { slots: { ...defaults, ...overrides } });
```

In `renderMany`, slots are per job (`job.slots`); the batch-level options only
accept `onError`.

## 2. Error modes

`options.onError` is `'throw'` (the default) or `'collect'`.

- **A part throws or returns a non-string.**
  - `throw`: throws `RenderError`; later parts are traced as `skipped` and
    never run.
  - `collect`: the part is traced as `error` and contributes `''`; later parts
    still run; the result has `ok: false`.
- **`compose` throws or returns a non-string.**
  - `throw`: throws `RenderError` with `partId: 'compose'`.
  - `collect`: returns `ok: false`, `html: ''`, and
    `composeError: { name, message }`.
- **The template is invalid** (empty ids, duplicate part id, reserved
  `compose` part id, missing `compose`).
  - Both modes: throws `RenderError` with `partId: 'template'`. Validation
    always throws.

Notes:

- The default `'throw'` applies only when `onError` is `undefined`. Internally
  the code checks `onError === 'throw'`, so any other value behaves like
  `'collect'`. Stick to the two documented strings.
- In `collect` mode a failed part's HTML is `''`, so `compose` still runs and
  can produce partial HTML. Always check `result.ok` before using
  `result.html`.
- A slot error raised inside `compose` is a compose failure, not a part
  failure.

## 3. Inspecting traces

There is no `formatTrace` helper and no `RenderTrace` type in this package.
The trace is the `parts` array of `RenderResult` (or `error.trace` on a
`RenderError`), made of `PartTrace` rows:

```ts
interface PartTrace {
  id: string;
  status: 'ok' | 'empty' | 'error' | 'skipped';
  html: string;
  chars: number;
  ms: number;
  error?: { name: string; message: string };
}
```

The rows array, each row and each `error` object are frozen by `publish()`.

A small formatter you can copy:

```ts
import type { PartTrace } from '@llazyemail/render-template';

export function formatTrace(parts: readonly PartTrace[]): string {
  return parts
    .map((p) => {
      const detail = p.error
        ? ` ${p.error.name}: ${p.error.message}`
        : ` ${p.chars} chars, ${p.ms} ms`;
      return `[${p.status}] ${p.id}${detail}`;
    })
    .join('\n');
}
```

Lower-level trace helpers exported for wrappers: `okTrace(id, html, ms)`
(status `'empty'` when `html === ''`), `skippedTrace(id)`,
`describeError(value)` (non-`Error` throws get `name: 'Error'` and
`message: String(value)`), and `publish(trace)`.

### `RenderError`

```ts
class RenderError extends Error {
  readonly templateId: string;
  // Part id, slot id, "compose", or "template".
  readonly partId: string;
  // Frozen; [] for validation and slot errors.
  readonly trace: readonly PartTrace[];
}
```

- `name` is `'RenderError'`; `message` has the form
  `template "<id>" failed at part "<part>": <reason>` for part and compose
  failures.
- `cause` is the original thrown value for part and compose failures. It is
  absent (`'cause' in error === false`) for validation and slot errors.
- `error instanceof RenderError` and `error instanceof Error` are both true.
- `JSON.stringify(error)` includes only the enumerable own properties:
  `templateId`, `partId`, `trace` and `name`. `message`, `stack` and `cause`
  are not included, so log them explicitly:

```ts
function serializeError(error: RenderError) {
  return JSON.stringify({
    name: error.name,
    message: error.message,
    templateId: error.templateId,
    partId: error.partId,
    trace: error.trace,
    cause: error.cause instanceof Error ? error.cause.message : error.cause,
  });
}
```

## 4. Batching with `renderMany`

`renderMany(jobs, options?)` renders each `{ template, props?, slots? }` job
with `renderTemplate` and returns the results **in job order**. Missing
`props` become `{}`.

```ts
import { renderMany, type RenderJob } from '@llazyemail/render-template';

const jobs: RenderJob<Record<string, never>>[] = [
  { template: page },
  { template: page, slots: { banner: '' } },
];

const results = renderMany(jobs, { onError: 'collect' });
const failed = results
  .map((result, index) => ({ result, index }))
  .filter(({ result }) => !result.ok);
```

- **`collect`**: every job runs; failures show up as `ok: false` results at
  their original index.
- **`throw`** (default): the first failing job throws its `RenderError` and
  later jobs never run. Results for earlier jobs are lost because the call
  throws. Use `collect` for batches.
- **Isolation**: jobs share no state. A job's slots apply only to that job,
  and one job's failure does not change another job's HTML or trace.
- An empty batch returns `[]`.
