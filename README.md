# SkyBot

The shared release flow of the Skyfay repositories: one way to label pull requests, write release notes, set versions and publish releases with their Docker images. Every repository calls the reusable workflows of this repository and keeps only a small configuration of its own.

- [`release-tool/`](release-tool): release notes, versions and pull request checks (TypeScript, Node 24, no runtime dependencies).
- [`.github/workflows/`](.github/workflows): the reusable workflows `pr-check.yml`, `release-pr.yml` (the release bot), `release.yml` and `image-pr-build.yml`.

## The flow

1. **Every pull request** into `dev` gets exactly one changelog label and a title that can stand in the release notes. The `pr-check` workflow refuses it otherwise.
2. **The release bot** keeps a release preparation pull request (`skyfay/release-next` → `dev`) up to date after every merge into `dev`: it sets the version of the next release in the version files and previews the notes in its description. A `release: major`, `release: minor` or `release: patch` label on it chooses another version, `release: beta` a prerelease.
3. **Merging the preparation pull request** makes the bot open the release pull request (`dev` → `main`), titled `Release - <subtitle>` with an automatic subtitle. Change the part after the dash to choose the subtitle of the release, or leave just `Release` for the automatic one. Text written in its description (optional, Markdown, English) appears at the top of the release notes. Nobody types the version: it comes from the version files. Its check fails while the version is not above the last tag.
4. **Merging it** runs `release.yml` on `main`: notes and title from the pull requests merged since the last tag, images built and smoke-tested per platform, pushed and tagged, and only then the GitHub release with its tag. The bot then comments "Released in vX.Y.Z" on every pull request of the release and on the issues named in their `Issue:` lines. If a step fails, nothing is published; fix the cause and re-run the failed jobs.

Without the bot (or to look ahead), `pnpm release:preview` prints the next version, the title and the notes, and `pnpm release:prepare` writes the version into the version files for a pull request into `dev`.

GitHub Releases are the only changelog. No file in the repository holds release notes; a documentation site that shows a changelog loads the releases from the GitHub API in the browser.

## Pull requests

### Labels

Each pull request gets exactly one label. All of them start with `changelog: `, so labels for issues never count.

| Label | Section in the notes | Version step | SkyLearn | SkySend | DBackup | SkyPing | SkyChess |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `changelog: breaking` | ⚠️ Breaking Changes | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: security` | 🔒 Security | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: feature` | ✨ Features | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: improvement` | 🚀 Improvements | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: content` | 📚 Content | minor | ✓ | | | | |
| `changelog: design` | 🎨 Design | minor | ✓ | | | | |
| `changelog: changed` | 🔄 Changed | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: removed` | 🗑 Removed | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: fix` | 🐛 Bug Fixes | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: performance` | ⚡ Performance | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: translations` | 🌐 Translations | patch | ✓ | ✓ | | ✓ | ✓ |
| `changelog: docs` | 📝 Documentation | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: dependencies` | 📦 Dependencies | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: internal` | not listed | none | ✓ | ✓ | ✓ | ✓ | ✓ |

- `content` and `design` are SkyLearn's own (`extraCategories` in its `.github/release.json`); the rest are shared. `translations` is for the repositories whose app is translated: DBackup's app has one language (only its website is translated), so it does not use the label.
- `changed` is for existing behaviour that works differently now, `removed` for a feature or option that is gone (with `## Breaking changes` and `changelog: breaking` instead when operators must act).
- `changelog: internal` is for CI, tests, tooling, refactoring and follow-ups to unreleased work.
- With two labels, the first one in the order of the table wins. A pull request merged without a label lands under *Other Changes* and counts as a patch. Pull requests of bots need a label like everyone else's.
- The largest step of the listed pull requests sets the next version. **A breaking change is a minor step:** a major version is only ever chosen by hand.

### Dependency updates

Dependencies are updated together, about once a month, in one pull request labelled `changelog: dependencies` and titled `deps: Update dependencies` (the scope `deps` belongs to this label only and is not repeated in the line). It is a normal line under 📦 Dependencies and a patch step. Two exceptions:

- An update that fixes a security vulnerability gets `changelog: security`, a user-facing scope and the advisory in the title, like `self-hosting: Update sharp to fix CVE-2026-1234`.
- An update operators notice (a new Node version in the Docker image, a raised minimum version of a database or runtime) gets `changelog: improvement`, or `changelog: breaking` with a `## Breaking changes` section when operators must act.

### Title

