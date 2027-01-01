# Agent notes for render-template

`@llazyemail/render-template` is the low-level deterministic part/compose renderer. Parts return strings. The package is stateless. It is the foundation under `@llazyemail/template-runtime-display`.

## String-only contract

Every part `render` function must return a string (or null/undefined, which become `''`). Returning a Lit `TemplateResult`, a Promise, or any other non-string is an error. This is the most common source of problems when mixing this runtime with Lit SSR.

Consumers that author with Lit must convert the Lit result to a string *before* handing HTML to a part or to `compose`. Do not put Lit templates inside parts.

## Ecosystem

- This package owns the part execution, traces, and error modes (`throw` / `collect`).
- `@llazyemail/template-runtime-display` adds email shell fragments and re-exports the runtime helpers.
- `@llazyemail/generate-template` owns catalogs, payloads, and disk writes. Do not add generation logic here.

## Commands

```bash
npm install
npm run build
npm test
npm run test:coverage
npm run typecheck
```

Node >= 22 (`engines.node`). CI runs on Node **22 and 24** (`.github/workflows/build.yml`).

## Test and coverage rules

- `tsconfig` keeps `strict` and `noUncheckedIndexedAccess` on. Do not turn them off.
- Coverage thresholds live in `vitest.config.ts` (lines/functions/statements 95, branches 90). Do not lower them. Prefer adding tests over excluding source.
- Run `npm run test:coverage` before handing back changes under `src/`. CI (`build.yml`) runs the same command, so a drop under the thresholds fails the PR.

## Layout

See the **Layout** section in README.md for the tree. Public surface is `src/index.ts`; README documents every export (main API, slots, trace rows, lower-level helpers).

Do not add Lit as a dependency. Do not add I/O. Keep the package free of template catalogs.

## Release flow

- Publish to GitHub Packages via `.github/workflows/publish.yml` on a GitHub Release (or manual workflow_dispatch).
- Package name/scope stays `@llazyemail/render-template`.
- Versioning uses [Changesets](https://github.com/changesets/changesets) (same setup as `generate-template`): add a fragment with `npm run changeset` (or the **Add changeset** workflow) in the PR that changes the package. On push to `main`, `.github/workflows/changesets.yml` opens a **Version packages** PR; merging it publishes to GitHub Packages with `npx changeset publish`, pushes the `v<version>` tag, and creates the GitHub Release. See `.changeset/README.md`.

## Conventions

- Small, single-purpose PRs; open them as **draft** first.
- Commit trailer when working for the maintainer:
  `Co-authored-by: petroved <arthur.tkachenko.netweight@gmail.com>`
- Docs: extend or annotate outdated guidance; do not delete existing docs content.

## Published type declarations

Relative imports and re-exports in `src/` use explicit `.js` extensions (for example `./types.js` and `./api/index.js`). TypeScript preserves these paths in the published `dist/*.d.ts` files, so consumers can use both `moduleResolution: nodenext` and `moduleResolution: bundler`. Keep this convention when adding modules.

`test/nodenext-types.test.ts` emits fresh declarations into an isolated temporary consumer and runs `tsc --noEmit` with `skipLibCheck: false` under both resolution modes.
