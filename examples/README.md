# Examples

Small, self-contained scripts that show how to use `@llazyemail/render-template`.
They follow the same convention as [`sandbox/example.mjs`](../sandbox/example.mjs):
plain ES modules that import the built package from `../dist/index.js`,
so build first.

```sh
npm ci          # also builds dist/ via the prepare script
npm run build   # or rebuild after changing src/
```

| Example | Shows | Run |
| --- | --- | --- |
| [`01-basic-render.mjs`](./01-basic-render.mjs) | One template with two parts, its HTML and part trace | `node examples/01-basic-render.mjs` |
| [`02-render-many.mjs`](./02-render-many.mjs) | `renderMany` over three jobs with `onError: 'collect'` | `node examples/02-render-many.mjs` |
| [`03-error-modes.mjs`](./03-error-modes.mjs) | A failing part with `onError: 'throw'` vs `'collect'` | `node examples/03-error-modes.mjs` |
| [`04-dynamic-slots.mjs`](./04-dynamic-slots.mjs) | `defineTemplate`, `slot`/`hasSlot`, function and string slots, missing slot | `node examples/04-dynamic-slots.mjs` |

Run all of them:

```sh
for f in examples/*.mjs; do echo "== $f"; node "$f"; done
```

## Expected output

`01-basic-render.mjs`:

```text
ok: true
html: <h1>Hello, Ada</h1><p>Welcome aboard.</p>
part greeting: ok (19 chars)
part body: ok (22 chars)
```

`03-error-modes.mjs`:

```text
throw: RenderError at part bad
throw: message template "digest" failed at part "bad": boom
throw: trace ok=ok, bad=error, later=skipped
collect: ok false
collect: html AC
collect: trace ok=ok, bad=error, later=ok
```

## Smoke test

[`test/examples.test.ts`](../test/examples.test.ts) runs every `examples/*.mjs`
file with `node` and checks that it exits cleanly and prints the expected output,
so a change in `src/` that breaks an example fails `npm test`. The test builds
`dist/` first when it is missing.

These files are for the repository only: `files` in `package.json` lists
`dist`, `README.md` and `LICENSE`, so `examples/` is not included in the
published package.
