# Changesets

This repo uses [Changesets](https://github.com/changesets/changesets) for versioning and publishing.

- Config: `config.json`. One public package, `@llazyemail/render-template`, published to GitHub Packages.
- Add a fragment for every user-facing change: `npm run changeset` (or the **Add changeset** GitHub Action).
- On push to `main`, `changesets.yml` opens or updates a **Version packages** PR while fragments are pending. That PR bumps `package.json`, the lockfile, and `CHANGELOG.md`.
- When the Version packages PR merges (no fragments left), the same workflow runs `npx changeset publish`, which publishes the new version to GitHub Packages with the built-in `GITHUB_TOKEN`, pushes the `v<version>` tag, and creates the GitHub Release from `CHANGELOG.md`.
- Releases created by `GITHUB_TOKEN` do not fire `release: published`, so `publish.yml` does not run again for them. `publish.yml` still handles GitHub Releases published by hand and manual runs.
