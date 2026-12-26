// Pure parts of the release notes: which pull requests count, how they read, the bump, the title
// and the release body. Everything that talks to git or GitHub is in cli.ts.

import { labelOf, type Bump, type Category, type Config, type DockerImage } from "./config.ts"
import { dockerTags, nextVersion } from "./version.ts"

export type PullRequest = {
  number: number
  title: string
  body: string | null
  labels: string[]
  author: string
  /** Logins of everyone who wrote a commit of the pull request (merge commits left out), co-authors included. */
  contributors: string[]
  /** The issues of its `Issue: #N` lines (they link the issue, they never close it), with who opened each. */
  issues: { number: number; url: string; author?: string | null }[]
  /**
   * The security advisories of `Advisory: GHSA-...` lines, with the logins GitHub credits on each.
   * `credits` is null when the advisory could not be read (a draft the token cannot see).
   */
  advisories?: Advisory[]
  headRef: string
  baseRef: string
}

/**
 * The pull request body without HTML comments (the template's hints). Repeated until nothing is
 * left, so a comment hidden inside another one (`<!-<!-- -->- -->`) cannot survive the removal.
 */
export function withoutComments(body: string): string {
  let text = body
  for (;;) {
    const next = text.replace(/<!--[\s\S]*?-->/g, "")
    if (next === text) return text
    text = next
  }
}

// GitHub's default subject of a merge commit, or the pull request title with its number, when the
// repository sets the subject of merge commits to the title ("Add flags (#12)").
const MERGE_SUBJECT = /^Merge pull request #(\d+) from |^.+ \(#(\d+)\)$/

function numberOf(match: RegExpExecArray): number {
  return Number(match[1] ?? match[2])
}

/** Pull request numbers from the subjects of merge commits (`git log --merges`), oldest first, each once. */
export function mergedPullRequests(subjectsNewestFirst: string[]): number[] {
  const numbers: number[] = []
  for (const subject of [...subjectsNewestFirst].reverse()) {
    const match = MERGE_SUBJECT.exec(subject)
    if (match && !numbers.includes(numberOf(match))) numbers.push(numberOf(match))
  }
  return numbers
}

/** The pull request number of a merge commit subject, or null. */
export function pullRequestOfMerge(subject: string): number | null {
  const m = MERGE_SUBJECT.exec(subject)
  return m ? numberOf(m) : null
}

/** True for a pull request that is a change of its own, not a release or a sync between the long-lived branches. */
export function isChange(pr: PullRequest, config: Config): boolean {
  return ![config.devBranch, config.releaseBranch].includes(pr.headRef)
}

/** True for a pull request opened by a bot (Dependabot, Renovate, ...). */
export function isBot(login: string): boolean {
  return login.toLowerCase().endsWith("[bot]")
}

export type Section = Category | "hidden" | "unlabeled"

/** Categories that win over the others when a pull request has several labels, whatever their order in the notes. */
const FIRST = ["breaking", "security"]

/**
 * The section of a pull request: a category, "hidden" or "unlabeled". With several labels,
 * `breaking` wins, then `security`, then the first category in config order.
 */
export function sectionOf(pr: Pick<PullRequest, "labels" | "author">, config: Config): Section {
  const ranked = [...config.categories].sort((a, b) => Number(FIRST.includes(b.id)) - Number(FIRST.includes(a.id)) || FIRST.indexOf(a.id) - FIRST.indexOf(b.id))
  const category = ranked.find((c) => pr.labels.includes(labelOf(config, c.id)))
  if (category) return category
  if (config.hidden.some((h) => pr.labels.includes(labelOf(config, h.id)))) return "hidden"
  return "unlabeled"
}

export function breakingLabel(config: Config): string {
  return labelOf(config, "breaking")
}

/** The headings of the section that tells what breaks and what to do. */
const BREAKING_HEADINGS = /^(breaking changes?|before updating|upgrade notes)$/i

/**
 * The lines of a description that are meant for the tool, not for readers: `Issue:`,
 * `Reported-by:`, `Advisory:`, `Co-authored-by:` and GitHub's closing keywords (`Fixes #12`).
 * They count wherever they stand, and never end up in a section's text.
 */
