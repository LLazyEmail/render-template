# Next-cycle execution plan

Snapshot: 2026-12-29, based on `main` at `5faa044`. This is a plan only; nothing
below has been released or changed by this document. Recheck open PRs and issues
before starting each item.

## Two-minute summary

1. **Milestone 1 — release 0.3.1.** Add auto-rebase, harden the release
   workflows, then add a real patch changeset. The only changeset on `main` is
   empty, so no release is queued today.
2. **Milestone 2 — close out issues.** Record the current helper exports (#48),
   decide on the xAI review workflow (#45 and #27), and enforce a few CI and
   agent rules.
3. **Milestone 3 — align the core pipeline.** Add shared slot and diagnostic
   fixtures, then check them against `generate-template` and
   `template-runtime-display`.

Arthur's decisions are in [Open decisions for Arthur](#3-open-decisions-for-arthur).

## 1. Current state snapshot

### Release and unreleased work

- `@llazyemail/render-template@0.3.0` was released on 2026-10-08 (tag `0.3.0`).
  It is still the latest GitHub Release and the latest version on GitHub
  Packages. The package has no runtime dependencies.
- `0.3.0..main` contains 67 commits (42 excluding merges). Only one runtime
  source change is included: `8ebd5a4` (#54) changed the `rendered` map in
  `src/api/render.ts` to `Object.create(null)`. A part whose id is `__proto__`
  now passes its HTML to `compose` instead of losing it. Regression tests are in
  `test/render-edge-cases.test.ts`.
- Docs and tests added since then:
  - `docs/architecture.md` and `test/render-edge-cases.test.ts` (#54).
  - `docs/slots-and-diagnostics.md` and `test/diagnostics-and-slots.test.ts` (#55).
  - `test/helpers.test.ts` and README helper examples (#52).
  - `examples/` (four runnable examples) and `test/examples.test.ts` (#53).
  - `AGENTS.md`, `CLAUDE.md`, `sandbox/example.mjs`, and
    `.github/workflows/sandbox.yml`.
  - Coverage thresholds enforced in `.github/workflows/build.yml` (#42):
    `vitest.config.ts` requires 95% lines, functions, and statements, and 90%
    branches.
- The rest is Renovate maintenance: dev dependencies, lockfile updates, and
  pinning `LLazyEmail/email-template-workflows` in `sandbox.yml`.
- #58 added Changesets on 2026-12-28. The only fragment,
  `.changeset/tender-friends-guess.md`, is empty (`{}`). The
  **Version packages** run on `main` logged
  `All changesets are empty. Not creating PR`.

### Release workflows

| Repo | Current behavior |
| --- | --- |
| `render-template` | `.github/workflows/changesets.yml` opens a **Version packages** PR and, after it merges, runs `npx changeset publish`. This matches `generate-template`, but it has not yet published a release here. `.github/workflows/publish.yml` remains for hand-published GitHub Releases and manual runs. |
| `generate-template` 1.9.2 | Its `.github/workflows/changesets.yml` also runs `npx changeset publish` and creates the GitHub Release. Latest tag: `v1.9.2`. |
| `template-runtime-display` 1.3.0 | Its `.github/workflows/changesets.yml` tags the release and dispatches `publish.yml` with `--ref "v${version}"`. Version 1.3.0 is published to GitHub Packages. |

Details to check before the first automated release:

- Existing `render-template` tags have no `v` prefix (`0.3.0` and earlier).
  `.changeset/README.md` says new releases use `v<version>`.
- `publish.yml` rewrites the package version from the release tag
  (`npm version "${GITHUB_REF_NAME#v}" ...`) without checking that it matches
  `package.json`.
- The manual `dry-run` input of `publish.yml` defaults to `false`, so a manual
  run publishes unless the box is checked. `publish.yml` also has no
  concurrency group.
- The last `publish.yml` run was the successful `0.3.0` release.
- `changesets.yml` only runs on push to `main`; it has no `workflow_dispatch`.

### Open issues and PRs

- [#48](https://github.com/LLazyEmail/render-template/issues/48) — saved analysis
  of helper exports. It says nine helpers are internal. That is outdated: both
  `0.3.0` and current `src/index.ts` export `finish`, `createContext`,
  `assertTemplate`, `normalizeHtml`, `okTrace`, `skippedTrace`,
  `describeError`, and `publish`. Only `assertPart` remains private, in
  `src/helpers/validation.ts`. The paths listed in the issue (for example
  `src/renderTemplate.ts`) are also old.
- [#45](https://github.com/LLazyEmail/render-template/issues/45) — asks for an
  `XAI_API_KEY` repository secret for #27.
- [#27](https://github.com/LLazyEmail/render-template/pull/27) — draft PR
  `ci: add xAI code review workflow`, last updated 2026-11-06. It adds
  `.github/workflows/xai-code-review.yml` using
  `tarmojussila/xai-code-review` pinned to v0.1.1. It skips drafts, bot PRs, and
  forks. Its branch is 26 commits behind `main`. Because this repo opens PRs as
  drafts by default, the review would only run after a PR is marked ready.
- [#4](https://github.com/LLazyEmail/render-template/issues/4) — Renovate
  Dependency Dashboard. Waiting for schedule: `actions/setup-node` v7.2.0,
  `typescript` 7.1.2, and lock file maintenance. Leave this dashboard open; it
  is maintained by Renovate.

### Downstream consumer and pipeline

- `@llazyemail/template-runtime-display@1.3.0` depends on
  `@llazyemail/render-template@^0.3.0`; its `package-lock.json` still resolves
  `0.3.0`. The range accepts 0.3.1, but existing lockfiles keep 0.3.0 until
  updated. A 0.4.0 release would not be picked up by that range.
- In `template-runtime-display`, `src/runtime/render.ts` imports
  `assertTemplate`, `renderMany`, and `renderTemplate` from this package.
  The duplicated `src/runtime/helpers.ts` mentioned in #48 no longer exists
  there. However, `src/runtime/api.ts` still implements its own `slot` and
  `hasSlot`. Invalid slots throw `DisplayError` (`slot_type`, `slot_return`)
  there, whereas this package's `src/helpers/slot.ts` throws `RenderError`.
- `@llazyemail/generate-template@1.9.2` does not depend directly on this
  package. Consumers inject a `TemplateRenderer` into a catalog entry and pass
  it to `createGenerator` (`src/create-generator.ts`,
  `src/engine/types.ts`). `invokeRenderer` in `src/engine/in-process.ts`
  requires the renderer to return a string.

## 2. Prioritized execution milestones

Merge in the order listed. Each item is one small PR unless marked as a manual
step. Open every PR as a draft, and put `Merge after #N` at the top of any
dependent PR. Before opening each PR, recheck open PRs for file overlap.

Files marked **(new)** do not exist yet; the names are proposals.

Full local verification, matching `.github/workflows/build.yml` and
`.github/workflows/sandbox.yml`:

```bash
npm ci && npm run typecheck && npm run test:coverage && npm run build && npm run sandbox
```

This repo has no lint or format script. Workflow PRs can additionally run:

```bash
python3 -c 'import glob,yaml; [yaml.safe_load(open(f)) for f in glob.glob(".github/workflows/*.yml")]'
```

### Milestone 1: Cut the 0.3.1 release

#### 1.1 Add auto-rebase

- **Target files:** `.github/workflows/auto-rebase-prs.yml` **(new)**,
  `README.md` (CI / GitHub Actions section), `AGENTS.md`.
- **Change:** Copy the caller from `template-runtime-display`'s
  `.github/workflows/auto-rebase-prs.yml`. Call
  `LLazyEmail/pr-rebase/.github/workflows/reusable-auto-rebase.yml` pinned to
  `d21107a8e832694916967900df1aedb041fa0e50` (`v1.0.0`). Run on push to
  `main`, every 6 hours, and `workflow_dispatch` with `pr-numbers` and
  `rebase-conflicts`. Keep `rebase-conflicts` off by default, and enable
  conflict reporting, delegated bot rebases, and failing-check reporting.
- **Acceptance criteria:** Behind PRs are updated without force-pushing;
  up-to-date PRs are left alone; conflicts are labeled `has-conflicts`. The
  README annotation corrects the current sentence "There are no scheduled jobs
  or report issues in this repo."
- **Local verification:**
  `python3 -c 'import yaml; yaml.safe_load(open(".github/workflows/auto-rebase-prs.yml"))' && npm run typecheck && npm test`
- **Risk:** Low. The workflow changes PR branches, not package code.
- **Review focus:** Pinned SHA and permissions. Branches updated with
  `GITHUB_TOKEN` do not re-trigger PR CI; the optional `AUTO_REBASE_TOKEN`
  secret fixes that.

#### 1.2 Verify and harden the release workflows

- **Target files:** `.github/workflows/publish.yml`,
  `.github/workflows/changesets.yml`, `.changeset/README.md`, `AGENTS.md`,
  `README.md` (Releasing section).
- **Change:** Keep the `generate-template` model: merging **Version packages**
  publishes directly through `npx changeset publish`. Do not add a second
  automatic publish path. In `publish.yml`, fail if a release tag does not
  match the version in `package.json`, default manual runs to dry-run, and add
  a non-cancelling concurrency group. Add `workflow_dispatch` to
  `changesets.yml` only if a manual retry is needed, and document it.
- **Acceptance criteria:** `npm pack --dry-run` lists only `dist/`,
  `package.json`, `README.md`, and `LICENSE`. A manual run of
  **Publish to GitHub Packages** with `dry-run` enabled succeeds and publishes
  nothing. The PR description records the expected tag `v0.3.1` and confirms
  that the workflow uses `https://npm.pkg.github.com`.
- **Local verification:**
  `npm ci && npm run typecheck && npm run test:coverage && npm run build && npm pack --dry-run`
- **Risk:** Medium, because these workflows publish packages. No `src/` changes.
- **Review focus:** Tag validation, the dry-run default, and confirmation that
  only one workflow publishes each version. If this PR seems unnecessary, it
  can be skipped after a read-only audit; 1.3 still unblocks the release.

#### 1.3 Add the 0.3.1 patch changeset

- **Target files:** `.changeset/fix-proto-part-id.md` **(new)**.
- **Change:** Add a `patch` changeset for `@llazyemail/render-template`
  describing the `__proto__` part-id fix in `src/api/render.ts`. The existing
  empty changeset can stay; Changesets consumes pending fragments when it
  versions.
- **Acceptance criteria:** Running `npm run version-packages` in a disposable
  local copy produces version `0.3.1` and a `CHANGELOG.md` entry for the fix.
  Do not commit those generated files; the **Version packages** PR creates them.
- **Local verification:**
  `npx vitest run test/render-edge-cases.test.ts && npm run typecheck && npm run test:coverage`
- **Risk:** Low until the following release PR is merged.
- **Review focus:** The bump is `patch`, and the changelog text is accurate.

#### 1.4 Merge the generated Version packages PR

- **Target files:** `package.json`, `package-lock.json`, `CHANGELOG.md`
  **(new)**, and the consumed `.changeset/` fragments, all generated by
  `.github/workflows/changesets.yml`.
- **Acceptance criteria:** The PR bumps `0.3.0` to `0.3.1`. After Arthur merges
  it, GitHub Packages contains `@llazyemail/render-template@0.3.1`, and the
  GitHub Release exists under `v0.3.1`.
- **Local verification:** On the version PR branch:
  `npm ci && npm run typecheck && npm run test:coverage && npm run build && npm run sandbox`
- **Risk:** Medium. A published version cannot be republished; a bad release
  needs a new patch.
- **Review focus:** Version, changelog, and the post-merge workflow log. The
  version PR is created with `GITHUB_TOKEN`, so check whether its CI ran; if
  not, close and reopen it or otherwise trigger CI before merging.
- **Recovery:** If publishing fails, fix the cause and rerun the workflow. Use
  `publish.yml` on the release tag only after confirming that 0.3.1 is absent
  from GitHub Packages.

#### 1.5 Update the downstream consumer

- **Target files (in `LLazyEmail/template-runtime-display`):**
  `package-lock.json`, `package.json` if the declared range is raised to
  `^0.3.1`, and a new patch fragment under `.changeset/`.
- **Acceptance criteria:** The lockfile resolves
  `@llazyemail/render-template` to `0.3.1`, and the consumer's tests pass.
- **Local verification:** In `template-runtime-display`:
  `npm ci && npm run check && npm run test:coverage`
- **Risk:** Low.
- **Review focus:** Lockfile diff is limited to the intended update. This PR
  lives in the consumer repo and depends on 1.4.

### Milestone 2: Resolve open issues and tighten rules

#### 2.1 Record the current helper export status (#48)

- **Target files:** `docs/architecture.md` (Public API section),
  `test/helpers.test.ts`.
- **Change:** Add a dated note listing where each helper from #48 lives now.
  `test/helpers.test.ts` already checks the exported functions; extend it to
  assert that `assertPart` is not exported and that the built ESM and CommonJS
  entry points expose the same runtime exports.
- **Acceptance criteria:** The doc matches `src/index.ts` and notes that
  `template-runtime-display@1.3.0` no longer has `src/runtime/helpers.ts`.
  After merging, add a comment to #48 linking the PR and close the issue,
  keeping the original analysis as history.
- **Local verification:**
  `npm run build && npx vitest run test/helpers.test.ts && npm run typecheck`
- **Risk:** Low.
- **Review focus:** No public export is added or removed.

#### 2.2 Decide the xAI review workflow (#45, #27)

- **Target files:** Existing PR #27, which adds
  `.github/workflows/xai-code-review.yml`. If adopted, add a short note to
  `AGENTS.md` in the same PR or in 2.3.
- **If yes:** Update #27 with the auto-rebase workflow from 1.1. Arthur adds the
  `XAI_API_KEY` repository secret himself; never commit or paste the key.
  Confirm the pinned action still exists, then mark #27 ready.
- **If no:** Close #27 and #45 with a comment recording the decision. No new PR
  is needed; the branch can be kept for recovery.
- **Acceptance criteria:** Either one ready, non-bot PR receives an xAI review
  and #45 is closed, or both #27 and #45 are closed as not planned.
- **Local verification:** On the #27 branch:
  `python3 -c 'import yaml; yaml.safe_load(open(".github/workflows/xai-code-review.yml"))' && npm ci && npm run typecheck && npm test`
- **Risk:** Low to medium. Enabling it sends PR diffs to an external service and
  uses xAI credits.
- **Review focus:** Permissions, skipped PR types, and secret handling.

#### 2.3 Tighten AGENTS.md

- **Target files:** `AGENTS.md`.
- **Change:** Extend the existing guide with rules learned from recent CI
  failures in neighboring repos:
  - Every user-facing change under `src/` includes a non-empty changeset with
    valid YAML (`'@llazyemail/render-template': patch`, using a colon).
  - Copy action SHAs from existing workflows on `main` or verify them against
    the upstream release.
  - Release tags are `v<version>`; never hand-edit the version in
    `package.json`.
  - Check all open PRs for overlapping files before starting.
  - Every PR description includes a short "how it was built" note: files
    changed, risk, verification, and what to review.
  - Use auto-rebase first when a branch is behind; ask before force-pushing.
  - Run the full local verification command before handing back work.
- **Acceptance criteria:** Existing guidance remains, including the string-only
  contract and the ban on Lit, I/O, and template catalogs. `CLAUDE.md` already
  points to `AGENTS.md`.
- **Local verification:** `npm run typecheck && npm test && git diff --check`
- **Risk:** Low.
- **Review focus:** Rules are short and consistent with the workflows.

#### 2.4 Enforce changeset and workflow checks in CI

- **Target files:** `scripts/check-repo-rules.mjs` **(new)**,
  `test/repo-rules.test.ts` **(new)**, `package.json` (add a `check:rules`
  script), `.github/workflows/build.yml`, `README.md`.
- **Change:** Add a small check that parses every pending `.changeset/*.md`,
  rejects invalid frontmatter, and fails a PR that changes `src/` without a
  changeset. Exempt the generated **Version packages** branch. Also check that
  workflow `uses:` references are pinned to full commit SHAs. Run it once in
  `build.yml`.
- **Acceptance criteria:** Tests cover valid, empty, and malformed changesets
  (including a comma instead of a colon) and an unpinned action. Current
  `main` passes. Coverage thresholds in `vitest.config.ts` stay unchanged.
- **Local verification:**
  `npm run check:rules && npm run typecheck && npm run test:coverage && npm run build`
- **Risk:** Low to medium. A too-strict check could block unrelated PRs.
- **Review focus:** Exemptions for docs-only, Renovate, and version PRs.

#### 2.5 Review pending Renovate updates (#4)

- **Target files:** Renovate-created PRs for `.github/workflows/build.yml`,
  `.github/workflows/changesets.yml`, `.github/workflows/publish.yml`, and
  `package-lock.json`.
- **Change:** Let Renovate create the updates listed in #4 on its Monday
  schedule, after 0.3.1 is out. `renovate.json` keeps major updates manual.
- **Acceptance criteria:** Each update passes CI or is closed with a reason.
  Leave #4 open.
- **Local verification:**
  `npm ci && npm run typecheck && npm run test:coverage && npm run build`
- **Risk:** Low.
- **Review focus:** TypeScript and action updates; avoid merging these while
  the 0.3.1 release is in progress.

### Milestone 3: Core pipeline contract alignment

#### 3.1 Add shared slot and diagnostic fixtures

- **Target files:** `test/fixtures/pipeline-contract.json` **(new)**,
  `test/pipeline-contract.test.ts` **(new)**, `docs/slots-and-diagnostics.md`.
- **Change:** Define JSON fixtures with a format version and named cases. JSON
  cannot store functions, so use a small set of named behaviors that each test
  runner maps to functions. Cover:
  - Static, missing, and empty-string slots; `hasSlot` versus `slot`.
  - Function slots returning a string, `null`, or an invalid value.
  - A part id and a slot named `__proto__`.
  - Part failures in `throw` and `collect` modes, including trace statuses
    `ok`, `empty`, `error`, and `skipped`.
  - Compose failures and `composeError`.
  - `renderMany` with per-job slots.
- **Acceptance criteria:** The fixtures run against `renderTemplate`,
  `renderMany`, `slot`, and `hasSlot`. Comparisons ignore `PartTrace.ms`.
  The doc describes the fixture format. No runtime code changes.
- **Local verification:**
  `npx vitest run test/pipeline-contract.test.ts && npm run typecheck && npm run test:coverage`
- **Risk:** Low.
- **Review focus:** The fixture format is simple enough to copy into the other
  two repos.

#### 3.2 Add a downstream compatibility workflow

- **Target files:** `scripts/check-pipeline-compat.mjs` **(new)**,
  `.github/workflows/pipeline-compat.yml` **(new)**, `package.json` (add a
  `test:compat` script), `README.md`.
- **Change:** Build this package and pack it with `npm pack`. In a temporary
  directory, check out pinned releases of `generate-template` (`v1.9.2`) and
  `template-runtime-display` (`v1.3.0`), build them, and run the fixtures from
  3.1 against all three:
  - `generate-template`: pass a `TemplateRenderer` in
    `TemplateCatalogEntry.render` to `createGenerator`, then call
    `TemplateGenerator.render` and `run`. Successful output must equal the
    renderer's HTML. A thrown `RenderError` must prevent
    `TemplateGenerator.write` from writing a file. Record how collected
    failures (`ok: false`) are handled by the adapter; the adapter should throw
    rather than return partial HTML.
  - `template-runtime-display`: install the packed candidate in place of its
    `@llazyemail/render-template` dependency and run its tests. Compare HTML
    and trace statuses, and check `explain` and `traceJson`. Record the known
    difference between `RenderError` and `DisplayError` for invalid slots as
    an expected difference instead of changing either package.
- **Start mode:** `workflow_dispatch` plus a non-blocking pull request job.
  Make it required only after it is stable. Use read-only `contents` and
  `packages` permissions, and configure GitHub Packages for the `@llazyemail`
  scope as `template-runtime-display/.github/workflows/ci.yml` does.
- **Acceptance criteria:** The local script and the workflow pass with the
  candidate package. Normal `npm test` still works without checking out other
  repos. The published package gains no dependencies, and `src/` gains no I/O.
- **Local verification:** `npm run build && npm run test:compat`
- **Risk:** Medium. Cross-repo checkouts and package authentication can make CI
  flaky.
- **Review focus:** Pinned refs, permissions, and whether fork PRs fail safely
  when package credentials are unavailable.

#### 3.3 Copy the fixtures into the consumer and generator repos

This is two separate PRs, one per repository, because they merge independently.

- **Target files (in `LLazyEmail/template-runtime-display`):**
  `test/fixtures/pipeline-contract.json` **(new)**,
  `test/pipeline-contract.test.ts` **(new)**, `docs/cli-and-pipeline.md`.
- **Target files (in `LLazyEmail/generate-template`):**
  `tests/fixtures/pipeline-contract.json` **(new)**,
  `tests/pipeline-contract.test.ts` **(new)**, `docs/architecture.md`.
- **Change:** Copy the fixture file and record the source `render-template`
  commit in each copy's documentation. Run the same cases through each
  package's public API.
- **Acceptance criteria:** Both repos pass their own CI. The compatibility
  workflow from 3.2 compares the copies with the source file and reports drift.
- **Local verification:** In `template-runtime-display`:
  `npm run check`. In `generate-template`:
  `npm run typecheck && npm run lint && npx vitest run tests/pipeline-contract.test.ts`
- **Risk:** Low.
- **Review focus:** Copies are identical, and expected error differences are
  documented.

#### 3.4 Document the end-to-end pipeline contract

- **Target files:** `docs/pipeline-contract.md` **(new)**, `README.md`
  (Related packages section).
- **Change:** Describe the flow: `generate-template` loads a payload and calls
  an injected renderer; `render-template` renders parts and slots;
  `template-runtime-display` adds email shells and diagnostics. Note that both
  `generate-template` and this package export different types named
  `RenderOptions` and `RenderContext`. Link the fixtures and the compatibility
  workflow.
- **Acceptance criteria:** Every referenced file and export exists, and any
  mismatch found in 3.2 or 3.3 is either fixed in a separate PR or listed as a
  known difference.
- **Local verification:** `npm run typecheck && npm test && git diff --check`
- **Risk:** Low.
- **Review focus:** Accuracy of the cross-package description.

## 3. Open decisions for Arthur

1. **Release 0.3.1 now** with the `__proto__` fix, keeping the
   `generate-template` release flow that publishes directly from
   `changesets.yml`? Recommended: yes.
2. **Add auto-rebase** through `LLazyEmail/pr-rebase`, and provide an
   `AUTO_REBASE_TOKEN` so updated branches re-run CI? Recommended: yes to
   auto-rebase; the token is optional.
3. **Close #48** after 2.1 documents the current helper exports? Recommended:
   yes.
4. **Enable the xAI review workflow** by adding `XAI_API_KEY` and merging #27?
   If no, close #27 and #45.
5. **Keep the two slot error types** (`RenderError` here and `DisplayError` in
   `template-runtime-display`) and test them as a documented difference?
   Recommended: yes, to avoid a breaking change.
