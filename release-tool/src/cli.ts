// The release tool. Runs in the repository it releases (the working directory), with Node 24 and
// no dependencies:
//
//   node release-tool/src/cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write]
//   node release-tool/src/cli.ts release-info [--dry-run] [--tag vX.Y.Z] [--out dir]
//   node release-tool/src/cli.ts check-pr
//   node release-tool/src/cli.ts labels
//   node release-tool/src/cli.ts release-pr [--dry-run]
//   node release-tool/src/cli.ts comment-release --tag vX.Y.Z [--dry-run]
//   node release-tool/src/cli.ts remind-advisories --tag vX.Y.Z [--dry-run]
//   node release-tool/src/cli.ts bot-check [--dry-run]
//   node release-tool/src/cli.ts pr-guide [--dry-run]
//
// prepare runs locally with a logged-in GitHub CLI, the rest in GitHub Actions (the reusable
// workflows of this repository). See README.md.

import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import {
  isPending,
  manualComment,
  MANUAL_MARKER,
  missingPermissions,
  nextReleaseVersion,
  OPTIONAL_PERMISSIONS,
  OPTIONAL_LOSS,
  overrideOf,
  plan,
  prepareBody,
  PREPARE_MARKER,
  releasedComment,
  advisoryReminder,
  ADVISORY_REMINDER_MARKER,
  GUIDE_MARKER,
  guideComment,
  guideProblems,
  issuesOf,
  issuesToUnlabel,
  needsGuide,
  RELEASED_MARKER,
  RELEASE_PULL_HINT,
  releasePullTitle,
  releasePreviewComment,
  RELEASE_PREVIEW_MARKER,
  type Override,
} from "./bot.ts"
import { labelOf, loadConfig, type Config } from "./config.ts"
import {
  advisoryIds,
  advisoryUrl,
  bodyProblem,
  bumpOf,
  commitContributors,
  isBot,
  issueNumbers,
  isChange,
  labelProblem,
  mergedPullRequests,
  notices,
  securityNotice,
  pullRequestOfMerge,
  releaseIntro,
  releaseTitle,
  renderBody,
  renderInitialBody,
  sections,
  titleProblem,
  releasePullRequestTitleProblem,
  releasePullRequestVersion,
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

type ApiCommit = { sha: string; author: { login: string } | null; commit: { message: string }; parents: unknown[] }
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

/**
 * The issues of the `Issue: #N` lines of a pull request. A number that is no issue of the
 * repository (a typo, a pull request) is left out with a warning.
 */
function linkedIssues(repo: string, n: number, body: string | null): PullRequest["issues"] {
  return issueNumbers(body).flatMap((number) => {
    try {
      const issue = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/issues/${number}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as { html_url: string; pull_request?: unknown; user: ApiPull["user"] | null }
      if (!issue.pull_request) return [{ number, url: issue.html_url, author: issue.user ? authorOf(issue.user) : null }]
    } catch {
      // not found: warned below
    }
    console.log(`::warning::#${n} names #${number} in an \`Issue:\` line, which is no issue of ${repo}, it is left out.`)
    return []
  })
}

/** Advisories whose credits could not be read, for the run summary. */
const unreadAdvisories: { pr: number; id: string }[] = []

/**
 * The logins GitHub credits on a repository security advisory and its severity (`low`, `medium`,
 * `high`, `critical`, null when none is set). A published advisory is readable with any token, a
 * draft only with a token that may read the repository's security advisories (GH_ADVISORY_TOKEN,
 * for example the release bot's token with "Repository security advisories: read", the workflow
 * token of GitHub Actions cannot). Null when it cannot be read.
 */
function advisoryDetails(repo: string, id: string): { credits: string[]; severity: string | null } | null {
  const token = process.env.GH_ADVISORY_TOKEN || process.env.GH_TOKEN
  try {
    const out = execFileSync("gh", ["api", `repos/${repo}/security-advisories/${id}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, ...(token ? { GH_TOKEN: token } : {}) },
    })
    const advisory = JSON.parse(out) as { severity?: string | null; credits_detailed?: { user?: { login?: string } }[]; credits?: { login?: string }[] }
    const logins = [...(advisory.credits_detailed ?? []).map((c) => c.user?.login), ...(advisory.credits ?? []).map((c) => c.login)]
    return { credits: [...new Set(logins.filter((l): l is string => !!l))], severity: advisory.severity?.toLowerCase() || null }
  } catch {
    return null
  }
}

const pullRequests = new Map<string, PullRequest>()

/** Whether a commit is in `ref` (the tag of the previous release) already. False when the commit is not in the repository. */
function isReleased(sha: string, ref: string | null): boolean {
  if (!ref) return false
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", sha, ref], { cwd: root, stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

/** A merged pull request. `since` is the tag of the previous release: commits it holds already do not make anyone an author. */
function pullRequest(repo: string, n: number, since: string | null): PullRequest {
  const key = `${since ?? ""}#${n}`
  const known = pullRequests.get(key)
  if (known) return known
  const pr = gh<ApiPull>([`repos/${repo}/pulls/${n}`])
  const result: PullRequest = {
    number: pr.number,
    title: pr.title,
    body: pr.body,
    labels: pr.labels.map((l) => l.name),
    author: authorOf(pr.user),
    contributors: commitContributors(
      gh<ApiCommit[]>([`repos/${repo}/pulls/${n}/commits?per_page=100`]).map((c) => ({
        login: c.author?.login ?? null,
        message: c.commit.message,
        merge: c.parents.length > 1,
        released: isReleased(c.sha, since),
      })),
    ),
    issues: linkedIssues(repo, n, pr.body),
    advisories: advisoryIds(pr.body).map((id) => {
      const details = advisoryDetails(repo, id)
      if (details === null) unreadAdvisories.push({ pr: n, id })
      return { id, url: advisoryUrl(repo, id), credits: details?.credits ?? null, severity: details?.severity ?? null }
    }),
    headRef: pr.head.ref,
    baseRef: pr.base.ref,
  }
  pullRequests.set(key, result)
  return result
}

function tags(): string[] {
  return run("git", ["tag", "--list", "v[0-9]*"]).split("\n").filter((t) => t && isVersion(t))
}

/** The pull requests merged in `range` (`v1.0.0..HEAD`, or `HEAD` for the whole history), oldest first. */
function pullRequestsIn(repo: string, range: string): PullRequest[] {
  const subjects = run("git", ["log", "--merges", "--format=%s", range]).split("\n")
  const since = range.includes("..") ? range.split("..")[0] : null
  return mergedPullRequests(subjects).map((n) => pullRequest(repo, n, since))
}

function currentVersion(): string {
  const file = config.versionFiles[0]
  return readVersion(fs.readFileSync(path.join(root, pathOf(file)), "utf8"), file)
}

type Notes = { version: string; title: string; body: string; prs: PullRequest[]; since: string | null }

/**
 * The notes of `version` from the pull requests merged after `since` up to `head`. Without `since`
 * (no earlier release) the overview in `initialRelease`, or every merged pull request without one.
 */
function notesFor(repo: string, version: string, since: string | null, head: string, intro: string | null = null): Notes {
  if (!since && config.initialRelease) {
    const overview = fs.readFileSync(path.join(root, config.initialRelease), "utf8")
    return { version, title: releaseTitle(version), body: renderInitialBody(overview, version, config, intro), prs: [], since }
  }
  const prs = pullRequestsIn(repo, since ? `${since}..${head}` : head)
  for (const { pr, id } of unreadAdvisories) {
    console.log(`::warning::${id} (#${pr}) could not be read, so nobody is named for it and its severity is unknown. Add a \`Reported-by: @login\` line to #${pr}, or give the release a token that may read security advisories (GH_ADVISORY_TOKEN).`)
    summary(`⚠️ ${id} (#${pr}) not readable: add \`Reported-by: @login\` to #${pr} to name the reporter.`)
  }
  const notice = securityNotice(prs, config)
  for (const id of notice.unknown) {
    console.log(`::warning::The severity of ${id} is unknown, so it does not bring the security notice. Set the severity of the advisory, or add the label \`${config.releaseLabelPrefix}security notice\` to a pull request of the release.`)
    summary(`⚠️ Severity of ${id} unknown: no security notice for it. The label \`${config.releaseLabelPrefix}security notice\` forces one.`)
  }
  const list = sections(prs, config, repo.split("/")[0])
  return {
    version,
    title: releaseTitle(version),
    body: renderBody(list, notices(prs, config), version, config, intro),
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
 * requests merged since the last release ask for, a breaking change is a minor step, a major step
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
    const bump = bumpOf(sections(prs, config, repo.split("/")[0]))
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
  summary(`Title: ${notes.title}. Release pull request title: \`Release\`, text in its description goes on top of the notes, below the alerts.`)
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

  // The description of the release pull request this commit merged is the intro.
  const subject = run("git", ["log", "-1", "--format=%s", head])
  const prNumber = pullRequestOfMerge(subject)
  let intro: string | null = null
  if (prNumber) {
    const { title, body } = gh<ApiPull>([`repos/${repo}/pulls/${prNumber}`])
    intro = releaseIntro(body)
    if (intro) summary(`Intro from the description of #${prNumber}.`)
    const named = releasePullRequestVersion(title)
    if (named && named !== version) console.log(`::warning::The release pull request #${prNumber} names ${named}, the version file ${version}, the version file wins.`)
  }

  const notes = notesFor(repo, version, previousTag(all, version), head, intro)
  const docker = dockerTags(version)
  const tag = `v${version}`
  const dir = path.resolve(root, out)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "notes.md"), notes.body)
  fs.writeFileSync(path.join(dir, "title.txt"), `${notes.title}\n`)
  fs.writeFileSync(path.join(dir, "tag-message.txt"), `${notes.title}\n`)
  fs.writeFileSync(path.join(dir, "docker-tags.txt"), `${docker.join("\n")}\n`)
  summary(`# ${notes.title}\n\n${notes.body}`)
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

/** Checks a pull request: label, title, breaking section and no closing keyword, a release pull request its version. */
function checkPr(): void {
  const { pull_request: api } = event<{ pull_request: ApiPull }>()
  const pr = { title: api.title, body: api.body ?? "", labels: api.labels.map((l) => l.name), author: authorOf(api.user) }
  if (api.head.ref === config.devBranch && api.base.ref === config.releaseBranch) return checkReleasePr(api.title, api.body)
  if ([config.devBranch, config.releaseBranch].includes(api.head.ref)) return console.log("Sync pull request: no label or title rules.")
  const problems = [labelProblem(pr, config), titleProblem(pr, config), bodyProblem(pr.body)].filter(Boolean)
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length) process.exit(1)
  console.log("Changelog label and title are fine.")
}

/** A release pull request needs a version above the last tag and the title `Release vX.Y.Z` (or `Release`). */
function checkReleasePr(title: string, body: string | null): void {
  const all = tags()
  const version = currentVersion()
  const last = highestTag(all)
  if (last && compareVersions(version, last) <= 0) fail(`${pathOf(config.versionFiles[0])} still says ${version}, the last tag is ${last}. Run the prepare command on ${config.devBranch} first.`)
  if (isPrerelease(version) && !config.prerelease) fail(`${version} is a prerelease, but prereleases are off for this repository.`)
  const problem = releasePullRequestTitleProblem(title, version)
  if (problem) fail(problem)
  summary(`Release pull request for ${releaseTitle(version)}.`)
  summary(releaseIntro(body) ? "The description of this pull request goes on top of the release notes, below the alerts." : "No intro: text in the description of this pull request would go on top of the release notes, below the alerts.")
}

// ── Release bot ─────────────────────────────────────────────
// Runs in GitHub Actions with the token of the release bot (a GitHub App) as GH_TOKEN: pull requests
// and pushes made with the workflow token would start no checks.

type OpenPull = { number: number; title: string; body: string | null; html_url: string; labels: { name: string }[] }

function openPulls(repo: string, head: string, base: string): OpenPull[] {
  const owner = repo.split("/")[0]
  return gh<OpenPull[]>([`repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}&base=${encodeURIComponent(base)}&per_page=10`])
}

function hasComment(repo: string, issue: number, marker: string): boolean {
  const comments = gh<{ body: string | null }[][]>(["--paginate", "--slurp", `repos/${repo}/issues/${issue}/comments?per_page=100`]).flat()
  return comments.some((c) => (c.body ?? "").includes(marker))
}

function comment(repo: string, issue: number, body: string): void {
  gh([`repos/${repo}/issues/${issue}/comments`, "-X", "POST"], { body })
}

/** Writes the comment with `marker` on an issue or pull request: updates it when it is there, posts it once otherwise. */
function upsertComment(repo: string, issue: number, marker: string, body: string): "created" | "updated" | "unchanged" {
  const comments = gh<{ id: number; body: string | null }[][]>(["--paginate", "--slurp", `repos/${repo}/issues/${issue}/comments?per_page=100`]).flat()
  const mine = comments.find((c) => (c.body ?? "").includes(marker))
  if (!mine) {
    comment(repo, issue, body)
    return "created"
  }
  if (mine.body === body) return "unchanged"
  gh([`repos/${repo}/issues/comments/${mine.id}`, "-X", "PATCH"], { body })
  return "updated"
}

/** The git identity of the bot, from its slug (BOT_SLUG): commits then show the app as author. */
function botIdentity(): { name: string; email: string } {
  const slug = process.env.BOT_SLUG
  if (!slug) fail("BOT_SLUG is not set: the slug of the GitHub App (the app-slug output of actions/create-github-app-token).")
  const login = `${slug}[bot]`
  const id = gh<{ id: number }>([`users/${encodeURIComponent(login)}`]).id
  return { name: login, email: `${id}+${login}@users.noreply.github.com` }
}

function remoteSha(branch: string): string | null {
  const line = run("git", ["ls-remote", "--heads", "origin", `refs/heads/${branch}`])
  return line ? line.split(/\s+/)[0] : null
}

/**
 * After every push to dev (and when a `release: …` label changes): keeps the release preparation
 * pull request (`releasePrepareBranch` → dev) at the version of the next release, closes it when
 * nothing waits for a release, and opens the release pull request dev → main once a version on dev
 * waits for its release. With `--dry-run` it only says what it would do.
 */
function releasePr(dryRun: boolean): void {
  const repo = repository()
  const owner = repo.split("/")[0]
  const dev = config.devBranch
  const branch = config.releasePrepareBranch
  run("git", ["fetch", "--quiet", "--force", "--tags", "origin", `+refs/heads/${dev}:refs/remotes/origin/${dev}`])
  const branchSha = remoteSha(branch)
  if (branchSha) run("git", ["fetch", "--quiet", "--force", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
  run("git", ["checkout", "--quiet", "--detach", `origin/${dev}`])
  const devSha = run("git", ["rev-parse", "HEAD"])

  const all = tags()
  const devVersion = currentVersion()
  const preparePull = openPulls(repo, branch, dev)[0] ?? null
  const override: Override = preparePull ? overrideOf(preparePull.labels.map((l) => l.name), config) : { bump: null, beta: false }
  if (override.beta && !config.prerelease) summary(`⚠️ \`${config.releaseLabelPrefix}beta\` is ignored: prereleases are off (\`prerelease\` in .github/release.json).`)
  const stable = highestTag(all, true)
  const bump = stable ? bumpOf(sections(pullRequestsIn(repo, `${stable}..HEAD`), config, owner)) : null
  const next = nextReleaseVersion(all, devVersion, bump, override, config)
  const todo = plan(devVersion, all, next)
  summary(`${dev} is at ${devVersion}${isPending(devVersion, all) ? " (not released yet)" : ""}, last tag ${highestTag(all) ?? "none"}, next release ${next ?? "none"}${override.bump || override.beta ? ` (labels: ${[override.bump, override.beta ? "beta" : null].filter(Boolean).join(", ")})` : ""}.`)

  markWaitingIssues(repo, highestTag(all), dryRun)
  if (todo.releasePr) openReleasePull(repo, devVersion, all, dryRun)

  // Commits of someone else on the branch: leave it alone.
  const identity = dryRun && !process.env.BOT_SLUG ? null : botIdentity()
  const foreign = branchSha
    ? run("git", ["log", "--no-merges", "--format=%ae", `origin/${dev}..origin/${branch}`])
        .split("\n")
        .filter((e) => e && e !== identity?.email)
    : []
  const manual = identity !== null && foreign.length > 0

  if (!todo.prepare) {
    if (!preparePull && !branchSha) return summary("No release preparation pull request needed.")
    if (manual) return summary(`The release preparation branch has commits of others, it stays as it is.`)
    summary(`Closing the release preparation pull request${preparePull ? ` #${preparePull.number}` : ""}: ${next ? `${dev} is at ${devVersion} already` : "nothing to release"}.`)
    if (dryRun) return
    if (preparePull) {
      comment(repo, preparePull.number, next ? `Not needed any more: \`${dev}\` is at ${devVersion} already.` : "Nothing to release: no pull request since the last release asks for one.")
      gh([`repos/${repo}/pulls/${preparePull.number}`, "-X", "PATCH"], { state: "closed" })
    }
    if (branchSha) run("git", ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${branchSha}`, "origin", `:refs/heads/${branch}`])
    return
  }

  const version = todo.prepare
  if (manual) {
    summary(`The release preparation branch has commits of others (${[...new Set(foreign)].join(", ")}), the next release would be ${version}.`)
    if (!dryRun && preparePull && !hasComment(repo, preparePull.number, `${MANUAL_MARKER} ${version} -->`)) comment(repo, preparePull.number, manualComment(version, config))
    return
  }

  const notes = notesFor(repo, version, previousTag(all, version), "HEAD", null)
  const title = config.scopes.length || config.internalScopes.some((s) => s.id === "release") ? `release: Prepare v${version}` : `Prepare v${version}`
  const body = prepareBody(version, notes.title, notes.body, config, repo)

  // The branch is one commit of the bot on top of dev, rebuilt when dev moved or the version changed.
  const current = branchSha && run("git", ["rev-list", "--count", `origin/${dev}..origin/${branch}`]) === "1" && run("git", ["rev-parse", `origin/${branch}^`]) === devSha
    ? readVersion(run("git", ["show", `origin/${branch}:${pathOf(config.versionFiles[0])}`]), config.versionFiles[0])
    : null
  if (current === version) summary(`${branch} sets ${version} on the latest ${dev} already.`)
  else {
    summary(`${dryRun ? "Would set" : "Setting"} ${version} on ${branch} (on ${dev} ${devSha.slice(0, 7)}).`)
    if (!dryRun && identity) {
      for (const file of config.versionFiles) {
        const full = path.join(root, pathOf(file))
        fs.writeFileSync(full, writeVersion(fs.readFileSync(full, "utf8"), file, version))
      }
      run("git", ["add", "--", ...config.versionFiles.map(pathOf)])
      execFileSync("git", ["commit", "--quiet", "-m", `Set the version to ${version}`], {
        cwd: root,
        stdio: "inherit",
        env: { ...process.env, GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email },
      })
      run("git", ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${branchSha ?? ""}`, "origin", `HEAD:refs/heads/${branch}`])
    }
  }

  if (dryRun) return summary(`${preparePull ? `Would update #${preparePull.number}` : "Would open"}: ${title}\n\n${body}`)
  if (preparePull) {
    if (preparePull.title !== title || (preparePull.body ?? "").trim() !== body.trim()) gh([`repos/${repo}/pulls/${preparePull.number}`, "-X", "PATCH"], { title, body })
    summary(`Updated ${preparePull.html_url}`)
  } else {
    const created = gh<OpenPull>([`repos/${repo}/pulls`, "-X", "POST"], { title, body, head: branch, base: dev })
    gh([`repos/${repo}/issues/${created.number}/labels`, "-X", "POST"], { labels: [labelOf(config, config.hidden[0]?.id ?? "internal")] })
    summary(`Opened ${created.html_url}`)
  }
}

/** The labels of an issue, null when it cannot be read. */
function issueLabels(repo: string, n: number): string[] | null {
  try {
    return gh<{ labels: { name: string }[] }>([`repos/${repo}/issues/${n}`]).labels.map((l) => l.name)
  } catch {
    return null
  }
}

/**
 * Gives the issues of the `Issue:` lines of the pull requests merged into dev since the last tag the
 * next-release label (`status: next release`), so an issue shows that its fix waits for the next
 * release. Never closes an issue and writes no comment. A failure only warns.
 */
function markWaitingIssues(repo: string, last: string | null, dryRun: boolean): void {
  const label = config.nextReleaseLabel?.name
  if (!label) return
  try {
    const issues = issuesOf(pullRequestsIn(repo, last ? `${last}..HEAD` : "HEAD"), config)
    const missing = issues.filter((n) => !(issueLabels(repo, n) ?? [label]).includes(label))
    if (!missing.length) return summary(issues.length ? `The issues waiting for the next release have the label \`${label}\`: ${issues.map((n) => `#${n}`).join(", ")}.` : "No issue waits for the next release.")
    if (!dryRun) for (const n of missing) gh([`repos/${repo}/issues/${n}/labels`, "-X", "POST"], { labels: [label] })
    summary(`${dryRun ? "Would label" : "Labelled"} ${missing.map((n) => `#${n}`).join(", ")} \`${label}\`.`)
  } catch (error) {
    console.log(`::warning::The issues waiting for the next release could not be labelled: ${(error as Error).message.split("\n")[0]}`)
  }
}

/**
 * Opens the release pull request dev → main titled `Release vX.Y.Z` for the version on dev, or
 * brings the title of the open one in step when the version changed. The edit runs its title check again.
 */
function openReleasePull(repo: string, version: string, all: string[], dryRun: boolean): void {
  const open = openPulls(repo, config.devBranch, config.releaseBranch)[0]
  const title = releasePullTitle(version)
  if (open) {
    if (open.title === title) summary(`The release pull request is open: ${open.html_url}`)
    else if (dryRun) summary(`Would retitle the release pull request ${open.html_url} from "${open.title}" to "${title}".`)
    else {
      gh([`repos/${repo}/pulls/${open.number}`, "-X", "PATCH"], { title })
      summary(`Retitled the release pull request ${open.html_url}: ${title}`)
    }
    return previewOnReleasePull(repo, version, all, open, dryRun)
  }
  if (dryRun) return summary(`Would open the release pull request ${config.devBranch} → ${config.releaseBranch} for ${version}: ${title}`)
  const created = gh<OpenPull>([`repos/${repo}/pulls`, "-X", "POST"], { title, body: RELEASE_PULL_HINT, head: config.devBranch, base: config.releaseBranch })
  summary(`Opened the release pull request ${created.html_url}: ${title}`)
  previewOnReleasePull(repo, version, all, created, dryRun)
}

/**
 * The notes the release will get, as one comment of the bot on the release pull request, updated
 * on every run. The description of the pull request stays free for the intro, which the preview shows on top.
 */
function previewOnReleasePull(repo: string, version: string, all: string[], pull: OpenPull, dryRun: boolean): void {
  const notes = notesFor(repo, version, previousTag(all, version), "HEAD", releaseIntro(pull.body))
  const body = releasePreviewComment(notes.title, notes.body, repo)
  if (dryRun) return summary(`Would write the preview of ${notes.title} as a comment on ${pull.html_url}.`)
  const done = upsertComment(repo, pull.number, RELEASE_PREVIEW_MARKER, body)
  summary(`Preview comment on ${pull.html_url}: ${done}.`)
}

/**
 * After a release: comments "Released in vX.Y.Z" on every pull request merged since the tag before
 * it (not the release pull requests and not those of bots) and on the issues they close. A comment
 * that is there already is not written again, so a re-run is safe.
 */
function commentRelease(tag: string, dryRun: boolean): void {
  const repo = repository()
  // The tag was created by publishing, after the checkout.
  if (!tags().includes(tag)) run("git", ["fetch", "--quiet", "--force", "--tags", "origin"])
  const all = tags()
  if (!all.includes(tag)) fail(`There is no tag ${tag}.`)
  const since = previousTag(all, tag.replace(/^v/, ""))
  const numbers = mergedPullRequests(run("git", ["log", "--merges", "--format=%s", since ? `${since}..${tag}` : tag]).split("\n"))
  const url = `https://github.com/${repo}/releases/tag/${tag}`
  const targets = new Set<number>()
  const issues = new Set<number>()
  for (const n of numbers) {
    const pr = gh<ApiPull>([`repos/${repo}/pulls/${n}`])
    if (pr.head.ref === config.releasePrepareBranch || pr.head.ref === config.devBranch || pr.base.ref === config.releaseBranch) continue
    if (isBot(authorOf(pr.user))) continue
    targets.add(n)
    for (const issue of linkedIssues(repo, n, pr.body)) {
      targets.add(issue.number)
      issues.add(issue.number)
    }
  }
  const marker = `${RELEASED_MARKER} ${tag} -->`
  let written = 0
  for (const n of targets) {
    if (hasComment(repo, n, marker)) continue
    if (!dryRun) comment(repo, n, releasedComment(tag, url))
    written++
  }
  summary(`${dryRun ? "Would comment" : "Commented"} "Released in ${tag}" on ${written} of ${targets.size} pull requests and issues${since ? ` since ${since}` : ""}.`)
  unmarkReleasedIssues(repo, tag, [...issues], dryRun)
}

/**
 * After a release: takes the next-release label off its issues, unless a pull request merged into
 * dev after the release names the issue again (then it waits for the next release). The "Released
 * in" comment stays, the issue stays open. A failure only warns.
 */
function unmarkReleasedIssues(repo: string, tag: string, released: number[], dryRun: boolean): void {
  const label = config.nextReleaseLabel?.name
  if (!label || !released.length) return
  try {
    run("git", ["fetch", "--quiet", "origin", `+refs/heads/${config.devBranch}:refs/remotes/origin/${config.devBranch}`])
    const later = mergedPullRequests(run("git", ["log", "--merges", "--format=%s", `${tag}..origin/${config.devBranch}`]).split("\n"))
    const waiting = later.flatMap((n) => {
      const pr = gh<ApiPull>([`repos/${repo}/pulls/${n}`])
      return pr.base.ref === config.releaseBranch ? [] : issueNumbers(pr.body)
    })
    const done = issuesToUnlabel(released, waiting).filter((n) => (issueLabels(repo, n) ?? []).includes(label))
    if (!dryRun) for (const n of done) gh([`repos/${repo}/issues/${n}/labels/${encodeURIComponent(label)}`, "-X", "DELETE"])
    const kept = released.filter((n) => waiting.includes(n))
    summary(`${dryRun ? "Would take" : "Took"} \`${label}\` off ${done.length ? done.map((n) => `#${n}`).join(", ") : "no issue"}${kept.length ? `, ${kept.map((n) => `#${n}`).join(", ")} keep${kept.length > 1 ? "" : "s"} it for a pull request merged after ${tag}` : ""}.`)
  } catch (error) {
    console.log(`::warning::The label \`${label}\` could not be taken off the released issues: ${(error as Error).message.split("\n")[0]}`)
  }
}

/**
 * Checks that the GitHub App (APP_ID, PRIVATE_KEY) is installed on this repository with the
 * permissions the release bot needs.
 */
async function botCheck(dryRun: boolean): Promise<void> {
  const repo = repository()
  const appId = process.env.APP_ID
  const key = process.env.PRIVATE_KEY
  if (!appId || !key) fail("APP_ID and PRIVATE_KEY must be set (the variable RELEASE_BOT_CLIENT_ID, or RELEASE_BOT_APP_ID, and the secret RELEASE_BOT_PRIVATE_KEY).")
  const b64 = (v: string | Buffer) => Buffer.from(v).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }))}`
  let jwt: string
  try {
    jwt = `${unsigned}.${b64(crypto.sign("RSA-SHA256", Buffer.from(unsigned), key))}`
  } catch {
    fail("The private key cannot be read: paste the whole .pem file of the app (from -----BEGIN to -----END) into the secret.")
  }
  const res = await fetch(`https://api.github.com/repos/${repo}/installation`, {
    headers: { Authorization: `Bearer ${jwt}`, Accept: "application/vnd.github+json", "User-Agent": "skyfay-workflows-release-tool" },
  })
  if (res.status === 401) fail("GitHub refuses the app's credentials: check that the app id and the private key belong to the same app.")
  if (res.status === 404) fail(`The app is not installed on ${repo}: install it in the app's settings (Install App) for this repository.`)
  if (!res.ok) fail(`GitHub answered ${res.status} for the app's installation.`)
  const installation = (await res.json()) as { app_slug: string; permissions: Record<string, string>; repository_selection: string }
  const missing = missingPermissions(installation.permissions)
  const optional = missingPermissions(installation.permissions, OPTIONAL_PERMISSIONS)
  summary(`App ${installation.app_slug} is installed on ${repo} (${installation.repository_selection} repositories) with ${Object.entries(installation.permissions).map(([k, v]) => `${k}: ${v}`).join(", ")}.`)
  const fix = "Change them in the app's settings (Permissions & events), then accept the new permissions in the installation."
  for (const lack of optional) console.log(`::warning::The app ${installation.app_slug} lacks ${lack}: ${OPTIONAL_LOSS[lack.split(":")[0]]}. ${fix}`)
  if (missing.length) {
    // A dry run goes on, to show what the bot would do.
    console.log(`::${dryRun ? "warning" : "error"}::The app ${installation.app_slug} lacks permissions: ${missing.join(", ")}. ${fix}`)
    if (!dryRun) process.exit(1)
  }
}

/** Creates or updates the changelog labels of the config in the repository. */
function labels(): void {
  const repo = repository()
  for (const l of [...config.categories, ...config.hidden]) {
    run("gh", ["label", "create", labelOf(config, l.id), "--repo", repo, "--color", l.color, "--description", l.description, "--force"])
    console.log(`label ${labelOf(config, l.id)}`)
  }
  for (const l of config.releaseLabels) {
    const name = `${config.releaseLabelPrefix}${l.id}`
    run("gh", ["label", "create", name, "--repo", repo, "--color", l.color, "--description", l.description, "--force"])
    console.log(`label ${name}`)
  }
  if (config.nextReleaseLabel) {
    const l = config.nextReleaseLabel
    run("gh", ["label", "create", l.name, "--repo", repo, "--color", l.color, "--description", l.description, "--force"])
    console.log(`label ${l.name}`)
  }
}

/**
 * On a pull request of a contributor (pull_request_target): one comment of the bot that says what
 * the pull request lacks for the release notes, updated in place, and that all is set once nothing
 * is missing. Reads the pull request through the API and the repository's configuration from the
 * checkout of the base branch: the code of the pull request is never checked out or run.
 */
function prGuide(dryRun: boolean): void {
  const repo = repository()
  const owner = repo.split("/")[0]
  const { pull_request: payload } = event<{ pull_request: { number: number } }>()
  const pr = gh<ApiPull & { author_association: string; state: string }>([`repos/${repo}/pulls/${payload.number}`])
  const author = authorOf(pr.user)
  if (!needsGuide(author, pr.author_association, owner, config)) return summary(`#${pr.number} is by ${author} (${pr.author_association.toLowerCase()}), no guide.`)
  if (pr.state !== "open") return summary(`#${pr.number} is ${pr.state}, no guide.`)
  const problems = guideProblems({ title: pr.title, labels: pr.labels.map((l) => l.name), author }, config)
  const comments = gh<{ id: number; body: string | null }[][]>(["--paginate", "--slurp", `repos/${repo}/issues/${pr.number}/comments?per_page=100`]).flat()
  const mine = comments.find((c) => (c.body ?? "").includes(GUIDE_MARKER))
  const body = guideComment(author, owner, problems, !!mine, config, scopesLink(repo))
  if (!body) return summary(`#${pr.number} by ${author}: title and label are fine, no comment needed.`)
  if (mine?.body === body) return summary(`#${pr.number} by ${author}: the guide comment is up to date.`)
  if (dryRun) return summary(`Would ${mine ? "update" : "write"} the guide comment on #${pr.number}:\n\n${body}`)
  if (mine) gh([`repos/${repo}/issues/comments/${mine.id}`, "-X", "PATCH"], { body })
  else comment(repo, pr.number, body)
  summary(`${mine ? "Updated" : "Wrote"} the guide comment on #${pr.number} by ${author}.`)
}

/** Where a contributor finds the scopes: the "Pull request titles" section of the contributing guide, or the configuration. */
function scopesLink(repo: string): { name: string; url: string } {
  for (const file of ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md"]) {
    const full = path.join(root, file)
    if (!fs.existsSync(full)) continue
    const anchor = /^#+\s+Pull request titles\s*$/im.test(fs.readFileSync(full, "utf8")) ? "#pull-request-titles" : ""
    return { name: "contributing guide", url: `https://github.com/${repo}/blob/HEAD/${file}${anchor}` }
  }
  return { name: "release configuration", url: `https://github.com/${repo}/blob/HEAD/.github/release.json` }
}

/**
 * After a release: one comment on the merged release pull request that mentions the owner when an
 * advisory of an `Advisory:` line of the release is not published yet. The bot publishes nothing.
 * Written once per release, a re-run finds it by its marker.
 */
function remindAdvisories(tag: string, dryRun: boolean): void {
  const repo = repository()
  if (!tags().includes(tag)) run("git", ["fetch", "--quiet", "--force", "--tags", "origin"])
  const all = tags()
  if (!all.includes(tag)) fail(`There is no tag ${tag}.`)
  const since = previousTag(all, tag.replace(/^v/, ""))
  const numbers = mergedPullRequests(run("git", ["log", "--merges", "--format=%s", since ? `${since}..${tag}` : tag]).split("\n"))
  const ids = [...new Set(numbers.flatMap((n) => advisoryIds(gh<ApiPull>([`repos/${repo}/pulls/${n}`]).body)))]
  if (!ids.length) return summary("No security advisory in this release.")
  const token = process.env.GH_ADVISORY_TOKEN || process.env.GH_TOKEN
  const advisories = ids.flatMap((id) => {
    try {
      const out = execFileSync("gh", ["api", `repos/${repo}/security-advisories/${id}`], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, ...(token ? { GH_TOKEN: token } : {}) },
      })
      return [{ id, url: advisoryUrl(repo, id), state: (JSON.parse(out) as { state: string }).state }]
    } catch {
      console.log(`::warning::${id} could not be read, so it is not known whether it is published. Check it by hand.`)
      return []
    }
  })
  const owner = repo.split("/")[0]
  const body = advisoryReminder(tag, owner, advisories)
  if (!body) return summary(`The advisories of ${tag} are published: ${advisories.map((a) => a.id).join(", ") || "none readable"}.`)
  const releasePull = pullRequestOfMerge(run("git", ["log", "-1", "--format=%s", tag]))
  if (!releasePull) {
    console.log(`::warning::The release pull request of ${tag} was not found, so nobody is reminded to publish ${ids.join(", ")}.`)
    return
  }
  const marker = `${ADVISORY_REMINDER_MARKER} ${tag} -->`
  if (hasComment(repo, releasePull, marker)) return summary(`The reminder to publish the advisories is on #${releasePull} already.`)
  if (dryRun) return summary(`Would remind @${owner} on #${releasePull} to publish advisories of ${tag}.`)
  comment(repo, releasePull, body)
  summary(`Reminded @${owner} on #${releasePull} to publish advisories of ${tag}.`)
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
else if (command === "release-pr") releasePr(process.argv.includes("--dry-run"))
else if (command === "comment-release") commentRelease(option("--tag") ?? fail("comment-release needs --tag vX.Y.Z"), process.argv.includes("--dry-run"))
else if (command === "remind-advisories") remindAdvisories(option("--tag") ?? fail("remind-advisories needs --tag vX.Y.Z"), process.argv.includes("--dry-run"))
else if (command === "bot-check") await botCheck(process.argv.includes("--dry-run"))
else if (command === "pr-guide") prGuide(process.argv.includes("--dry-run"))
else {
  console.error("usage: cli.ts prepare [auto|patch|minor|major|x.y.z] [--beta] [--write] | release-info [--dry-run] [--tag vX.Y.Z] [--out dir] | check-pr | labels | release-pr [--dry-run] | comment-release --tag vX.Y.Z [--dry-run] | remind-advisories --tag vX.Y.Z [--dry-run] | bot-check | pr-guide [--dry-run]")
  process.exit(2)
}
