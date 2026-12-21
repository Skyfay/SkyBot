# SkyBot

The shared release flow of the Skyfay repositories: one way to label pull requests, write release notes, set versions and publish releases with their Docker images. Every repository calls the reusable workflows of this repository and keeps only a small configuration of its own.

- [`release-tool/`](release-tool): release notes, versions and pull request checks (TypeScript, Node 24, no runtime dependencies).
- [`.github/workflows/`](.github/workflows): the reusable workflows `pr-check.yml`, `release.yml` and `image-pr-build.yml`.

## The flow

1. **Every pull request** into `dev` gets exactly one changelog label and a title that can stand in the release notes. The `pr-check` workflow refuses it otherwise.
2. **Preparing a release** on `dev`: `pnpm release:preview` prints the next version, the title and the notes; `pnpm release:prepare` writes the version into the version files. Commit that to `dev`.
3. **The release pull request** (`dev` → `main`) is titled `Release - <subtitle>` to choose the release title, or just `Release` for the automatic one. Nobody types the version: it comes from the version files. Its check fails while the version is not above the last tag.
4. **Merging it** runs `release.yml` on `main`: notes and title from the pull requests merged since the last tag, images built and smoke-tested per platform, pushed and tagged, and only then the GitHub release with its tag. If a step fails, nothing is published; fix the cause and re-run the failed jobs.

GitHub Releases are the only changelog. No file in the repository holds release notes; a documentation site that shows a changelog loads the releases from the GitHub API in the browser.

## Pull requests

### Labels

Each pull request gets exactly one label. All of them start with `changelog: `, so labels for issues never count.

| Label | Section in the notes | Version step |
| :--- | :--- | :--- |
| `changelog: breaking` | ⚠️ Breaking Changes | minor |
| `changelog: security` | 🔒 Security | patch |
| `changelog: feature` | ✨ Features | minor |
| `changelog: improvement` | 🚀 Improvements | minor |
| `changelog: fix` | 🐛 Bug Fixes | patch |
| `changelog: performance` | ⚡ Performance | patch |
| `changelog: translations` | 🌐 Translations | patch |
| `changelog: docs` | 📝 Documentation | patch |
| `changelog: internal` | not listed | none |

- A repository can add categories (SkyLearn has `changelog: content` and `changelog: design`), see the configuration below.
- `changelog: internal` is for CI, tests, refactoring, dependency updates and follow-ups to unreleased work. Pull requests of bots (Dependabot, Renovate) without a label count as internal.
- With two labels, the first one in the order of the table wins. A pull request merged without a label lands under *Other Changes* and counts as a patch.
- The largest step of the listed pull requests sets the next version. **A breaking change is a minor step:** a major version is only ever chosen by hand.

### Dependency updates

Dependency updates are `changelog: internal` with the scope `deps` and stay out of the release notes. Pull requests of Dependabot and other bots count as internal without a label, so they pass the check as they are; a repository can also give them the label in `.github/dependabot.yml` (`labels: ["changelog: internal"]`). Two exceptions:

- An update that fixes a security vulnerability gets `changelog: security`, a user-facing scope and the advisory in the title, like `self-hosting: Update sharp to fix CVE-2026-1234`.
- An update operators notice (a new Node version in the Docker image, a raised minimum version of a database or runtime) gets `changelog: improvement`, or `changelog: breaking` with a `## Breaking changes` section when operators must act.

### Title

The title is the line in the release notes, written for the people who use the software. In a repository with scopes it starts with one: `learning: Show the due forecast` becomes `- **learning**: Show the due forecast`, and the lines of a section are grouped by scope. The check refuses a missing or unknown scope, an internal scope (`ci`, `tests`, `release`, `deps`, `repo`, `refactor`) without `changelog: internal`, a lower-case text, a tag in brackets and a full stop at the end. There is no length limit. Without scopes it refuses a type prefix like `feat:`.

### Sections of the description