const META_LINE = /^\s*(?:(?:issues?|reported-by|advisor(?:y|ies)|co-authored-by)\s*:|(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*:?\s*(?:[\w.-]+\/[\w.-]+)?#\d+)/i

/** The lines under a heading of the description (`## <name>`), up to the next heading, without comments and meta lines. */
function sectionLines(body: string | null, heading: RegExp): string[] | null {
  if (!body) return null
  const lines = withoutComments(body).split(/\r?\n/).filter((line) => !META_LINE.test(line))
  const start = lines.findIndex((line) => {
    const m = /^#{2,6}\s+(.+?)\s*$/.exec(line.trim())
    return m !== null && heading.test(m[1])
  })
  if (start < 0) return null
  const end = lines.findIndex((line, i) => i > start && /^#{1,6}\s/.test(line.trim()))
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

/**
 * The text of a `## Breaking changes` section (or `## Before updating`, `## Upgrade notes`): what
 * someone running the software must know or do for this change. Its lines are kept, so lists and
 * paragraphs survive. Null when there is none.
 */
export function breakingText(body: string | null): string | null {
  const lines = sectionLines(body, BREAKING_HEADINGS)
  if (!lines) return null
  const text = lines.map((l) => l.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim()
  return text ? text : null
}

/**
 * The bullet lines of a `## Changelog` section in the pull request body, without their bullet.
 * Empty when there is no such section or it holds no bullets.
 */
export function changelogSection(body: string | null): string[] {
  const lines = sectionLines(body, /^changelog$/i)
  if (!lines) return []
  return lines.map((line) => /^\s*[-*]\s+(.+)$/.exec(line)?.[1].trim()).filter((l): l is string => !!l)
}

/** The message of the label check, or null when the labels are fine. */
export function labelProblem(pr: Pick<PullRequest, "labels" | "author" | "body">, config: Config): string | null {
  const section = sectionOf(pr, config)
  if (section === "unlabeled") {
    const names = [...config.categories.map((c) => c.id), ...config.hidden.map((h) => h.id)].map((id) => `\`${labelOf(config, id)}\``)
    return `Add one changelog label to this pull request: ${names.join(", ")}.`
  }
  if (pr.labels.includes(breakingLabel(config)) && !breakingText(pr.body)) {
    return "A breaking change needs a `## Breaking changes` section in the description: what breaks and what to do before or after updating."
  }
  return null
}

const TITLE_SCOPE = /^([a-z][a-z0-9-]*):\s+(.*)$/

/** The scope and the text of a title like `learning: Show the forecast`, scope null without a known one. */
export function splitTitle(title: string, config: Config): { scope: string | null; text: string } {
  const t = title.trim()
  const m = TITLE_SCOPE.exec(t)
  const known = [...config.scopes, ...config.internalScopes].some((s) => s.id === m?.[1]) || config.categories.some((c) => c.scope && c.scope === m?.[1])
  return m && known ? { scope: m[1], text: m[2].trim() } : { scope: null, text: t }
}

/**
 * The message of the title check, or null when the title can be a line in the release notes:
 * `<scope>: <Text>` with a scope of the config (an internal one only for internal pull requests;
 * no scope needed when the repository has none), the text starting with a capital letter, no tag
 * in brackets, no full stop.
 */
export function titleProblem(pr: Pick<PullRequest, "title" | "labels" | "author">, config: Config): string | null {
  const t = pr.title.trim()
  const section = sectionOf(pr, config)
  const internal = section === "hidden"
  const own = typeof section === "object" && section.scope ? [{ id: section.scope, description: section.title }] : []
  let text = t
  const ownScope = own.length ? new RegExp(`^${own[0].id}:\\s+(.*)$`).exec(t) : null
  if (ownScope) text = ownScope[1].trim()
  else if (config.scopes.length) {
    const allowed = internal ? [...config.scopes, ...config.internalScopes] : config.scopes
    const list = allowed.map((s) => `\`${s.id}\``).join(", ")
    const example = `\`${config.scopes[0].id}: Show ...\``
    const m = TITLE_SCOPE.exec(t)
    if (!m) return `Start the title with a scope, like ${example}. Scopes: ${list}.`
    if (!allowed.some((s) => s.id === m[1])) {
      return config.internalScopes.some((s) => s.id === m[1])
        ? `The scope \`${m[1]}\` is only for pull requests labelled \`${labelOf(config, config.hidden[0]?.id ?? "internal")}\`. Scopes: ${list}.`
        : `Unknown scope \`${m[1]}\`. Scopes: ${list}.`
    }
    text = m[2].trim()
  } else if (/^[a-z]+(\([^)]*\))?!?:\s/.test(t)) {
    return "Write the title without a type prefix like `feat:`."
  }
  if (/^\[[^\]]*\]/.test(text)) return "Write the title without a tag in brackets."
  if (!/^[A-Z0-9`"]/.test(text)) return "Start the text with a capital letter."
  if (/[.]$/.test(text)) return "Write the title without a full stop at the end."
  return null
}

/** A security advisory of the repository: `credits` and `severity` are null when it could not be read, `severity` also when none is set. */
export type Advisory = { id: string; url: string; credits: string[] | null; severity?: string | null }

const GHSA = /\bGHSA(?:-[0-9a-z]{4}){3}\b/gi

/** The advisory ids of `Advisory: GHSA-xxxx-xxxx-xxxx` lines in the description, each once, as GitHub writes them. */
export function advisoryIds(body: string | null): string[] {
  if (!body) return []
  const ids = [...withoutComments(body).matchAll(/^\s*advisor(?:y|ies):\s*(.+)$/gim)].flatMap((m) => [...m[1].matchAll(GHSA)].map((g) => `GHSA${g[0].slice(4).toLowerCase()}`))
  return [...new Set(ids)]
}

/** The page of a repository's security advisory. */
export function advisoryUrl(repo: string, id: string): string {
  return `https://github.com/${repo}/security/advisories/${id}`
}

/**
 * The issues of `Issue: #12` lines in the description (`Issues: #12, #15` too), each once, in
 * order. Unlike `Fixes #12` GitHub does not close them: the owner closes issues by hand.
 */
export function issueNumbers(body: string | null): number[] {
  if (!body) return []
  const numbers = [...withoutComments(body).matchAll(/^\s*issues?:\s*(.+)$/gim)].flatMap((m) => [...m[1].matchAll(/(?<![\w/])#(\d+)\b/g)].map((n) => Number(n[1])))
  return [...new Set(numbers)]
}

/** A line with a GitHub closing keyword (`Fixes #12`, `closes #3`), which would close the issue on merging into the default branch. */
export function closingKeyword(body: string | null): string | null {
  if (!body) return null
  return /^\s*((?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b\s*:?\s*(?:[\w.-]+\/[\w.-]+)?#\d+)/im.exec(withoutComments(body))?.[1] ?? null
}

/** The message of the description check, or null: an issue is named with `Issue: #N`, never with a closing keyword. */
export function bodyProblem(body: string | null): string | null {
  const closing = closingKeyword(body)
  if (!closing) return null
  const n = /#(\d+)/.exec(closing)![1]
  return `Write \`Issue: #${n}\` instead of \`${closing}\`: issues are closed by hand, and a closing keyword would close it.`
}

/** `Reported-by: @a, @b` lines in the pull request body (for example a security report), as logins. */
export function reportedBy(body: string | null): string[] {
  if (!body) return []
  const text = withoutComments(body)
  return [...text.matchAll(/^\s*reported-by:\s*(.+)$/gim)].flatMap((m) => [...m[1].matchAll(/@([\w-]+(?:\[bot\])?)/g)].map((u) => u[1]))
}

/** The GitHub login of a co-author from the noreply address GitHub gives every account, or null. */
export function loginFromEmail(email: string): string | null {
  return /^(?:\d+\+)?([\w-]+)@users\.noreply\.github\.com$/i.exec(email.trim())?.[1] ?? null
}

/** `Co-authored-by:` trailers of a commit message, as logins where the address tells. */
export function coAuthors(message: string): string[] {
  return [...message.matchAll(/^co-authored-by:.*<([^>]+)>\s*$/gim)].map((m) => loginFromEmail(m[1])).filter((l): l is string => l !== null)
}

/**
 * The logins of the commits of a pull request: each author and the co-authors of its message.
 * Merge commits are left out, and so are commits an earlier release holds already: a branch that
 * started from main, or was updated from it, carries commits of main that are not on dev, and
 * GitHub lists them as commits of the pull request although nobody wrote them for it.
 */
export function commitContributors(commits: { login: string | null; message: string; merge: boolean; released: boolean }[]): string[] {
  return commits.filter((c) => !c.merge && !c.released).flatMap((c) => [...(c.login ? [c.login] : []), ...coAuthors(c.message)])
}

/** `@a`, `@a and @b`, `@a, @b and @c`. */
export function nameList(logins: string[]): string {
  const names = logins.map((l) => `@${l}`)
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "")
}

function addOnce(out: string[], seen: Set<string>, login: string): void {
  const key = login.toLowerCase()
  if (seen.has(key)) return
  seen.add(key)
  out.push(login)
}

/**
 * Who wrote a pull request: its author first, then the authors and co-authors of its commits, each
 * once. Bots are left out unless one opened the pull request (Dependabot, say). The owner and the
 * maintainers are named like everyone else.
 */
export function authorsOf(pr: PullRequest): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  addOnce(out, seen, pr.author)
  for (const login of pr.contributors) if (!isBot(login)) addOnce(out, seen, login)
  return out
}

/**
 * Who asked for a pull request: whoever opened the issues of its `Issue:` lines, the logins of its
 * `Reported-by:` lines and the credits of its advisories, each once. Never its authors, the owner,
 * the maintainers or bots.
 */
export function reportersOf(pr: PullRequest, config: Config, owner: string): string[] {
  const seen = new Set([owner, ...config.maintainers, ...authorsOf(pr)].map((l) => l.toLowerCase()))
  const out: string[] = []
  const opened = pr.issues.map((i) => i.author).filter((l): l is string => !!l)
  const credited = (pr.advisories ?? []).flatMap((a) => a.credits ?? [])
  for (const login of [...opened, ...reportedBy(pr.body), ...credited]) if (!isBot(login)) addOnce(out, seen, login)
  return out
}

/** The ids of the sections whose reporters reported a problem, everyone else requested the change. */
const REPORTED = ["fix", "security"]

/**
 * The lines of one pull request in the notes, in the form of GitHub's own notes:
 * `- **scope**: Text (GHSA-…) by @a and @b in #163 reported by @c`. The advisories are links, the
 * pull request number and the logins stay bare, so GitHub shows them as references.
 */
export function entriesOf(pr: PullRequest, config: Config, owner: string): string[] {
  const { scope, text: title } = splitTitle(pr.title, config)
  const section = sectionOf(pr, config)
  const own = typeof section === "object" ? section.scope : undefined
  const advisories = (pr.advisories ?? []).map((a) => ` ([${a.id}](${a.url}))`).join("")
  const reporters = reportersOf(pr, config, owner)
  const verb = typeof section === "object" && REPORTED.includes(section.id) ? "reported" : "requested"
  const tail = `${advisories} by ${nameList(authorsOf(pr))} in #${pr.number}${reporters.length ? ` ${verb} by ${nameList(reporters)}` : ""}`
  const lines = changelogSection(pr.body).map((line) => splitTitle(line, config))
  // A line of the `## Changelog` section may name its own scope, otherwise it takes the title's.
  return (lines.length ? lines : [{ scope: null, text: title }]).map((line) => {
    const named = line.scope ?? scope
    const s = named === own ? null : named
    return `- ${s ? `**${s}**: ` : ""}${line.text}${tail}`
  })
}

export type NotesSection = { id: string; title: string; bump: Bump; prs: PullRequest[]; entries: string[] }

/** The visible sections in config order, the unlabeled pull requests last. Empty sections are left out. */
export function sections(prs: PullRequest[], config: Config, owner: string): NotesSection[] {
  const byId = new Map<string, NotesSection>()
  for (const c of config.categories) byId.set(c.id, { id: c.id, title: c.title, bump: c.bump, prs: [], entries: [] })
  byId.set("", { id: "", title: config.unlabeled.title, bump: config.unlabeled.bump, prs: [], entries: [] })
  for (const pr of prs.filter((p) => isChange(p, config))) {
    const section = sectionOf(pr, config)
    if (section === "hidden") continue
    byId.get(section === "unlabeled" ? "" : section.id)!.prs.push(pr)
  }
  // Grouped by scope in the order of the config, unknown scopes last.
  const scopeRank = (pr: PullRequest) => {
    const i = config.scopes.findIndex((s) => s.id === splitTitle(pr.title, config).scope)
    return i < 0 ? config.scopes.length : i
  }
  return [...byId.values()]
    .filter((s) => s.prs.length)
    .map((s) => {
      const sorted = [...s.prs].sort((a, b) => scopeRank(a) - scopeRank(b) || a.number - b.number)
      return { ...s, prs: sorted, entries: sorted.flatMap((pr) => entriesOf(pr, config, owner)) }
    })
}

const RANK: Record<Bump, number> = { patch: 0, minor: 1, major: 2 }

/** The largest bump the sections ask for, or null when there is nothing to release. */
export function bumpOf(list: NotesSection[]): Bump | null {
  return list.reduce<Bump | null>((max, s) => (max === null || RANK[s.bump] > RANK[max] ? s.bump : max), null)
}

/** The automatic next version: the largest bump of the sections on top of the last release. */
export function autoVersion(lastRelease: string, list: NotesSection[]): string | null {
  const bump = bumpOf(list)
  return bump ? nextVersion(lastRelease, bump) : null
}

/** The alert of a release that fixes a serious vulnerability of its own. */
export const SECURITY_ALERT = "> [!IMPORTANT]\n> This release contains important security fixes. Please update as soon as possible."

/** The severities of an advisory that bring the security notice on their own. */
export const NOTICE_SEVERITIES = ["high", "critical"]

/** The release labels that add or leave out the security notice whatever the severities say. */
export const SECURITY_NOTICE_LABEL = "security notice"
export const NO_SECURITY_NOTICE_LABEL = "no security notice"

/**
 * Whether a release gets the security notice, and the advisories whose severity is unknown (not
 * readable, or none set). The label `release: no security notice` on any pull request of the release
 * (the release preparation pull request, say) leaves it out, `release: security notice` adds it.
 * Without either, an advisory of the repository with a severity in NOTICE_SEVERITIES brings it. An
 * advisory of unknown severity never does. Every advisory is still listed in its section.
 */
export function securityNotice(prs: PullRequest[], config: Config): { show: boolean; unknown: string[] } {
  const labels = prs.flatMap((p) => p.labels)
  const advisories = prs.filter((p) => isChange(p, config)).flatMap((p) => p.advisories ?? [])
  const unknown = [...new Set(advisories.filter((a) => !a.severity).map((a) => a.id))]
  if (labels.includes(`${config.releaseLabelPrefix}${NO_SECURITY_NOTICE_LABEL}`)) return { show: false, unknown }
  if (labels.includes(`${config.releaseLabelPrefix}${SECURITY_NOTICE_LABEL}`)) return { show: true, unknown }
  return { show: advisories.some((a) => NOTICE_SEVERITIES.includes(a.severity ?? "")), unknown }
}

/** One note in an alert: its first line with a bold lead (`**Breaking:** …`), the rest as it is. */
function quoted(lead: string, text: string): string[] {
  const [first, ...rest] = text.split("\n")
  return [`> **${lead}:** ${first}`, ...rest.map((l) => (l ? `> ${l}` : ">"))]
}

/**
 * The notices at the top of a release, at most two GitHub alerts: the short `[!IMPORTANT]` security
 * notice when `securityNotice` says so, and below it one `[!WARNING]` with every breaking change and
 * then every before-updating note.
 */
export function notices(prs: PullRequest[], config: Config): string[] {
  const notes: { breaking: boolean; text: string }[] = []
  for (const pr of prs.filter((p) => isChange(p, config))) {
    const text = breakingText(pr.body)
    if (text) notes.push({ breaking: pr.labels.includes(breakingLabel(config)), text })
  }
  const ordered = [...notes.filter((n) => n.breaking), ...notes.filter((n) => !n.breaking)]
  const warning = ordered.length
    ? ["> [!WARNING]", ...ordered.flatMap((n, i) => [...(i ? [">"] : []), ...quoted(n.breaking ? "Breaking" : "Before updating", n.text)])].join("\n")
    : null
  return [...(securityNotice(prs, config).show ? [SECURITY_ALERT] : []), ...(warning ? [warning] : [])]
}

/**
 * The Docker section at the end of a release body: the images of the version, their other tags and
 * the platforms. Labelled images get a line each (`- **Lookup service**: \`…:v1.2.0\``), unlabelled
 * ones share one line.
 */
export function dockerSection(version: string, docker: Config["docker"]): string | null {
  if (!docker || !docker.images.length) return null
  const [tag, ...others] = dockerTags(version)
  const prerelease = version.includes("-")
  const all = docker.images.map((i) => (typeof i === "string" ? { image: i } : i) as Exclude<DockerImage, string>)
  const list = all.filter((i) => !(prerelease && i.stableOnly))
  const ref = (image: string) => `\`${image}:${tag}\``
  // Images with a fixed tag (a CI helper, say) come after the release's tags, which they do not carry.
  const versioned = list.filter((i) => !i.tag)
  const fixed = list.filter((i) => i.tag)
  const labelled = versioned.filter((i) => i.label)
  const plain = versioned.filter((i) => !i.label)
  if (!versioned.length && !fixed.length) return null
  return [
    "### 🐳 Docker",
    "",
    ...labelled.map((i) => `- **${i.label}**: ${ref(i.image)}`),
    ...(plain.length ? [`- **${plain.length > 1 ? "Images" : "Image"}**: ${plain.map((i) => ref(i.image)).join(", ")}`] : []),
    ...(versioned.length ? [`- **Also tagged as**: ${others.map((t) => `\`${t}\``).join(", ")}`] : []),
    ...fixed.map((i) => `- **${i.label ?? "Image"}**: \`${i.image}:${i.tag}\``),
    ...(docker.platforms.length ? [`- **Platforms**: ${docker.platforms.join(", ")}`] : []),
  ].join("\n")
}

/**
 * The free text on top of a release: the description of the release pull request without HTML
 * comments (the bot's hint is one). Null when nothing is left.
 */
export function releaseIntro(body: string | null): string | null {
  const text = withoutComments(body ?? "").trim()
  return text || null
}

/**
 * The body of a release: the intro the owner wrote (if any), the notices, then "What's Changed"
 * with the sections and the Docker section.
 */
export function renderBody(list: NotesSection[], notesOnTop: string[], version: string, config: Config, intro: string | null = null): string {
  const out: string[] = []
  // The alerts first, they are what a reader must not miss, then the intro of the release pull request.
  for (const n of notesOnTop) out.push(n, "")
  if (intro) out.push(intro, "")
  if (list.length) out.push("## What's Changed", "")
  for (const s of list) out.push(`### ${s.title}`, "", ...s.entries, "")
  if (!list.length) out.push("Maintenance release without user-facing changes.", "")
  const docker = dockerSection(version, config.docker)
  if (docker) out.push(docker)
  return out.join("\n").trimEnd() + "\n"
}

/** The body of the first release: the intro, a hand-written overview and the Docker section. */
export function renderInitialBody(overview: string, version: string, config: Config, intro: string | null = null): string {
  const docker = dockerSection(version, config.docker)
  return `${intro ? `${intro}\n\n` : ""}${overview.trim()}\n${docker ? `\n${docker}\n` : ""}`
}

const RELEASE_PULL_TITLE_FORM = /^release(?:\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?))?$/i

/**
 * The version the title of a release pull request names: `Release` names none, `Release v1.2.0`
 * (or `Release 1.2.0`) names one. Undefined for any other title: a release has no subtitle.
 */
export function releasePullRequestVersion(title: string): string | null | undefined {
  const m = RELEASE_PULL_TITLE_FORM.exec(title.trim())
  return m ? (m[1] ?? null) : undefined
}

/** The message of the release pull request's title check, or null when the title is `Release v<version>` (the bot's) or `Release`. */
export function releasePullRequestTitleProblem(title: string, version: string): string | null {
  const named = releasePullRequestVersion(title)
  if (named === undefined) return `Title the release pull request \`Release v${version}\` (the release bot sets it): a release has no subtitle. Text for the top of the release notes goes in the description.`
  if (named && named !== version) return `The title names ${named}, but the version is ${version}. Write \`Release v${version}\`, the release bot also sets it after the next merge into dev.`
  return null
}

/** The title of a release, and the message of its annotated tag: always `vX.Y.Z`. */
export function releaseTitle(version: string): string {
  return `v${version.replace(/^v/, "")}`
}