The title is the line in the release notes, written for the people who use the software. In a repository with scopes it starts with one: `learning: Show the due forecast` becomes `- **learning**: Show the due forecast`, and the lines of a section are grouped by scope. The check refuses a missing or unknown scope, an internal scope (`ci`, `tests`, `release`, `repo`, `refactor`) without `changelog: internal`, `deps` without `changelog: dependencies`, a lower-case text, a tag in brackets and a full stop at the end. There is no length limit. Without scopes it refuses a type prefix like `feat:`.

### Sections of the description

```markdown
## Changelog

- Show the gems of a topic on its page
- account: Keep the theme with the account

## Breaking changes

Rename `SKYAUTH_CLIENT_SECRET` to `OIDC_CLIENT_SECRET_SKYAUTH` before you deploy.

Issue: #88
Reported-by: @someone
Advisory: GHSA-xxxx-xxxx-xxxx
```

- `## Changelog` replaces the title with its bullets, for a different wording or several lines. A bullet may start with its own scope.
- `## Breaking changes` (also `## Before updating` or `## Upgrade notes`) is required with `changelog: breaking`. Its text goes on top of the release as `> ⚠️ **Breaking:** …`; the same section on another pull request appears as `> ⚠️ **Before updating:** …`.
- `Issue: #N` (several allowed: `Issue: #12, #15`) links the issue in the line and gets it the "Released in" comment. It never closes the issue: issues are closed by hand. GitHub's closing keywords (`Fixes #N`, `Closes #N`, `Resolves #N` at the start of a line) fail the check, because they would close it (and into `dev` GitHub ignores them anyway). `Reported-by: @login` thanks the reporter.
- These lines (`Issue:`, `Reported-by:`, `Advisory:`) may stand anywhere in the description, also under another section: they are never part of a section's text.
- `Advisory: GHSA-xxxx-xxxx-xxxx` (one or more ids) links the repository's security advisory in the line and thanks everyone it credits, like `Reported-by`. The credits are read when the release is published. A published advisory is readable with the workflow token; a draft only with a token that may read security advisories, such as the release bot's (`bot-app-id`) or one passed as the `advisory-token` secret of `release.yml`. Without one the link stays, the run summary warns, and a `Reported-by` line in the pull request gives the thanks instead. The author, commit authors and `Co-authored-by` co-authors are thanked too, except the repository owner, the `maintainers` of the configuration and bots.

A line ends with its references in brackets, each a link: the issues, the advisories, then always the pull request; the thanks follow when there is someone to thank. `- **self-hosting**: Cap the storage (Issue [#88](…), PR [#118](…)) Thanks @MicLieg`, `- **account**: Check the redirect ([GHSA-…](…), PR [#162](…)) Thanks @a, @b`, `- **packs**: Add flags (PR [#119](…))`. Several issues read `Issues #12, #15`. Every line of a `## Changelog` section gets the same references.

## Versions and titles

