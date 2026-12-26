# Skyfay Workflows

The shared release flow of the Skyfay repositories: one way to label pull requests, write release notes, set versions and publish releases with their Docker images. Every repository calls the reusable workflows of this repository and keeps only a small configuration of its own.

- [`release-tool/`](release-tool): release notes, versions and pull request checks (TypeScript, Node 24, no runtime dependencies).
- [`.github/workflows/`](.github/workflows): the reusable workflows `pr-check.yml`, `pr-guide.yml` (the comment for contributors), `release-pr.yml` (the release bot), `release.yml` and `image-pr-build.yml`.
- [`AGENTS.md`](AGENTS.md): the rules for writing pull requests and handling releases, for agents and people. This README is the reference for setting it up.

## The flow

1. **Every pull request** into `dev` gets exactly one changelog label and a title that can stand in the release notes. The `pr-check` workflow refuses it otherwise. On a pull request of a contributor, the bot writes one comment that says what is missing (`pr-guide`, below).
2. **The release bot** keeps a release preparation pull request (`skyfay/release-next` → `dev`) up to date after every merge into `dev`: it sets the version of the next release in the version files and previews the notes in its description. The issues named in the `Issue:` lines of the pull requests merged since the last tag get the label `status: next release`, so an issue shows that its fix waits for a release. A `release: major`, `release: minor` or `release: patch` label on it chooses another version, `release: beta` a prerelease, and `release: security notice` or `release: no security notice` adds or leaves out the security notice.
3. **Merging the preparation pull request** makes the bot open the release pull request (`dev` → `main`), titled `Release vX.Y.Z` with the version of the version files. The bot changes the title when the version on `dev` changes (plain `Release` is accepted too): a release has no subtitle, and the check fails on any other title. Text written in its description (optional, for something special, Markdown, English) appears at the top of the release notes, below the alerts. The bot shows the notes the release will get, intro included, in one comment on it and updates that comment after every merge into `dev`. Nobody types the version: it comes from the version files. Its check fails while the version is not above the last tag.
4. **Merging it** runs `release.yml` on `main`: notes and title from the pull requests merged since the last tag, images built and smoke-tested per platform, pushed and tagged, and only then the GitHub release with its tag. The bot then comments "Released in vX.Y.Z" on every pull request of the release and on the issues named in their `Issue:` lines, and takes `status: next release` off those issues. An issue that a pull request merged into `dev` after the release names again keeps the label for the next release. The bot never closes an issue. When a security advisory of an `Advisory:` line is still a draft (or in triage), it mentions the owner once on the merged release pull request with the id and link of each, nothing about the vulnerability, so the owner publishes it. The bot never publishes an advisory itself. If a step fails, nothing is published, fix the cause and re-run the failed jobs.

Without the bot (or to look ahead), `pnpm release:preview` prints the next version, the title and the notes, and `pnpm release:prepare` writes the version into the version files for a pull request into `dev`.

GitHub Releases are the only changelog. No file in the repository holds release notes, a documentation site that shows a changelog loads the releases from the GitHub API in the browser.

## Pull requests

### Labels

Each pull request gets exactly one label. All of them start with `changelog: `, so labels for issues never count.

| Label | Section in the notes | Version step | SkyLearn | SkySend | DBackup | SkyPing | SkyChess |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `changelog: breaking` | ⚠️ Breaking Changes | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: feature` | ✨ Features | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: improvement` | 🚀 Improvements | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: content` | 📚 Content | minor | ✓ | | | | |
| `changelog: design` | 🎨 Design | minor | ✓ | | | | |
| `changelog: changed` | 🔄 Changed | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: removed` | 🗑 Removed | minor | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: fix` | 🐛 Bug Fixes | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: security` | 🔒 Security | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: performance` | ⚡ Performance | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: translations` | 🌐 Translations | patch | ✓ | ✓ | | ✓ | ✓ |
| `changelog: docs` | 📝 Documentation | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: dependencies` | 📦 Dependencies | patch | ✓ | ✓ | ✓ | ✓ | ✓ |
| `changelog: internal` | not listed | none | ✓ | ✓ | ✓ | ✓ | ✓ |

- `content` and `design` are SkyLearn's own (`extraCategories` in its `.github/release.json`), the rest are shared. `translations` is for the repositories whose app is translated: DBackup's app has one language (only its website is translated), so it does not use the label.
- `changed` is for existing behaviour that works differently now, `removed` for a feature or option that is gone (with `## Breaking changes` and `changelog: breaking` instead when operators must act).
- `changelog: internal` is for CI, tests, tooling, refactoring and follow-ups to unreleased work.
- The sections of the notes follow the order of the table: what users notice first, then bug fixes and security. With two labels, `breaking` wins, then `security`, then the first one in the order of the table. A pull request merged without a label lands under *Other Changes* and counts as a patch. Pull requests of bots need a label like everyone else's.
- The largest step of the listed pull requests sets the next version. **A breaking change is a minor step:** a major version is only ever chosen by hand.

