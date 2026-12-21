// The release tool. Runs in the repository it releases (the working directory), with Node 24 and
// no dependencies:
//
//   node release-tool/src/cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write]
//   node release-tool/src/cli.ts release-info [--dry-run] [--tag vX.Y.Z] [--out dir]
//   node release-tool/src/cli.ts check-pr
//   node release-tool/src/cli.ts labels
//
// prepare runs locally with a logged-in GitHub CLI, the rest in GitHub Actions (the reusable
// workflows of this repository). See README.md.

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { labelOf, loadConfig, type Config } from "./config.ts"
import {
  advisoryIds,
  advisoryUrl,
  autoSubtitle,
  bumpOf,
  coAuthors,
  isBot,
  isChange,
  labelProblem,
  mergedPullRequests,
  notices,
  pullRequestOfMerge,
  releaseTitle,
  renderBody,
  renderInitialBody,
  sections,
  subtitleFromPullRequestTitle,
  titleProblem,
  versionFromPullRequestTitle,
  type PullRequest,
} from "./notes.ts"
import {
  channelOf,
  compareVersions,
  dockerTags,
  highestTag,
  isPrerelease,
  isVersion,
  nextPrerelease,
  nextVersion,
  pathOf,
  previousTag,
  readVersion,
  resolveVersion,
  writeVersion,
} from "./version.ts"

const root = process.cwd()
const config: Config = loadConfig(root)

function run(cmd: string, args: string[], input?: string): string {
  return execFileSync(cmd, args, { cwd: root, encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 }).trim()
}

function gh<T>(args: string[], body?: unknown): T {
  const out = run("gh", ["api", ...args, ...(body === undefined ? [] : ["--input", "-"])], body === undefined ? undefined : JSON.stringify(body))
  return (out ? JSON.parse(out) : null) as T
}

