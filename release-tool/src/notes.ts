// Pure parts of the release notes: which pull requests count, how they read, the bump, the title
// and the release body. Everything that talks to git or GitHub is in cli.ts.

import { labelOf, type Bump, type Category, type Config } from "./config.ts"
import { dockerTags, nextVersion } from "./version.ts"

export type PullRequest = {
  number: number
  title: string
  body: string | null
  labels: string[]
  author: string
  /** Logins of everyone who wrote a commit of the pull request, co-authors included. */
  contributors: string[]
  /** The issues of its `Issue: #N` lines (they link the issue, they never close it). */
  issues: { number: number; url: string }[]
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

const MERGE_SUBJECT = /^Merge pull request #(\d+) from /

/** Pull request numbers from merge commit subjects, oldest first, each once. */
export function mergedPullRequests(subjectsNewestFirst: string[]): number[] {
  const numbers: number[] = []
  for (const subject of [...subjectsNewestFirst].reverse()) {
    const match = MERGE_SUBJECT.exec(subject)
    if (match && !numbers.includes(Number(match[1]))) numbers.push(Number(match[1]))
  }
  return numbers
}

/** The pull request number of a merge commit subject, or null. */
export function pullRequestOfMerge(subject: string): number | null {
  const m = MERGE_SUBJECT.exec(subject)
  return m ? Number(m[1]) : null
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

/** The section of a pull request: a category, "hidden" or "unlabeled". The first category in config order wins. */
export function sectionOf(pr: Pick<PullRequest, "labels" | "author">, config: Config): Section {
  const category = config.categories.find((c) => pr.labels.includes(labelOf(config, c.id)))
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

/** The scope and the text of a title like `learning: Show the forecast`; scope null without a known one. */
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

export type Advisory = { id: string; url: string; credits: string[] | null }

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

/** Everyone to thank for a pull request: its author, commit authors, co-authors and reporters, without maintainers and bots. */
export function thanksOf(pr: PullRequest, config: Config, owner: string): string[] {
  const skip = new Set([owner, ...config.maintainers].map((l) => l.toLowerCase()))
  const seen = new Set<string>()
  const out: string[] = []
  const credited = (pr.advisories ?? []).flatMap((a) => a.credits ?? [])
  for (const login of [pr.author, ...pr.contributors, ...reportedBy(pr.body), ...credited]) {
    const key = login.toLowerCase()
    if (skip.has(key) || isBot(key) || seen.has(key)) continue
    seen.add(key)
    out.push(login)
  }
  return out
}

/** The lines of one pull request in the notes, with its scope, its issues, advisories and number, and the thanks. */
export function entriesOf(pr: PullRequest, config: Config, repo: string, owner: string): string[] {
  const { scope, text: title } = splitTitle(pr.title, config)
  const section = sectionOf(pr, config)
  const own = typeof section === "object" ? section.scope : undefined
  // `(Issue #12, GHSA-…, PR #34) Thanks @a, @b`: the issues and advisories first, the pull request
  // always, each a link; the thanks only when there is someone to thank.
  const issues = pr.issues.map((i) => `[#${i.number}](${i.url})`)
  const refs = [
    ...(issues.length ? [`${issues.length > 1 ? "Issues" : "Issue"} ${issues.join(", ")}`] : []),
    ...(pr.advisories ?? []).map((a) => `[${a.id}](${a.url})`),
    `PR [#${pr.number}](https://github.com/${repo}/pull/${pr.number})`,
  ]
  const people = thanksOf(pr, config, owner)
  const tail = ` (${refs.join(", ")})${people.length ? ` Thanks ${people.map((p) => `@${p}`).join(", ")}` : ""}`
  const lines = changelogSection(pr.body).map((line) => splitTitle(line, config))
  // A line of the `## Changelog` section may name its own scope; otherwise it takes the title's.
  return (lines.length ? lines : [{ scope: null, text: title }]).map((line) => {
    const named = line.scope ?? scope
    const s = named === own ? null : named
    return `- ${s ? `**${s}**: ` : ""}${line.text}${tail}`
  })
}

export type NotesSection = { id: string; title: string; bump: Bump; prs: PullRequest[]; entries: string[] }

/** The visible sections in config order, the unlabeled pull requests last. Empty sections are left out. */
export function sections(prs: PullRequest[], config: Config, repo: string, owner: string): NotesSection[] {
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
      return { ...s, prs: sorted, entries: sorted.flatMap((pr) => entriesOf(pr, config, repo, owner)) }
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

/** The notices at the top of a release: the breaking changes, then other update notes. */
export function notices(prs: PullRequest[], config: Config): string[] {
  const out: { breaking: boolean; text: string }[] = []
  for (const pr of prs.filter((p) => isChange(p, config))) {
    const text = breakingText(pr.body)
    if (text) out.push({ breaking: pr.labels.includes(breakingLabel(config)), text })
  }
  return [...out.filter((n) => n.breaking), ...out.filter((n) => !n.breaking)].map((n) => {
    const [first, ...rest] = n.text.split("\n")
    const head = `> ⚠️ **${n.breaking ? "Breaking" : "Before updating"}:** ${first}`
    return [head, ...rest.map((l) => (l ? `> ${l}` : ">"))].join("\n")
  })
}

/** The Docker section at the end of a release body: the image of the version, its other tags and the platforms. */
export function dockerSection(version: string, docker: Config["docker"]): string | null {
  if (!docker || !docker.images.length) return null
  const [tag, ...others] = dockerTags(version)
  const images = docker.images.map((image) => `\`${image}:${tag}\``).join(", ")
  return [
    "### 🐳 Docker",
    "",
    `- **${docker.images.length > 1 ? "Images" : "Image"}**: ${images}`,
    `- **Also tagged as**: ${others.map((t) => `\`${t}\``).join(", ")}`,
    ...(docker.platforms.length ? [`- **Platforms**: ${docker.platforms.join(", ")}`] : []),
  ].join("\n")
}

/** The subtitle as the heading on top of the release body, when there is one. */
export function subtitleHeading(subtitle: string | null): string[] {
  return subtitle ? [`## ${subtitle}`, ""] : []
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
 * The body of a release: the subtitle, the intro the owner wrote, the notices, then "What's
 * Changed" with the sections and the Docker section.
 */
export function renderBody(list: NotesSection[], notesOnTop: string[], version: string, config: Config, subtitle: string | null = null, intro: string | null = null): string {
  const out: string[] = [...subtitleHeading(subtitle)]
  if (intro) out.push(intro, "")
  for (const n of notesOnTop) out.push(n, "")
  if (list.length) out.push("## What's Changed", "")
  for (const s of list) out.push(`### ${s.title}`, "", ...s.entries, "")
  if (!list.length) out.push("Maintenance release without user-facing changes.", "")
  const docker = dockerSection(version, config.docker)
  if (docker) out.push(docker)
  return out.join("\n").trimEnd() + "\n"
}

/** The body of the first release: the subtitle, a hand-written overview and the Docker section. */
export function renderInitialBody(overview: string, version: string, config: Config, subtitle: string | null = null, intro: string | null = null): string {
  const docker = dockerSection(version, config.docker)
  return `${subtitle ? `## ${subtitle}\n\n` : ""}${intro ? `${intro}\n\n` : ""}${overview.trim()}\n${docker ? `\n${docker}\n` : ""}`
}

/**
 * The automatic subtitle of a release: the texts of its feature titles (without scope) in the
 * order of the notes. Only titles of at most `subtitle.titleLength` characters are used, never cut;
 * at most `subtitle.features` of them, as many as fit in `subtitle.maxLength` with " and more" when
 * some are left out. Null without a short enough feature title.
 */
export function autoSubtitle(list: NotesSection[], config: Config): string | null {
  const features = list.find((s) => s.id === "feature")?.prs ?? []
  const texts = features.map((pr) => splitTitle(pr.title, config).text.replace(/[.\s]+$/, ""))
  const { features: count, maxLength, titleLength } = config.subtitle
  const short = texts.filter((t) => t.length <= titleLength)
  const picked: string[] = []
  for (const text of short) {
    if (picked.length >= count) break
    const next = [...picked, text]
    const more = texts.length > next.length ? " and more" : ""
    if (next.join(", ").length + more.length > maxLength) break
    picked.push(text)
  }
  if (!picked.length) return null
  return picked.join(", ") + (texts.length > picked.length ? " and more" : "")
}

/**
 * What the title of a release pull request names: `Release - Device pairing`, `Release: Device
 * pairing`, `Release Device pairing` or with a version, `Release v1.2.0 - Device pairing`,
 * `v1.2.0 - Device pairing`. The version is optional (the version file decides it); a title that
 * does not start with `Release` or a version (`Dev`), and plain `Release`, name nothing.
 */
export function parseReleasePullRequestTitle(title: string): { version: string | null; subtitle: string | null } {
  const t = title.trim()
  const release = /^release\b[\s:\u2013\u2014-]*(.*)$/i.exec(t)
  if (!release && !/^v?\d+\.\d+\.\d+/.test(t)) return { version: null, subtitle: null }
  const rest = release ? release[1] : t
  const versioned = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+(?:-[0-9A-Za-z.]+)*)?)(?![\w.])[\s:\u2013\u2014-]*(.*)$/.exec(rest)
  if (versioned) return { version: versioned[1], subtitle: versioned[2].trim() || null }
  return { version: null, subtitle: rest.trim() || null }
}

/** The subtitle a release pull request's title names, or null. */
export function subtitleFromPullRequestTitle(title: string): string | null {
  return parseReleasePullRequestTitle(title).subtitle
}

/** The version a release pull request's title names, or null. */
export function versionFromPullRequestTitle(title: string): string | null {
  return parseReleasePullRequestTitle(title).version
}

/**
 * The message of the annotated release tag: `vX.Y.Z - <subtitle>`. A prerelease without a subtitle
 * says what it is a prerelease of (`v1.2.0-beta.1 - Beta of v1.2.0`), a release without one is the
 * tag alone.
 */
export function tagMessage(version: string, subtitle: string | null): string {
  const tag = releaseTitle(version)
  if (subtitle) return `${tag} - ${subtitle}`
  const pre = /^v?(\d+\.\d+\.\d+)-([A-Za-z]+)/.exec(version)
  if (pre) return `${tag} - ${pre[2][0].toUpperCase()}${pre[2].slice(1)} of v${pre[1]}`
  return tag
}

/** The title of a release: always the tag `vX.Y.Z`. The subtitle is the heading on top of the body. */
export function releaseTitle(version: string): string {
  return `v${version.replace(/^v/, "")}`
}