```markdown
## Changelog

- Show the gems of a topic on its page
- account: Keep the theme with the account

## Breaking changes

Rename `SKYAUTH_CLIENT_SECRET` to `OIDC_CLIENT_SECRET_SKYAUTH` before you deploy.

Fixes #88
Reported-by: @someone
Advisory: GHSA-xxxx-xxxx-xxxx
```

- `## Changelog` replaces the title with its bullets, for a different wording or several lines. A bullet may start with its own scope.
- `## Breaking changes` (also `## Before updating` or `## Upgrade notes`) is required with `changelog: breaking`. Its text goes on top of the release as `> ⚠️ **Breaking:** …`; the same section on another pull request appears as `> ⚠️ **Before updating:** …`.
- `Fixes #N` links the issue in the line. `Reported-by: @login` thanks the reporter.
- `Advisory: GHSA-xxxx-xxxx-xxxx` (one or more ids) links the repository's security advisory in the line and thanks everyone it credits, like `Reported-by`. The credits are read when the release is published. A published advisory is readable with the workflow token; a draft only with a token that may read security advisories, passed as the `advisory-token` secret of `release.yml` (a GitHub App with *Repository security advisories: read*). Without one the link stays, the run summary warns, and a `Reported-by` line in the pull request gives the thanks instead. The author, commit authors and `Co-authored-by` co-authors are thanked too, except the repository owner, the `maintainers` of the configuration and bots.

A line ends with the issue it closes, then the thanks with the pull request: `- **self-hosting**: Cap the storage ([#88](…)) Thanks @MicLieg ([#118](…))`. A line with neither links its pull request.

## Versions and titles

- `pnpm release:prepare` (or `auto`) takes the step the labels ask for. `patch`, `minor`, `major` or an exact version like `2.0.0` overrule it.
- `--beta` makes it the next prerelease of that version, `X.Y.Z-beta.N`, counted from the existing tags (only when `prerelease` is on). A prerelease is marked as such on GitHub, its notes list the pull requests since the tag before it, and its images get `:vX.Y.Z-beta.N` and `:beta`, never `:latest` or `:vX`.
- The release title is `vX.Y.Z - <subtitle>`. The version always comes from the version files. The subtitle comes from the title of the merged release pull request: `Release - Device pairing, instant branding` (also `Release: …` or `Release …`). A version in that title is optional (`Release v1.4.0 - …`); when there is one, it must match the version files or the check fails. A title that names no subtitle (`Release`, or one that does not start with `Release`, like `Dev`) takes the automatic subtitle: the feature titles of the release without their scope, only those of at most 40 characters (longer ones are skipped, never cut), at most three and at most 60 characters in all, with "and more" when some are left out. The same pull requests always give the same title. Without a short enough feature title the release is titled `vX.Y.Z` alone. `pnpm release:preview` prints the automatic title.
- The first release of a repository (no tag yet) takes the overview from the file `initialRelease` names, when there is one.

## Using it in a repository

### Configuration: `.github/release.json`

Every key is optional; the shared defaults are in [`release-tool/defaults.json`](release-tool/defaults.json).

```json
{
  "extraCategories": [
    { "id": "content", "title": "📚 Content", "bump": "minor", "color": "0e8a16", "description": "new or changed learning content", "after": "improvement" }
  ],
  "scopes": [{ "id": "learning", "description": "learning sessions" }],
  "internalScopes": [],
  "maintainers": ["Skyfay"],
  "versionFiles": ["package.json", { "path": "src/version.go", "pattern": "Version = \"([^\"]+)\"" }],
  "prerelease": true,
  "docker": { "images": ["skyfay/myapp"], "platforms": ["linux/amd64", "linux/arm64"] },
  "initialRelease": ".github/initial-release.md"
}
```