function repository(): string {
  return process.env.GITHUB_REPOSITORY ?? run("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])
}

function summary(text: string): void {
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
}

function output(values: Record<string, string>): void {
  const file = process.env.GITHUB_OUTPUT
  if (!file) return
  for (const [k, v] of Object.entries(values)) {
    // The heredoc form takes any value, also one with a newline.
    const marker = `EOF_${Math.random().toString(36).slice(2)}`
    fs.appendFileSync(file, `${k}<<${marker}\n${v}\n${marker}\n`)
  }
}

function fail(message: string): never {
  console.error(`::error::${message}`)
  process.exit(1)
}

function event<T>(): T {
  const file = process.env.GITHUB_EVENT_PATH
  if (!file) throw new Error("GITHUB_EVENT_PATH is not set: this command runs in GitHub Actions.")
  return JSON.parse(fs.readFileSync(file, "utf8")) as T
}

type ApiCommit = { author: { login: string } | null; commit: { message: string } }
type ApiPull = {
  number: number
  title: string
  body: string | null
  labels: { name: string }[]
  user: { login: string; type: string }
  head: { ref: string }
  base: { ref: string }
}

function authorOf(user: ApiPull["user"]): string {
  return user.type === "Bot" && !isBot(user.login) ? `${user.login}[bot]` : user.login
}

/** The issues a pull request closes, from GitHub's closing references (`Fixes #12` and the sidebar). */
function closingIssues(repo: string, n: number): { number: number; url: string }[] {
  const out = run("gh", ["pr", "view", String(n), "--repo", repo, "--json", "closingIssuesReferences", "--jq", ".closingIssuesReferences"])
  return (JSON.parse(out || "[]") as { number: number; url: string }[]).map((i) => ({ number: i.number, url: i.url }))
}

/** Advisories whose credits could not be read, for the run summary. */
const unreadAdvisories: { pr: number; id: string }[] = []

/**
 * The logins GitHub credits on a repository security advisory. A published one is readable with
 * any token; a draft only with a token that may read the repository's security advisories
 * (GH_ADVISORY_TOKEN, for example a GitHub App token; the workflow token of GitHub Actions cannot).
 * Null when it cannot be read.
 */
function advisoryCredits(repo: string, id: string): string[] | null {
  const token = process.env.GH_ADVISORY_TOKEN || process.env.GH_TOKEN
  try {
    const out = execFileSync("gh", ["api", `repos/${repo}/security-advisories/${id}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, ...(token ? { GH_TOKEN: token } : {}) },
    })
    const advisory = JSON.parse(out) as { credits_detailed?: { user?: { login?: string } }[]; credits?: { login?: string }[] }
    const logins = [...(advisory.credits_detailed ?? []).map((c) => c.user?.login), ...(advisory.credits ?? []).map((c) => c.login)]
    return [...new Set(logins.filter((l): l is string => !!l))]
  } catch {
    return null
  }
}

function pullRequest(repo: string, n: number): PullRequest {
  const pr = gh<ApiPull>([`repos/${repo}/pulls/${n}`])
  return {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    labels: pr.labels.map((l) => l.name),
    author: authorOf(pr.user),
    contributors: gh<ApiCommit[]>([`repos/${repo}/pulls/${n}/commits?per_page=100`]).flatMap((c) => [
      ...(c.author?.login ? [c.author.login] : []),
      ...coAuthors(c.commit.message),
    ]),
    issues: closingIssues(repo, n),
    advisories: advisoryIds(pr.body).map((id) => {
      const credits = advisoryCredits(repo, id)
      if (credits === null) unreadAdvisories.push({ pr: n, id })
      return { id, url: advisoryUrl(repo, id), credits }
    }),
    headRef: pr.head.ref,
    baseRef: pr.base.ref,
  }
}

function tags(): string[] {
  return run("git", ["tag", "--list", "v[0-9]*"]).split("\n").filter((t) => t && isVersion(t))
}

/** The pull requests merged in `range` (`v1.0.0..HEAD`, or `HEAD` for the whole history), oldest first. */
function pullRequestsIn(repo: string, range: string): PullRequest[] {
  const subjects = run("git", ["log", "--merges", "--format=%s", range]).split("\n")
  return mergedPullRequests(subjects).map((n) => pullRequest(repo, n))
}

function currentVersion(): string {
  const file = config.versionFiles[0]
  return readVersion(fs.readFileSync(path.join(root, pathOf(file)), "utf8"), file)
}

type Notes = { version: string; title: string; body: string; autoTitle: string; prs: PullRequest[]; since: string | null }

/**
 * The notes of `version` from the pull requests merged after `since` up to `head`. Without `since`
 * (no earlier release) the overview in `initialRelease`, or every merged pull request without one.
 */
function notesFor(repo: string, version: string, since: string | null, head: string, subtitle: string | null): Notes {
  if (!since && config.initialRelease) {
    const overview = fs.readFileSync(path.join(root, config.initialRelease), "utf8")
    const title = releaseTitle(version, subtitle)
    return { version, title, autoTitle: releaseTitle(version, null), body: renderInitialBody(overview, version, config), prs: [], since }
  }
  const prs = pullRequestsIn(repo, since ? `${since}..${head}` : head)
  for (const { pr, id } of unreadAdvisories) {
    console.log(`::warning::The credits of ${id} (#${pr}) could not be read, so nobody is thanked for it. Add a \`Reported-by: @login\` line to #${pr}, or give the release a token that may read security advisories (GH_ADVISORY_TOKEN).`)
    summary(`⚠️ Credits of ${id} (#${pr}) not readable: add \`Reported-by: @login\` to #${pr} for the thanks.`)
  }
  const list = sections(prs, config, repo, repo.split("/")[0])
  const auto = autoSubtitle(list, config)
  return {
    version,
    title: releaseTitle(version, subtitle ?? auto),
    autoTitle: releaseTitle(version, auto),
    body: renderBody(list, notices(prs, config), version, config),
    prs,
    since,
  }
}

function unlabeledOf(prs: PullRequest[]): string {
  return prs
    .filter((pr) => isChange(pr, config) && labelProblem(pr, config))
    .map((pr) => `#${pr.number}`)
    .join(", ")
}

/**
 * Sets the version of the next release in every version file, on the dev branch before the
 * release pull request. `auto` (the default) takes the step the changelog labels of the pull
 * requests merged since the last release ask for; a breaking change is a minor step, a major step
 * is only ever chosen by hand (`major` or an exact version). `--beta` makes it the next
 * `-beta.N` of that version. Without `--write` it only prints the version, the title and the notes.
 */
function prepare(wanted: string, beta: boolean, write: boolean): void {
  if (beta && !config.prerelease) fail("Prereleases are off for this repository (`prerelease` in .github/release.json).")
  const repo = repository()
  const all = tags()
  const lastRelease = highestTag(all, true)
  const current = currentVersion()
  let version: string
  if (!lastRelease) {
    version = wanted === "auto" ? current : resolveVersion(wanted, current)
  } else {
    const prs = pullRequestsIn(repo, `${lastRelease}..HEAD`)
    const bump = bumpOf(sections(prs, config, repo, repo.split("/")[0]))
    if (wanted === "auto") {
      if (!bump) return summary(`Nothing to release since ${lastRelease}: no pull request with a changelog label for the notes.`)
      version = nextVersion(lastRelease, bump)
    } else version = resolveVersion(wanted, lastRelease)
    const unlabeled = unlabeledOf(prs)
    if (unlabeled) summary(`Without a changelog label (listed under ${config.unlabeled.title}): ${unlabeled}`)
  }
  if (beta) version = nextPrerelease(version, all)
  const last = highestTag(all)
  if (last && compareVersions(version, last) <= 0) fail(`${version} is not above the last tag ${last}.`)
  if (all.includes(`v${version}`)) fail(`v${version} is tagged already.`)

  const notes = notesFor(repo, version, previousTag(all, version), "HEAD", null)
  summary(`Version ${version} (now ${current}), ${notes.since ? `${notes.prs.length} pull requests since ${notes.since}` : "first release"}.`)
  summary(`Title: ${notes.autoTitle}`)
  summary(`Release pull request title: Release ${notes.autoTitle} (change the part after the dash to change the title of the release)`)
  if (!write) return console.log(`\n${notes.body}`)
  for (const file of config.versionFiles) {
    const full = path.join(root, pathOf(file))
    fs.writeFileSync(full, writeVersion(fs.readFileSync(full, "utf8"), file, version))
  }
  summary(`Set the version to ${version} in ${config.versionFiles.map(pathOf).join(", ")}. Commit it to ${config.devBranch} and open the release pull request.`)
}

/**
 * On the release branch: whether HEAD is a release still to publish. It is when the version file
 * names a version without a tag yet. Writes the notes, title and Docker tags into `out` and the
 * outputs `release`, `tag`, `version`, `prerelease`, `title`, `docker-tags`, `latest` to
 * GITHUB_OUTPUT. With `--tag` it computes the notes of a published tag again (to compare), with
 * `--dry-run` it also computes them when the version is tagged already.
 */
function releaseInfo(dryRun: boolean, tagArg: string | null, out: string): void {
  const ref = process.env.GITHUB_REF
  if (!dryRun && ref && ref !== `refs/heads/${config.releaseBranch}`) fail(`Releases are published from ${config.releaseBranch} only, this run is on ${ref}. Use dry-run elsewhere.`)
  const repo = repository()
  const all = tags()
  let version = tagArg ? tagArg.replace(/^v/, "") : currentVersion()
  let head = "HEAD"
  if (tagArg) {
    if (!all.includes(`v${version}`)) fail(`There is no tag v${version}.`)
    head = `v${version}`
  } else if (all.includes(`v${version}`)) {
    if (!dryRun) {
      summary(`v${version} is released already: nothing to publish.`)
      return output({ release: "false" })
    }
    head = `v${version}`
    summary(`v${version} is released already: the dry run computes its notes again.`)
  }
  if (!isVersion(version)) fail(`Not a version: ${version}`)
  if (isPrerelease(version) && !config.prerelease) fail(`${version} is a prerelease, but prereleases are off (\`prerelease\` in .github/release.json).`)
  const last = highestTag(all.filter((t) => t !== `v${version}`))
  if (head === "HEAD" && last && compareVersions(version, last) <= 0) fail(`${version} is not above the last tag ${last}. Run the prepare command on ${config.devBranch} first.`)

  // The title of the release pull request this commit merged may name the subtitle.
  const subject = run("git", ["log", "-1", "--format=%s", head])
  const prNumber = pullRequestOfMerge(subject)
  let subtitle: string | null = null
  if (prNumber) {
    const title = gh<ApiPull>([`repos/${repo}/pulls/${prNumber}`]).title
    const named = versionFromPullRequestTitle(title)
    if (named && named !== version) console.log(`::warning::The release pull request #${prNumber} names ${named}, the version file ${version}; the version file wins.`)
    subtitle = subtitleFromPullRequestTitle(title)
    if (subtitle) summary(`Subtitle from the title of #${prNumber}: ${subtitle}`)
  }

  const notes = notesFor(repo, version, previousTag(all, version), head, subtitle)
  const docker = dockerTags(version)
  const tag = `v${version}`
  const dir = path.resolve(root, out)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "notes.md"), notes.body)
  fs.writeFileSync(path.join(dir, "title.txt"), `${notes.title}\n`)
  fs.writeFileSync(path.join(dir, "docker-tags.txt"), `${docker.join("\n")}\n`)
  summary(`## ${notes.title}\n\n${notes.body}`)
  output({
    release: "true",
    tag,
    version,
    prerelease: String(isPrerelease(version)),
    channel: channelOf(version) ?? "",
    title: notes.title,
    "docker-tags": docker.join(" "),
  })
}

/** Checks a pull request: label, title and breaking section; a release pull request its version. */
function checkPr(): void {
  const { pull_request: api } = event<{ pull_request: ApiPull }>()
  const pr = { title: api.title, body: api.body ?? "", labels: api.labels.map((l) => l.name), author: authorOf(api.user) }
  if (api.head.ref === config.devBranch && api.base.ref === config.releaseBranch) return checkReleasePr(api.title)
  if ([config.devBranch, config.releaseBranch].includes(api.head.ref)) return console.log("Sync pull request: no label or title rules.")
  if (isBot(pr.author) && !labelProblem(pr, config)) return console.log("Pull request of a bot: it counts as internal.")
  const problems = [labelProblem(pr, config), titleProblem(pr, config)].filter(Boolean)
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length) process.exit(1)
  console.log("Changelog label and title are fine.")
}

/** A release pull request needs a version above the last tag; its title may name the subtitle. */
function checkReleasePr(title: string): void {
  const all = tags()
  const version = currentVersion()
  const last = highestTag(all)
  if (last && compareVersions(version, last) <= 0) fail(`${pathOf(config.versionFiles[0])} still says ${version}, the last tag is ${last}. Run the prepare command on ${config.devBranch} first.`)
  if (isPrerelease(version) && !config.prerelease) fail(`${version} is a prerelease, but prereleases are off for this repository.`)
  const named = versionFromPullRequestTitle(title)
  if (named && named !== version) fail(`The title names ${named}, but the version is ${version}. Write \`Release v${version}\` or \`Release v${version} - <subtitle>\`.`)
  const subtitle = subtitleFromPullRequestTitle(title)
  summary(`Release pull request for v${version}.`)
  summary(subtitle ? `Title of the release: ${releaseTitle(version, subtitle)}` : `Title of the release: the automatic one (\`pnpm release:preview\` shows it); write \`Release v${version} - <subtitle>\` to choose it.`)
}

/** Creates or updates the changelog labels of the config in the repository. */
function labels(): void {
  const repo = repository()
  for (const l of [...config.categories, ...config.hidden]) {
    run("gh", ["label", "create", labelOf(config, l.id), "--repo", repo, "--color", l.color, "--description", l.description, "--force"])
    console.log(`label ${labelOf(config, l.id)}`)
  }
}

function option(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i > 0 ? (process.argv[i + 1] ?? null) : null
}

const command = process.argv[2]
const positional = process.argv.slice(3).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--tag") && !all[i - 1]?.startsWith("--out"))
if (command === "prepare") prepare(positional[0] ?? "auto", process.argv.includes("--beta"), process.argv.includes("--write"))
else if (command === "release-info") releaseInfo(process.argv.includes("--dry-run"), option("--tag"), option("--out") ?? ".release")
else if (command === "check-pr") checkPr()
else if (command === "labels") labels()
else {
  console.error("usage: cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write] | release-info [--dry-run] [--tag vX.Y.Z] [--out dir] | check-pr | labels")
  process.exit(2)
}
