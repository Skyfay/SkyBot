// The decisions of the release bot, without git or GitHub: which version the next release gets,
// whether the release preparation pull request is needed, the texts it writes. The commands that
// act on them are in cli.ts (`release-pr`, `comment-release`, `bot-check`).

import type { Bump, Config } from "./config.ts"
import { isBot, sectionOf, titleProblem, type PullRequest } from "./notes.ts"
import { compareVersions, highestTag, isPrerelease, nextPrerelease, nextVersion } from "./version.ts"

/** What the `release: …` labels on the release preparation pull request ask for. */
export type Override = { bump: Bump | null; beta: boolean }

const STEPS: Bump[] = ["patch", "minor", "major"]

/** The override of the labels: the largest of `release: major|minor|patch`, and `release: beta`. */
export function overrideOf(labels: string[], config: Config): Override {
  const ids = labels.filter((l) => l.startsWith(config.releaseLabelPrefix)).map((l) => l.slice(config.releaseLabelPrefix.length).trim())
  const steps = STEPS.filter((s) => ids.includes(s))
  return { bump: steps.at(-1) ?? null, beta: ids.includes("beta") }
}

/**
 * The version of the next release: the step the labels of the merged pull requests ask for (`bump`)
 * or the one the override names, from the last stable tag, with `beta` the next `-beta.N` of it.
 * Null when nothing asks for a release. Without a tag yet, the version on dev is the first release.
 */
export function nextReleaseVersion(tags: string[], devVersion: string, bump: Bump | null, override: Override, config: Config): string | null {
  const stable = highestTag(tags, true)
  const step = override.bump ?? bump
  let version: string
  if (!stable) version = devVersion
  else if (!step) return null
  else version = nextVersion(stable, step)
  if (override.beta && config.prerelease) version = nextPrerelease(version, tags)
  return version.replace(/^v/, "")
}

/** A version on dev that has no tag yet and is above every tag: a release waiting to be merged into main. */
export function isPending(devVersion: string, tags: string[]): boolean {
  if (tags.includes(`v${devVersion}`)) return false
  const last = highestTag(tags)
  return !last || compareVersions(devVersion, last) > 0
}

export type Plan = {
  /** The version the preparation pull request sets, or null when none is needed (it is closed). */
  prepare: string | null
  /** Whether the pull request dev → main is needed (open it when it is not). */
  releasePr: boolean
}

/**
 * What the bot does after a push to dev. A pending version on dev (the preparation pull request was
 * merged) needs the pull request dev → main. The preparation pull request is needed when the next
 * release is above the version on dev, a pending prerelease waits until it is released.
 */
export function plan(devVersion: string, tags: string[], next: string | null): Plan {
  const pending = isPending(devVersion, tags)
  if (!next || tags.includes(`v${next}`)) return { prepare: null, releasePr: pending }
  if (pending && isPrerelease(devVersion)) return { prepare: null, releasePr: true }
  if (compareVersions(next, devVersion) <= 0) return { prepare: null, releasePr: pending }
  return { prepare: next, releasePr: pending }
}

/** The description the bot gives the pull request dev → main: only a hint, which the release leaves out. */
export const RELEASE_PULL_HINT = "<!-- Optional, for something special: text written here (Markdown, English) appears at the top of the release notes, below the security and breaking-change alerts. The bot keeps the title `Release vX.Y.Z` in step with the version. -->\n"

/** The title of the pull request dev → main: the version it releases, no subtitle. */
export function releasePullTitle(version: string): string {
  return `Release v${version.replace(/^v/, "")}`
}