| Key | Meaning |
| :--- | :--- |
| `extraCategories` | Categories of this repository, each placed `after` a category id (or at the end). |
| `scopes` | The scopes a title starts with, in the order the notes group them. Without any, titles need no scope. |
| `internalScopes` | Added to the shared internal scopes. |
| `maintainers` | GitHub logins never thanked, besides the repository owner. |
| `versionFiles` | The files that carry the version; the first one is read. A plain path replaces the first `"version": "…"`, a `pattern` its first capture group. |
| `prerelease` | Whether `X.Y.Z-beta.N` releases are allowed. |
| `docker` | The images and platforms named in the 🐳 Docker section of the notes; `null` for none. |
| `initialRelease` | The notes of the first release. |
| `releaseBranch`, `devBranch` | `main` and `dev` unless set. |
| `subtitle` | `{ "features": 3, "maxLength": 60, "titleLength": 40 }`: how the automatic subtitle is built. |
| `categories` | Replaces the shared categories completely. Rarely needed. |

Create the labels once with `node <SkyBot>/release-tool/src/cli.ts labels` in the repository (needs `gh`).

### Workflows

Pin the reusable workflows to a tag or commit, and give `tool-ref` the same ref, so the tool matches the workflow (it defaults to `v1`).

```yaml
# .github/workflows/changelog.yml
name: Changelog
on:
  pull_request:
    types: [opened, reopened, edited, labeled, unlabeled, synchronize, ready_for_review]
permissions:
  contents: read
  pull-requests: read
jobs:
  changelog:
    name: Changelog
    uses: Skyfay/SkyBot/.github/workflows/pr-check.yml@v1
```

**The release runs the repository's own checks first.** Every repository calls its own check workflows (lint, types, tests, build, end-to-end tests) as jobs of its release workflow, and the SkyBot release job `needs` them. So every release is checked again on exactly the commit that is released, and no image is built and no release is published unless the checks pass. The check workflows get `workflow_call` as an extra trigger for this. End-to-end tests then need no run of their own after a push to `main`.

```yaml
# .github/workflows/release.yml
name: Release
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      dry-run: { type: boolean, default: true }
      tag: { type: string, default: "" }
permissions:
  contents: write
  packages: write
  pull-requests: read
jobs:
  # The repository's own checks, on the commit that is released (each workflow has `on: workflow_call`).
  validate:
    name: Validate
    permissions:
      contents: read
    uses: ./.github/workflows/validate.yml
  e2e:
    name: E2E
    permissions:
      contents: read
    uses: ./.github/workflows/e2e.yml

  release:
    name: Release
    needs: [validate, e2e]
    uses: Skyfay/SkyBot/.github/workflows/release.yml@v1
    with:
      images: '[{"name": "myapp", "health": "/api/health", "port": 3000, "env": {"APP_URL": "http://localhost:3000"}, "random-env": ["SECRET"]}]'
      dockerhub-username: ${{ vars.DOCKERHUB_USERNAME }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
      tag: ${{ inputs.tag }}
    secrets:
      dockerhub-token: ${{ secrets.DOCKERHUB_TOKEN }}
```

```yaml
# In a workflow on pull requests into main
jobs:
  image:
    name: Image
    uses: Skyfay/SkyBot/.github/workflows/image-pr-build.yml@v1
    with:
      images: '[{"name": "myapp", "health": "/api/health", "port": 3000}]'
```

**`release.yml` inputs:** `images` (below; `[]` for none), `platforms` (JSON list, default amd64 and arm64, each on a native runner), `dockerhub-username` (empty: GHCR only), `dockerhub-namespace` (default the owner in lower case), `dockerhub-readme` (default `README.md`, empty for none; not for prereleases), `assets-artifact` (an artifact of the same run whose files are attached to the release), `environment` (a GitHub environment to wait for before anything is pushed), `dry-run` (build and smoke-test, push and publish nothing; the notes, title and Docker tags land in the run summary and the `release` artifact), `tag` (with `dry-run`: the notes of a published tag again, to compare), `tool-ref`. Secrets: `dockerhub-token`, `advisory-token` (optional, see the advisory line above). Secrets are passed explicitly, never with `secrets: inherit`.

