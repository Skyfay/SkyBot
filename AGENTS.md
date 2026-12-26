# Release rules for agents

This file is the single source for how pull requests and releases work in every repository that uses Skyfay Workflows. It is written for AI agents and applies to people too. A repository's own `CLAUDE.md` (or `AGENTS.md`) links here and lists only what differs there: its scopes, its extra labels, its images and checks.

The repository's configuration is `.github/release.json`. It holds the scopes, the extra categories (labels), the version files, prereleases and the Docker images. Read it before you choose a scope or a label. The shared defaults are in [`release-tool/defaults.json`](release-tool/defaults.json).

## Every pull request

Open it into `dev` from a feature branch. `main` only ever receives the release pull request.

### Exactly one changelog label

| Label | When | Version step |
| :--- | :--- | :--- |
| `changelog: breaking` | Users or operators must act on updating. Needs a `## Breaking changes` section. | minor |
| `changelog: feature` | Something new. | minor |
| `changelog: improvement` | An existing feature got better. | minor |
| `changelog: changed` | Existing behaviour works differently now. | minor |
| `changelog: removed` | A feature or option is gone. Use `breaking` when operators must act. | minor |
| `changelog: fix` | A bug fix. | patch |
| `changelog: security` | A security fix or hardening. | patch |
| `changelog: performance` | Faster or lighter, nothing else changes. | patch |
| `changelog: translations` | Translations of the app. | patch |
| `changelog: docs` | The documentation users or operators read. | patch |
| `changelog: dependencies` | The monthly dependency update (see below). | patch |
| `changelog: internal` | CI, tests, tooling, refactoring, and follow-ups to unreleased work. Not listed in the notes. | none |

A repository may add labels of its own (`extraCategories` in `.github/release.json`). Labels without the `changelog: ` prefix belong to issues and do not count.

### The title is the line in the release notes

- Write `<scope>: <Text>`, for example `learning: Show the due forecast`.
- The scope comes from `scopes` in `.github/release.json`. The internal scopes `ci`, `tests`, `release`, `repo` and `refactor` go only with `changelog: internal`, and `deps` only with `changelog: dependencies`.
- Write the text as the change a user notices, starting with a capital letter, with no full stop, no type prefix (`feat:`) and no tag in brackets.
- In a repository without scopes, the title is the text alone.
- No semicolon (`;`) in a title, a description, release notes or documentation. Use a comma or split the sentence.

The check (`Changelog / Label and title`) fails until the label and the title are right. On a pull request of a contributor, the bot also writes one comment that says what is missing and updates it until all is set. Contributors cannot set labels, the owner adds it.

### The description

All of these are optional unless stated.

```markdown
## Changelog

- Show the gems of a topic on its page
- account: Keep the theme with the account

## Breaking changes

Rename `OLD_NAME` to `NEW_NAME` before you deploy.

Issue: #88
Reported-by: @someone
Advisory: GHSA-xxxx-xxxx-xxxx
```

- **`## Changelog`** replaces the title in the notes with its bullets, for different wording or several lines. A bullet may bring its own scope.
- **`## Breaking changes`** says what breaks and what to do. It is required with `changelog: breaking`, and it appears on top of the release in the yellow `[!WARNING]` alert, starting with **Breaking:**.
- **`## Before updating`** (or `## Upgrade notes`) works the same way on any other pull request, for example a new required setting. It appears in the same `[!WARNING]` alert after the breaking changes, starting with **Before updating:**.
- **`Issue: #N`** names an issue (several: `Issue: #12, #15`). Whoever opened it is named in the notes. Once the pull request is merged into `dev`, the issue gets the label `status: next release`, and the release takes it off again and comments "Released in vX.Y.Z". The bot never closes the issue, the owner does.
  - **Never write `Fixes #N`, `Closes #N`, `Resolves #N`** or another closing keyword at the start of a line. Issues are closed by hand, and the check refuses closing keywords.
- **`Reported-by: @login`** names someone who reported the problem without opening an issue.
- **`Advisory: GHSA-…`** links the repository's security advisory and names everyone it credits as reporters. When its severity is High or Critical, the release gets the `[!IMPORTANT]` alert "This release contains important security fixes. Please update as soon as possible." Every advisory is listed in the Security section either way.
- These lines may stand anywhere in the description. They never end up in the text of a section.
- The author, commit authors and `Co-authored-by` co-authors are named automatically, the owner too. Bots are named only when one opened the pull request.
- Reporters are the people who opened the issues, the `Reported-by` logins and the advisory credits. The owner, the maintainers and the authors are never named as reporters.