### Writing a pull request

How to title a pull request, which label to give it, the sections and lines of its description (`## Changelog`, `## Breaking changes`, `Issue: #N`, `Reported-by:`, `Advisory:`) and the monthly dependency update are in [AGENTS.md](AGENTS.md). The `pr-check` workflow enforces the label, the title and the absence of closing keywords.

### How the notes read

A line reads like GitHub's own notes: the text, the advisories as links, then who wrote it and the pull request, then who asked for it. `- **self-hosting**: Cap the storage by @MicLieg in #118 requested by @anna`, `- **account**: Check the redirect ([GHSA-…](…)) by @a and @b in #162 reported by @c`, `- **packs**: Add flags by @Skyfay in #119`. The pull request number and the logins stay bare, so GitHub shows them as references and mentions, not as blue links. Authors are the author of the pull request, the authors of its commits and their co-authors, the owner included. Merge commits are left out, and so are commits the previous release holds already: a branch that was started from or updated with `main` carries commits of `main` that GitHub lists as its own. Reporters are whoever opened the issues of its `Issue:` lines, the `Reported-by:` logins and the advisory credits, without the owner, the maintainers and the authors. They are `reported by` in the `fix` and `security` sections and `requested by` everywhere else. Every line of a `## Changelog` section gets the same end. The preview in the release preparation pull request puts the logins in code spans, so nobody is notified on every update.

The credits of an advisory are read when the release is published. A published advisory is readable with the workflow token. A draft is readable only with a token that may read security advisories, such as the release bot's (`bot-client-id`) or one passed as the `advisory-token` secret of `release.yml`. Without one, the link stays, the run summary warns, and a `Reported-by` line in the pull request names the reporter instead.

## Versions and titles

- The bot and `pnpm release:prepare` (or `auto`) take the step the labels ask for. On the preparation pull request the labels `release: patch`, `release: minor` and `release: major` overrule it (the largest one wins), locally `patch`, `minor`, `major` or an exact version like `2.0.0` do.
- `release: beta` on the preparation pull request, or `--beta` locally, makes it the next prerelease of that version, `X.Y.Z-beta.N`, counted from the existing tags (only when `prerelease` is on). A prerelease is marked as such on GitHub, its notes list the pull requests since the tag before it, and its images get `:vX.Y.Z-beta.N` and `:beta`, never `:latest` or `:vX`.
- A release shows at most two GitHub alerts on top. First the violet security notice, which is short:

  ```markdown
  > [!IMPORTANT]
  > This release contains important security fixes. Please update as soon as possible.
  ```

  Below it, one yellow `> [!WARNING]` holds every breaking change (**Breaking:**) and then every other update note (**Before updating:**). The security notice comes on its own when an advisory of the repository in the release (an `Advisory:` line) has the severity High or Critical. The tool reads the severity level, not the CVSS score, because an advisory may have no score. A Low or Medium advisory, a dependency update without an advisory of its own, or an advisory whose severity is unknown (not set, or not readable) brings no notice, the last one with a warning in the run. The label `release: security notice` on any pull request of the release, the preparation pull request for one, adds it anyway, `release: no security notice` leaves it out (this one wins if both are set). Every advisory is listed in the Security section either way.