**An image** is an object with `name` (the repository on GHCR, `ghcr.io/<owner>/<name>`, and on Docker Hub), `context` (default `.`), `dockerfile`, `build-args` (lines `KEY=value`; `VERSION=<tag>` is always passed), `description` and `license` (OCI labels), and its smoke test: `health` (a path on `port`, default 3000, or a full URL; must answer within `timeout` seconds, default 60) with `env` (variables) and `random-env` (names set to random values), or `smoke` (a shell command that tests `$IMAGE_REF` itself). `readme` overrides `dockerhub-readme` for the image.

**Check names.** GitHub names a job of a reusable workflow `<caller job name> / <job name>`. With the caller job names above: `Changelog / Label and title`, `Image / Images`, `Image / Build (amd64)`, `Image / Build (arm64)` (with several images `Build (<name>, amd64)`), and in the release `Release / Prepare`, `Release / Build (amd64)`, `Release / Create Manifests`, `Release / Publish Release`. Use these names in branch rulesets.

### Local commands

The tool runs in the repository being released (its working directory) and needs `gh` logged in for the pull requests. A repository runs it through a small script that checks out SkyBot at the ref its release workflow names (SkyLearn: `scripts/release.mjs`), with `release:preview` as `prepare` and `release:prepare` as `prepare --write`.

```bash
node release-tool/src/cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write]
node release-tool/src/cli.ts release-info [--dry-run] [--tag vX.Y.Z] [--out .release]
node release-tool/src/cli.ts check-pr
node release-tool/src/cli.ts labels
```

## For AI agents working in a repository that uses SkyBot

- Open every pull request into `dev` with exactly one `changelog: …` label and a title `<scope>: <Text>` (scopes in the repository's `.github/release.json`), written as the change a user notices. Use `changelog: internal` for CI, tests, tooling, refactoring and follow-ups to unreleased work.
- A `changelog: breaking` pull request needs a `## Breaking changes` section that says what breaks and what to do.
- Dependency updates are `changelog: internal` with the scope `deps`, except security fixes (`changelog: security`, advisory in the title) and updates operators notice (`changelog: improvement`, or `changelog: breaking`).
- Never tag, never create or edit a GitHub release, never write release notes or a changelog file by hand. Releases are published by `release.yml` after the release pull request is merged.
- To prepare a release, run `pnpm release:preview`, then `pnpm release:prepare` on `dev` and commit the version files in a pull request into `dev`. Choose `major` only when the owner asks for it.
- When asked to open the release pull request (`dev` → `main`): check the version with `pnpm release:preview` (the version files on `dev` must already be above the last tag), title it `Release vX.Y.Z - <subtitle>` with the version of the version files, or `Release - <subtitle>`. The subtitle is short (at most about 50 characters), in English and names the main changes users notice, taken from the preview's notes. Leave the description empty apart from a line that the notes are generated on merge. Never merge it: merging publishes the release.

## Developing SkyBot

```bash
cd release-tool && pnpm install && pnpm test && pnpm typecheck
```

`src/notes.ts`, `src/version.ts`, `src/config.ts` and `src/images.ts` are pure and tested in `test/`; `src/cli.ts` and `src/images-cli.ts` talk to git, GitHub and Docker. The `Self-test` workflow runs the tests and the image workflow against a fixture image on every pull request. Release SkyBot by pointing the `v1` tag at a tested commit of `main`; a change that breaks the inputs of a workflow needs `v2`.

## Not built yet

- **A GitHub App** (it needs *Repository security advisories: read* for the credits of draft advisories) that keeps a release pull request from `dev` to `main` up to date (version, title, the notes as its description), with a `release: major` label on it for a major version, so `release:prepare` is no longer run by hand.
- **Comments** "Released in vX.Y.Z" on the pull requests and issues of a release.