A line in the notes reads like GitHub's own notes, with one number per line:

- `- **learning**: Add daily goals by @Skyfay in #163 requested by @anna`
- `- **map**: Fix pins jumping on zoom by @Skyfay in #164 reported by @ben` (`reported by` with `changelog: fix` and `changelog: security`, `requested by` otherwise)
- `- **i18n**: Add French translation by @anna and @ben in #165`
- `- **account**: Check the redirect ([GHSA-…](…)) by @Skyfay in #166 reported by @carol`

The issue number does not appear in the line, it is one click away on the pull request.

### Dependency updates

Dependencies are updated together, about once a month, in one pull request titled `deps: Update dependencies` and labelled `changelog: dependencies`. There are two exceptions:

- **An update that fixes a vulnerability** gets `changelog: security`, a user-facing scope and the advisory in the title, for example `self-hosting: Update sharp to fix CVE-2026-1234`.
- **An update operators notice** gets `changelog: improvement`. Examples are a new Node version in the image or a raised minimum version. Use `changelog: breaking` with a `## Breaking changes` section when operators must act.

## The version: the bot's preparation pull request

After every merge into `dev`, the release bot keeps the pull request `skyfay/release-next` → `dev` up to date.

- It sets the next version in the version files and previews the release notes.
- The version is the largest step the labels ask for. A breaking change is a minor step: a major version is only ever chosen by hand.
- When nothing is to release (only internal pull requests), the bot closes it.

What you may do there:

- Add `release: major`, `release: minor` or `release: patch` to choose another version. Add `release: beta` for a prerelease `X.Y.Z-beta.N`, only where `prerelease` is on.
- Add `release: security notice` to show the security notice whatever the severities say, or `release: no security notice` to leave it out. Only when the owner asks for it.
- Add `release: major` only when the owner asks for a major version.
- Never commit to `skyfay/release-next`, never set the version yourself and never merge it. Merging it is the owner's decision.

## The release pull request

Merging the preparation pull request makes the bot open `dev` → `main`.

- **Title:** `Release vX.Y.Z` with the version of the version files. The bot sets it and changes it when the version changes, nobody types it. Plain `Release` is accepted too. A release has no subtitle, and any other title fails the check. The title never changes the name or the tag of the release, those come from the version files.
- **Description:** optional, for something special only. Text written there (Markdown, English) appears at the top of the release notes, below the alerts and above "What's Changed". Leave it empty unless the owner asks for an intro. The bot's hint is an HTML comment and is left out.
- **Preview:** the bot writes the notes the release will get, with the alerts and the intro on top, in one comment of its own and updates that comment after every merge into `dev`. It never adds a second one. Do not edit it, it is overwritten.
- **Merging it** publishes the release:
  1. It runs the repository's checks again and builds and tests the images.
  2. It pushes the images and creates the annotated tag `vX.Y.Z`.
  3. It publishes the GitHub release `vX.Y.Z` and comments "Released in vX.Y.Z" on its pull requests and issues.
  4. When an advisory of the release is not published yet, the bot mentions the owner once on the merged release pull request (id and link only). Publishing the advisory is always the owner's step, never publish one.
- **Never merge it.** Merging publishes the release, and that is the owner's decision.
- If you are asked to open it yourself, first check with `pnpm release:preview` that the version on `dev` is above the last tag.

The notes are, in this order:

1. At most two GitHub alerts: the `[!IMPORTANT]` security notice when an advisory of the release is High or Critical (or the labels above say so), below it one `[!WARNING]` with every breaking change and then every before-updating note.
2. The optional intro.
3. `## What's Changed`, with one section per label in the order of the table above: Security comes after Bug Fixes.
4. The Docker section.

## Never

- Tag, create, edit or delete a GitHub release, or move a tag.
- Write release notes or a changelog file by hand. GitHub Releases are the only changelog.
- Use a semicolon in prose: titles, descriptions, notes, comments and documentation take a comma or a new sentence.
- Edit the version files outside the bot's preparation pull request. Without the bot, use `pnpm release:prepare` in a pull request into `dev`.
- Merge pull requests that publish something (the preparation and release pull requests), unless the owner asks.