- The severity and the credits come from `GET /repos/{owner}/{repo}/security-advisories/{ghsa_id}`. A published advisory is readable with the workflow token, a draft or one in triage only with the release bot (its app needs "Repository security advisories: read") or the `advisory-token` secret of `release.yml`.
- A release is named `vX.Y.Z`, always, and its tag is an annotated tag with the message `vX.Y.Z`. There is no subtitle. The notes are, in this order: the alerts (the security notice, then the warning with the breaking changes and update notes), the description of the release pull request as free text, when someone wrote one (HTML comments, like the bot's hint, are left out), then `## What's Changed` with the sections and the 🐳 Docker section. The version always comes from the version files, the title of the release pull request is `Release vX.Y.Z` with the version of the version files (or plain `Release`) and never changes the name or the tag.
- The first release of a repository (no tag yet) takes the overview from the file `initialRelease` names, when there is one.

## Using it in a repository

### Configuration: `.github/release.json`

Every key is optional, the shared defaults are in [`release-tool/defaults.json`](release-tool/defaults.json).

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
| `maintainers` | GitHub logins never named as reporters, besides the repository owner. They are named as authors like everyone else. |
| `versionFiles` | The files that carry the version, the first one is read. A plain path replaces the first `"version": "…"`, a `pattern` its first capture group. |
| `prerelease` | Whether `X.Y.Z-beta.N` releases are allowed. |
| `docker` | The images and platforms named in the 🐳 Docker section of the notes, `null` for none. An image is its full name (`ghcr.io/skyfay/myapp`) or `{ "image": "ghcr.io/skyfay/myapp-worker", "label": "Worker" }`: labelled images get a line each, the others share an `Images` line. An image with a fixed tag adds `"tag": "ci"` (and `"stableOnly": true` to leave it out of prereleases), it gets a line of its own after *Also tagged as*. List every image the release builds. |
| `initialRelease` | The notes of the first release. |
| `releaseBranch`, `devBranch` | `main` and `dev` unless set. |
| `categories` | Replaces the shared categories completely. Rarely needed. |
| `releasePrepareBranch` | The branch of the bot's preparation pull request, `skyfay/release-next` unless set. |
| `nextReleaseLabel` | The label of issues whose pull request waits on `dev` for its release, `{ "name": "status: next release", "color": "0e8a16", "description": "…" }` unless set, `null` for none. |
| `titleExample` | A good title of the repository for the comment on pull requests of contributors, like `"storage: Keep the real age of a remote listing"`. Without it the comment shows no example. |

Merge pull requests with a merge commit: the tool finds them through the subjects of the merge commits since the last tag, GitHub's default subject (`Merge pull request #12 from …`) or the pull request title with its number (`Add flags (#12)`, when the repository sets the subject of merge commits to the title). A squash or rebase merge leaves no merge commit, so its pull request is missing from the notes.

Create the labels (`changelog: …`, `release: …` and `status: next release`) once with `node <Workflows>/release-tool/src/cli.ts labels` in the repository (needs `gh`).

### The release bot

The bot is a GitHub App owned by the account of the repositories (Skyfay's is *Skyfay Secretary*). Pull requests and pushes made with the workflow token of GitHub Actions start no workflows, so the preparation pull request would get no checks, the app's token does not have that limit.

1. Create the app (Settings > Developer settings > GitHub Apps), without a webhook, with these repository permissions: **Contents** read and write, **Pull requests** read and write, **Issues** read and write, **Workflows** read and write (the preparation branch follows `dev`, which may change workflow files), **Repository security advisories** read (the credits of draft advisories), Metadata read. Generate a private key.
2. Install it on each repository that uses the flow.
3. In each repository, set the variable `RELEASE_BOT_CLIENT_ID` (the app's client ID, on its settings page) and the secret `RELEASE_BOT_PRIVATE_KEY` (the whole `.pem` file). The older `app-id`/`bot-app-id` inputs with a variable `RELEASE_BOT_APP_ID` still work, they are handed to the action as its client ID, which takes an app id as well.
4. Call `release-pr.yml` as below and pass `bot-client-id` and `bot-private-key` to `release.yml` for the comments. Actions > Release bot > Run workflow with dry run checks the installation and permissions and prints what the bot would do.

Rules the bot keeps:

- It writes only to `skyfay/release-next`: one commit of its own on top of `dev`, rebuilt when `dev` moves. Once someone else commits there (merge commits aside), it leaves the branch alone and says in a comment which version it would set.
- The preparation pull request carries `changelog: internal`, so it never appears in the notes. When nothing waits for a release (only internal pull requests since the last tag), the bot closes it.
- A version on `dev` above every tag waits for its release: the bot opens the release pull request `dev` → `main` unless one is open, and does not touch its title afterwards. A prerelease waiting there is released before the bot prepares the next version.
- Every run computes everything again, and a newer run cancels an older one.
- After every merge into `dev` it gives `status: next release` to the issues of the `Issue:` lines of the pull requests merged since the last tag (not to those of release pull requests or bots). It writes no comment there and never closes an issue. A label removed by hand comes back with the next merge while the pull request waits for its release.

### The comment for contributors

`pr-guide.yml` comments on pull requests of contributors: everyone but the owner, the `maintainers`, collaborators, members of the organisation and bots. One comment of the bot, updated in place (marker `<!-- skybot:pr-guide -->`), lists only what is missing:

- **Title:** when the title check fails, how to write it (`scope: What changed`, the `titleExample` of the repository, a link to the "Pull request titles" section of `CONTRIBUTING.md`, or to `.github/release.json` without one) and what the check says. A title with an internal scope (`ci: …`) passes, the owner decides about the label.
- **Label:** contributors cannot set labels, so it says that the owner adds the `changelog: …` label.

Once nothing is missing, the comment says "Title and label are all set". A pull request that is right from the start gets no comment. Pull requests from forks get no secrets on `pull_request`, so the caller runs on `pull_request_target`, which runs from the default branch with the repository's secrets. The workflow never checks out or runs the code of the pull request: it reads the pull request through the API and the configuration from the default branch. A new caller works once it is on `main`. The app's token is limited to pull requests.

### Workflows

Pin the reusable workflows to a tag or commit, and give `tool-ref` the same ref, so the tool matches the workflow (it defaults to `v1`). `v1` follows `main` once its Self-test passed (see "Developing this repository").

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
    uses: Skyfay/Workflows/.github/workflows/pr-check.yml@v1
```

**The release runs the repository's own checks first.** Every repository calls its own check workflows (lint, types, tests, build, end-to-end tests) as jobs of its release workflow, and the Skyfay Workflows release job `needs` them. So every release is checked again on exactly the commit that is released, and no image is built and no release is published unless the checks pass. The check workflows get `workflow_call` as an extra trigger for this. End-to-end tests then need no run of their own after a push to `main`.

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
    uses: Skyfay/Workflows/.github/workflows/release-pr.yml@v1
    with:
      client-id: ${{ vars.RELEASE_BOT_CLIENT_ID }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
    secrets:
      app-private-key: ${{ secrets.RELEASE_BOT_PRIVATE_KEY }}
```

```yaml
# .github/workflows/pr-guide.yml
name: Contributor guide
on:
  pull_request_target:
    types: [opened, reopened, edited, labeled, unlabeled]
permissions:
  contents: read
jobs:
  guide:
    name: Contributor guide
    uses: Skyfay/Workflows/.github/workflows/pr-guide.yml@v1
    with:
      client-id: ${{ vars.RELEASE_BOT_CLIENT_ID }}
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
    uses: Skyfay/Workflows/.github/workflows/release.yml@v1
    with:
      images: '[{"name": "myapp", "health": "/api/health", "port": 3000, "env": {"APP_URL": "http://localhost:3000"}, "random-env": ["SECRET"]}]'
      dockerhub-username: ${{ vars.DOCKERHUB_USERNAME }}
      dry-run: ${{ github.event_name == 'workflow_dispatch' && inputs.dry-run }}
      tag: ${{ inputs.tag }}
      bot-client-id: ${{ vars.RELEASE_BOT_CLIENT_ID }}
    secrets:
      dockerhub-token: ${{ secrets.DOCKERHUB_TOKEN }}
      bot-private-key: ${{ secrets.RELEASE_BOT_PRIVATE_KEY }}
```

```yaml
# In a workflow on pull requests into main
jobs:
  image:
    name: Image
    uses: Skyfay/Workflows/.github/workflows/image-pr-build.yml@v1
    with:
      images: '[{"name": "myapp", "health": "/api/health", "port": 3000}]'
```

**`release.yml` inputs:** `images` (below, `[]` for none), `platforms` (JSON list, default amd64 and arm64, each on a native runner), `dockerhub-username` (empty: GHCR only), `dockerhub-namespace` (default the owner in lower case), `dockerhub-readme` (default `README.md`, empty for none, not for prereleases), `assets-artifact` (an artifact of the same run whose files are attached to the release), `environment` (a GitHub environment to wait for before anything is pushed), `dry-run` (build and smoke-test, push and publish nothing. The notes, title and Docker tags land in the run summary and the `release` artifact), `tag` (with `dry-run`: the notes of a published tag again, to compare), `bot-client-id` (the release bot's client ID or the deprecated `bot-app-id`, for its comments after the release and the credits of draft advisories), `tool-ref`. Secrets: `dockerhub-token`, `bot-private-key` (with `bot-client-id`), `advisory-token` (optional, see the advisory line above). Secrets are passed explicitly, never with `secrets: inherit`.

**`release-pr.yml` inputs:** `client-id` (the app's client ID, or the deprecated `app-id`), `dry-run` (check the app's installation and permissions, warn instead of failing, and print what the bot would do), `tool-ref`. Secret: `app-private-key`.

**`pr-guide.yml` inputs:** `client-id` (the app's client ID), `dry-run` (print the comment instead of writing it), `tool-ref`. Secret: `app-private-key`.

**An image** is an object with `name` (the repository on GHCR, `ghcr.io/<owner>/<name>`, and on Docker Hub), `context` (default `.`), `dockerfile`, `build-args` (lines `KEY=value`, `VERSION=<tag>` is always passed), `description` and `license` (OCI labels), and its smoke test: `health` (a path on `port`, default 3000, or a full URL, must answer within `timeout` seconds, default 60) with `env` (variables) and `random-env` (names set to random values), or `smoke` (a shell command that tests `$IMAGE_REF` itself). `readme` overrides `dockerhub-readme` for the image. An extra image that is a fixed tag of another repository, like a CI helper published as `myapp:ci`, sets `repository` (where it is pushed, default `name`), `tags` (fixed tags such as `["ci"]` in place of the release's version tags) and `"stable-only": true` (left out of prereleases), its README is not pushed. Example: `{"name": "myapp-ci", "context": "ci", "repository": "myapp", "tags": ["ci"], "stable-only": true}`.

**Check names.** GitHub names a job of a reusable workflow `<caller job name> / <job name>`. With the caller job names above: `Changelog / Label and title`, `Image / Images`, `Image / Build (amd64)`, `Image / Build (arm64)` (with several images `Build (<name>, amd64)`), and in the release `Release / Prepare`, `Release / Build (amd64)`, `Release / Create Manifests`, `Release / Publish Release`. Use these names in branch rulesets.

### Local commands

The tool runs in the repository being released (its working directory) and needs `gh` logged in for the pull requests. A repository runs it through a small script that checks out Skyfay Workflows at the ref its release workflow names (SkyLearn: `scripts/release.ts`), with `release:preview` as `prepare` and `release:prepare` as `prepare --write`.

```bash
node release-tool/src/cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write]
node release-tool/src/cli.ts release-info [--dry-run] [--tag vX.Y.Z] [--out .release]
node release-tool/src/cli.ts check-pr
node release-tool/src/cli.ts labels
node release-tool/src/cli.ts release-pr [--dry-run]                    # the bot, in GitHub Actions
node release-tool/src/cli.ts comment-release --tag vX.Y.Z [--dry-run]  # the comments after a release
node release-tool/src/cli.ts bot-check                                 # APP_ID (client ID or app id) and PRIVATE_KEY: the app's installation and permissions
```

## For AI agents

The rules for pull requests and releases in a repository that uses Skyfay Workflows are in [AGENTS.md](AGENTS.md). A repository's own `CLAUDE.md` links there and lists only its own scopes, labels and checks.

## Developing this repository

```bash
cd release-tool && pnpm install && pnpm test && pnpm typecheck
```

`src/notes.ts`, `src/version.ts`, `src/config.ts`, `src/bot.ts` and `src/images.ts` are pure and tested in `test/`, `src/cli.ts` and `src/images-cli.ts` talk to git, GitHub and Docker. The `Self-test` workflow runs the tests and the image workflow against a fixture image on every pull request. Skyfay Workflows releases itself: after every push to `main` whose Self-test passes, the job *Move v1* points the `v1` tag at that commit, only ever forward. When it moved, the job *Run the release bots* starts the release bot (`release-bot.yml` on `dev`, not as a dry run) of every repository in `.github/release-bot-repositories.txt`, so preparation pull requests that were updated with the old `v1` show the notes of the new one. It uses the release bot's app, which needs "Actions: write" on those repositories, and the variable `RELEASE_BOT_CLIENT_ID` and the secret `RELEASE_BOT_PRIVATE_KEY` in this repository. A repository whose bot cannot be started only gets a warning. Every change merged into `main` therefore has to stay compatible with the callers of `v1`. A change that breaks the inputs of a workflow needs `v2`: first make *Move v1* move `v2` instead, so that `v1` stays where it is, then let the callers switch.

## Not built yet

- **Open code scanning alerts** of `dev` as a comment on the preparation pull request (needs *Code scanning alerts: read* for the app).