- The bot and `pnpm release:prepare` (or `auto`) take the step the labels ask for. On the preparation pull request the labels `release: patch`, `release: minor` and `release: major` overrule it (the largest one wins); locally `patch`, `minor`, `major` or an exact version like `2.0.0` do.
- `release: beta` on the preparation pull request, or `--beta` locally, makes it the next prerelease of that version, `X.Y.Z-beta.N`, counted from the existing tags (only when `prerelease` is on). A prerelease is marked as such on GitHub, its notes list the pull requests since the tag before it, and its images get `:vX.Y.Z-beta.N` and `:beta`, never `:latest` or `:vX`.
- A release is named `vX.Y.Z`, always, and its tag is an annotated tag with the message `vX.Y.Z - <subtitle>`. The notes are, in this order: the subtitle as a `## <subtitle>` heading; the description of the release pull request as free text, when someone wrote one (HTML comments, like the bot's hint, are left out); the `Breaking`/`Before updating` notices; then `## What's Changed` with the sections, the thanks and the 🐳 Docker section. The version always comes from the version files. The subtitle comes from the title of the merged release pull request: `Release - Device pairing, instant branding` (also `Release: …` or `Release …`). A version in that title is optional (`Release v1.4.0 - …`); when there is one, it must match the version files or the check fails. A title that names no subtitle (`Release`, or one that does not start with `Release`, like `Dev`) takes the automatic subtitle: the feature titles of the release without their scope, only those of at most 40 characters (longer ones are skipped, never cut), at most three and at most 60 characters in all, with "and more" when some are left out. The same pull requests always give the same subtitle. Without a short enough feature title there is no heading, and the tag message is `vX.Y.Z` alone (`vX.Y.Z-beta.N - Beta of vX.Y.Z` for a prerelease). `pnpm release:preview` prints the automatic subtitle.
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

| `releasePrepareBranch` | The branch of the bot's preparation pull request, `skyfay/release-next` unless set. |

Create the labels (`changelog: …` and `release: …`) once with `node <SkyBot>/release-tool/src/cli.ts labels` in the repository (needs `gh`).

### The release bot

The bot is a GitHub App owned by the account of the repositories (Skyfay's is *Skyfay Secretary*). Pull requests and pushes made with the workflow token of GitHub Actions start no workflows, so the preparation pull request would get no checks; the app's token does not have that limit.

1. Create the app (Settings > Developer settings > GitHub Apps), without a webhook, with these repository permissions: **Contents** read and write, **Pull requests** read and write, **Issues** read and write, **Workflows** read and write (the preparation branch follows `dev`, which may change workflow files), **Repository security advisories** read (the credits of draft advisories), Metadata read. Generate a private key.
2. Install it on each repository that uses the flow.
3. In each repository, set the variable `RELEASE_BOT_APP_ID` (the app id) and the secret `RELEASE_BOT_PRIVATE_KEY` (the whole `.pem` file).
4. Call `release-pr.yml` as below and pass `bot-app-id` and `bot-private-key` to `release.yml` for the comments. Actions > Release bot > Run workflow with dry run checks the installation and permissions and prints what the bot would do.

Rules the bot keeps:

- It writes only to `skyfay/release-next`: one commit of its own on top of `dev`, rebuilt when `dev` moves. Once someone else commits there (merge commits aside), it leaves the branch alone and says in a comment which version it would set.
- The preparation pull request carries `changelog: internal`, so it never appears in the notes. When nothing waits for a release (only internal pull requests since the last tag), the bot closes it.
- A version on `dev` above every tag waits for its release: the bot opens the release pull request `dev` → `main` unless one is open, and does not touch its title afterwards. A prerelease waiting there is released before the bot prepares the next version.
- Every run computes everything again, and a newer run cancels an older one.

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
# .github/workflows/release-bot.yml
name: Release bot
on:
  push:
    branches: [dev]
  pull_request:
    types: [labeled, unlabeled]
  workflow_dispatch:
    inputs:
      dry-run: { type: boolean, default: true }
permissions:
  contents: read
jobs:
  release-pr:
    name: Release bot
    # On pull requests only for the `release: …` labels of the preparation pull request.
    if: github.event_name != 'pull_request' || (github.head_ref == 'skyfay/release-next' && startsWith(github.event.label.name, 'release:'))
    uses: Skyfay/SkyBot/.github/workflows/release-pr.yml@v1
    with:
      app-id: ${{ vars.RELEASE_BOT_APP_ID }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
    secrets:
      app-private-key: ${{ secrets.RELEASE_BOT_PRIVATE_KEY }}
```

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
      bot-app-id: ${{ vars.RELEASE_BOT_APP_ID }}
    secrets:
      dockerhub-token: ${{ secrets.DOCKERHUB_TOKEN }}
      bot-private-key: ${{ secrets.RELEASE_BOT_PRIVATE_KEY }}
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

**`release.yml` inputs:** `images` (below; `[]` for none), `platforms` (JSON list, default amd64 and arm64, each on a native runner), `dockerhub-username` (empty: GHCR only), `dockerhub-namespace` (default the owner in lower case), `dockerhub-readme` (default `README.md`, empty for none; not for prereleases), `assets-artifact` (an artifact of the same run whose files are attached to the release), `environment` (a GitHub environment to wait for before anything is pushed), `dry-run` (build and smoke-test, push and publish nothing; the notes, title and Docker tags land in the run summary and the `release` artifact), `tag` (with `dry-run`: the notes of a published tag again, to compare), `bot-app-id` (the release bot: comments after the release, credits of draft advisories), `tool-ref`. Secrets: `dockerhub-token`, `bot-private-key` (with `bot-app-id`), `advisory-token` (optional, see the advisory line above). Secrets are passed explicitly, never with `secrets: inherit`.

**`release-pr.yml` inputs:** `app-id` (required), `dry-run` (check the app's installation and permissions, warn instead of failing, and print what the bot would do), `tool-ref`. Secret: `app-private-key`.

**An image** is an object with `name` (the repository on GHCR, `ghcr.io/<owner>/<name>`, and on Docker Hub), `context` (default `.`), `dockerfile`, `build-args` (lines `KEY=value`; `VERSION=<tag>` is always passed), `description` and `license` (OCI labels), and its smoke test: `health` (a path on `port`, default 3000, or a full URL; must answer within `timeout` seconds, default 60) with `env` (variables) and `random-env` (names set to random values), or `smoke` (a shell command that tests `$IMAGE_REF` itself). `readme` overrides `dockerhub-readme` for the image.

**Check names.** GitHub names a job of a reusable workflow `<caller job name> / <job name>`. With the caller job names above: `Changelog / Label and title`, `Image / Images`, `Image / Build (amd64)`, `Image / Build (arm64)` (with several images `Build (<name>, amd64)`), and in the release `Release / Prepare`, `Release / Build (amd64)`, `Release / Create Manifests`, `Release / Publish Release`. Use these names in branch rulesets.

### Local commands

The tool runs in the repository being released (its working directory) and needs `gh` logged in for the pull requests. A repository runs it through a small script that checks out SkyBot at the ref its release workflow names (SkyLearn: `scripts/release.mjs`), with `release:preview` as `prepare` and `release:prepare` as `prepare --write`.

```bash
node release-tool/src/cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write]
node release-tool/src/cli.ts release-info [--dry-run] [--tag vX.Y.Z] [--out .release]
node release-tool/src/cli.ts check-pr
node release-tool/src/cli.ts labels
node release-tool/src/cli.ts release-pr [--dry-run]                    # the bot, in GitHub Actions
node release-tool/src/cli.ts comment-release --tag vX.Y.Z [--dry-run]  # the comments after a release
node release-tool/src/cli.ts bot-check                                 # APP_ID and PRIVATE_KEY: the app's installation and permissions
```

## For AI agents working in a repository that uses SkyBot

- Open every pull request into `dev` with exactly one `changelog: …` label and a title `<scope>: <Text>` (scopes in the repository's `.github/release.json`), written as the change a user notices. Use `changelog: internal` for CI, tests, tooling, refactoring and follow-ups to unreleased work.
- A `changelog: breaking` pull request needs a `## Breaking changes` section that says what breaks and what to do.
- Name an issue with an `Issue: #N` line in the description, never with `Fixes #N`, `Closes #N` or another closing keyword: the owner closes issues by hand.
- Dependency updates go in one pull request `deps: Update dependencies` with `changelog: dependencies`, except security fixes (`changelog: security`, advisory in the title) and updates operators notice (`changelog: improvement`, or `changelog: breaking`).
- Never tag, never create or edit a GitHub release, never write release notes or a changelog file by hand. Releases are published by `release.yml` after the release pull request is merged.
- With the release bot, never set the version yourself: the bot's preparation pull request (`skyfay/release-next`) does it, and merging that opens the release pull request into `main`. Add `release: major` to it only when the owner asks for a major version. Never commit to `skyfay/release-next`.
- Without the bot, to prepare a release, run `pnpm release:preview`, then `pnpm release:prepare` on `dev` and commit the version files in a pull request into `dev`. Choose `major` only when the owner asks for it.
- When asked to open the release pull request (`dev` → `main`) yourself: check the version with `pnpm release:preview` (the version files on `dev` must already be above the last tag), title it `Release - <subtitle>` (or `Release vX.Y.Z - <subtitle>` with the version of the version files). The subtitle is short (at most about 50 characters), in English and names the main changes users notice, taken from the preview's notes. Its description is optional free text on top of the release notes: leave it empty unless the owner asks for an intro, and then write it in English. Never merge it: merging publishes the release. The release is always named `vX.Y.Z`; the subtitle becomes the heading on top of its notes and the message of its annotated tag. Never rename a release or retag by hand.

## Developing SkyBot

```bash
cd release-tool && pnpm install && pnpm test && pnpm typecheck
```

`src/notes.ts`, `src/version.ts`, `src/config.ts`, `src/bot.ts` and `src/images.ts` are pure and tested in `test/`; `src/cli.ts` and `src/images-cli.ts` talk to git, GitHub and Docker. The `Self-test` workflow runs the tests and the image workflow against a fixture image on every pull request. Release SkyBot by pointing the `v1` tag at a tested commit of `main`; a change that breaks the inputs of a workflow needs `v2`.

## Not built yet

- **Open code scanning alerts** of `dev` as a comment on the preparation pull request (needs *Code scanning alerts: read* for the app).