/** Mentions in a preview would notify people on every update, code spans do not. */
export function quietMentions(text: string): string {
  return text.replace(/(^|[^\w`/])@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?)/g, "$1`@$2`")
}

/**
 * Pull request numbers in a preview as short links (`#241` in a code span). GitHub shows a bare
 * number in a list of a pull request description with the whole title and state of that pull
 * request, which makes the preview hard to read. The release itself keeps the bare numbers.
 */
export function shortReferences(text: string, repo: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .split("`")
        .map((part, i) => (i % 2 ? part : part.replace(/(^|[\s(])#(\d+)\b/g, `$1[\`#$2\`](https://github.com/${repo}/issues/$2)`)))
        .join("`"),
    )
    .join("\n")
}

export const PREPARE_MARKER = "<!-- skybot:release-prepare -->"
export const RELEASE_PREVIEW_MARKER = "<!-- skybot:release-preview -->"

/**
 * The one comment of the bot on the release pull request: the notes the release will get, with
 * the intro from the description, names and numbers short like in the preparation pull request.
 */
export function releasePreviewComment(title: string, notes: string, repo: string): string {
  return [
    RELEASE_PREVIEW_MARKER,
    `# Preview of ${title}`,
    "",
    "The release bot updates this comment after every merge into `dev`. Text written in the description of this pull request goes on top of the notes, below the alerts.",
    "",
    shortReferences(quietMentions(notes), repo).trim(),
    "",
  ].join("\n")
}
export const MANUAL_MARKER = "<!-- skybot:release-prepare-manual"
export const RELEASED_MARKER = "<!-- skybot:released"

/** The description of the preparation pull request: what merging does, how to steer it, the notes. */
export function prepareBody(version: string, title: string, notes: string, config: Config, repo: string): string {
  const p = config.releaseLabelPrefix
  return [
    PREPARE_MARKER,
    `Sets the version to **${version}** in ${config.versionFiles.map((f) => `\`${typeof f === "string" ? f : f.path}\``).join(", ")}. The release bot keeps this pull request up to date after every merge into \`${config.devBranch}\`.`,
    "",
    `- **Merging it** opens the release pull request \`${config.devBranch}\` → \`${config.releaseBranch}\`, merging that one publishes the release.`,
    `- **Another version:** add \`${p}major\`, \`${p}minor\` or \`${p}patch\` to this pull request${config.prerelease ? `, or \`${p}beta\` for a prerelease` : ""}.`,
    `- **Security notice:** \`${p}security notice\` shows it on top of the release, \`${p}no security notice\` leaves it out. Without either, an advisory with the severity High or Critical brings it.`,
    "- **The release** is named `vX.Y.Z`. Text written in the description of the release pull request into main (optional) goes on top of its notes, below the alerts.",
    "",
    `# Preview of ${title}`,
    "",
    shortReferences(quietMentions(notes), repo).trim(),
    "",
  ].join("\n")
}

/** The comment on the preparation pull request when someone else committed to its branch. */
export function manualComment(version: string, config: Config): string {
  return [
    `${MANUAL_MARKER} ${version} -->`,
    `The branch \`${config.releasePrepareBranch}\` has commits that are not from the release bot, so I leave it alone. The next release would be **${version}**. Close this pull request to let me rebuild it, or set the version yourself.`,
  ].join("\n")
}

export const ADVISORY_REMINDER_MARKER = "<!-- skybot:advisory-reminder"

/** The states of a repository security advisory that still wait for the owner to publish it. */
export const UNPUBLISHED_STATES = ["draft", "triage"]

/**
 * The reminder on the merged release pull request when advisories of the release are not published
 * yet: the owner is mentioned, the advisories are named by id and link only, nothing about the
 * vulnerability, as the pull request is public. Null when there is nothing to publish.
 */
export function advisoryReminder(tag: string, owner: string, advisories: { id: string; url: string; state: string }[]): string | null {
  const waiting = advisories.filter((a) => UNPUBLISHED_STATES.includes(a.state))
  if (!waiting.length) return null
  return [
    `${ADVISORY_REMINDER_MARKER} ${tag} -->`,
    `@${owner} ${tag} is out. ${waiting.length > 1 ? "These security advisories of the release are" : "This security advisory of the release is"} not published yet:`,
    "",
    ...waiting.map((a) => `- [${a.id}](${a.url})`),
    "",
    `Please publish ${waiting.length > 1 ? "them" : "it"} when you are ready.`,
    "",
  ].join("\n")
}

/** The comment on a pull request or issue that shipped in a release. */
export function releasedComment(tag: string, url: string): string {
  return `${RELEASED_MARKER} ${tag} -->\nReleased in [${tag}](${url}).`
}

/**
 * The issues a release brings: those of the `Issue:` lines of its pull requests, without the
 * release pull requests (preparation, dev → main) and the pull requests of bots.
 */
export function issuesOf(prs: Pick<PullRequest, "issues" | "author" | "headRef" | "baseRef">[], config: Config): number[] {
  const own = prs.filter((pr) => pr.headRef !== config.releasePrepareBranch && pr.headRef !== config.devBranch && pr.baseRef !== config.releaseBranch && !isBot(pr.author))
  return [...new Set(own.flatMap((pr) => pr.issues.map((i) => i.number)))].sort((a, b) => a - b)
}

/**
 * The released issues that lose the next-release label: all of them except those a pull request
 * merged into dev after the release names again, which wait for the next release.
 */
export function issuesToUnlabel(released: number[], stillWaiting: number[]): number[] {
  return released.filter((n) => !stillWaiting.includes(n))
}

export const GUIDE_MARKER = "<!-- skybot:pr-guide -->"

/** Association of an author GitHub gives with the repository's own people. */
const OWN_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"]

/** Whether a pull request gets the guide comment: only one of a contributor, never of the owner, a maintainer, a collaborator or a bot. */
export function needsGuide(author: string, association: string, owner: string, config: Config): boolean {
  if (isBot(author) || OWN_ASSOCIATIONS.includes(association.toUpperCase())) return false
  return ![owner, ...config.maintainers].some((m) => m.toLowerCase() === author.toLowerCase())
}

/**
 * What a contributor's pull request lacks for the release notes. Contributors cannot set labels, so
 * the title is checked as if the label allowed an internal scope when it names one.
 */
export function guideProblems(pr: Pick<PullRequest, "title" | "labels" | "author">, config: Config): { title: string | null; label: boolean } {
  const label = sectionOf(pr, config) === "unlabeled"
  const internal = label && config.internalScopes.some((s) => s.id === /^([a-z][a-z0-9-]*):/.exec(pr.title.trim())?.[1])
  const labels = internal ? [...pr.labels, `${config.labelPrefix}${config.hidden[0]?.id ?? "internal"}`] : pr.labels
  return { title: titleProblem({ ...pr, labels }, config), label }
}

const COUNT = ["", "One small thing is", "Two small things are"]

/**
 * The one comment of the bot on a contributor's pull request: what is missing for the release notes,
 * or, once nothing is, that all is set. Null when there is nothing to say: everything was right from
 * the start (no comment yet). `scopes` links to where the scopes are listed.
 */
export function guideComment(
  author: string,
  owner: string,
  problems: { title: string | null; label: boolean },
  hasComment: boolean,
  config: Config,
  scopes: { name: string; url: string },
): string | null {
  const lines: string[] = []
  if (problems.title) {
    const example = config.titleExample ? `, for example \`${config.titleExample}\`` : ""
    const form = config.scopes.length ? `as \`scope: What changed\`${example}. All scopes are in the [${scopes.name}](${scopes.url})` : `as what changed, starting with a capital letter${example}`
    lines.push(`- **Title:** It becomes a line in the release notes, so please write it ${form}. The check says: ${problems.title}`)
  }
  if (problems.label) lines.push(`- **Label:** Nothing to do for you. @${owner} will add the \`${config.labelPrefix}…\` label.`)
  if (!lines.length) return hasComment ? `${GUIDE_MARKER}\nTitle and label are all set. Thanks, @${author}!\n` : null
  return [GUIDE_MARKER, `Thanks for the pull request, @${author}! ${COUNT[lines.length]} missing:`, "", ...lines, ""].join("\n")
}

/** The permissions the app needs, and what it has short of them. */
export const APP_PERMISSIONS: Record<string, "read" | "write"> = {
  contents: "write",
  pull_requests: "write",
  issues: "write",
  workflows: "write",
  metadata: "read",
}

/** Permissions the bot works without, at a loss, and what is lost without each. */
export const OPTIONAL_PERMISSIONS: Record<string, "read" | "write"> = {
  repository_advisories: "read",
  actions: "write",
}

export const OPTIONAL_LOSS: Record<string, string> = {
  repository_advisories: "the credits and the severity of draft security advisories cannot be read, so they bring no security notice",
  actions: "Skyfay Workflows cannot run this bot again after moving v1, so the preparation pull request keeps the notes of the old tool until the next merge into dev",
}

export function missingPermissions(has: Record<string, string>, needed = APP_PERMISSIONS): string[] {
  const rank = (v: string | undefined) => (v === "write" || v === "admin" ? 2 : v === "read" ? 1 : 0)
  return Object.entries(needed)
    .filter(([k, v]) => rank(has[k]) < rank(v))
    .map(([k, v]) => `${k}: ${v}${has[k] ? ` (has ${has[k]})` : ""}`)
}
