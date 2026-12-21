import { describe, expect, it } from "vitest"
import {
  advisoryIds,
  advisoryUrl,
  autoSubtitle,
  bodyProblem,
  breakingText,
  closingKeyword,
  issueNumbers,
  bumpOf,
  changelogSection,
  coAuthors,
  dockerSection,
  entriesOf,
  labelProblem,
  loginFromEmail,
  mergedPullRequests,
  notices,
  parseReleasePullRequestTitle,
  pullRequestOfMerge,
  releaseTitle,
  releaseIntro,
  renderBody,
  tagMessage,
  renderInitialBody,
  reportedBy,
  sectionOf,
  sections,
  splitTitle,
  subtitleFromPullRequestTitle,
  thanksOf,
  titleProblem,
  versionFromPullRequestTitle,
  withoutComments,
} from "../src/notes.ts"
import { RELEASE_PULL_HINT } from "../src/bot.ts"
import { config, link, pr, repo } from "./helpers.ts"

describe("merge commits", () => {
  it("reads pull requests oldest first, each once, and skips other merges", () => {
    expect(
      mergedPullRequests([
        "Merge pull request #40 from Skyfay/dev",
        "Merge remote-tracking branch 'origin/dev' into skyfay/x",
        "Merge pull request #35 from Skyfay/skyfay/turnstile-switch",
        "Merge pull request #34 from Skyfay/skyfay/account-menu",
        "Merge pull request #34 from Skyfay/skyfay/account-menu",
      ]),
    ).toEqual([34, 35, 40])
    expect(pullRequestOfMerge("Merge pull request #12 from Skyfay/dev")).toBe(12)
    expect(pullRequestOfMerge("Add flags")).toBeNull()
  })
})

describe("labels", () => {
  it("accepts only prefixed changelog labels, issue labels do not count", () => {
    expect(labelProblem({ labels: ["changelog: feature"], author: "a", body: null }, config)).toBeNull()
    expect(labelProblem({ labels: ["changelog: internal", "good first issue"], author: "a", body: null }, config)).toBeNull()
    expect(labelProblem({ labels: ["feature", "bug"], author: "a", body: null }, config)).toContain("`changelog: feature`")
  })

  it("knows the repository's extra categories", () => {
    expect(labelProblem({ labels: ["changelog: content"], author: "a", body: null }, config)).toBeNull()
  })

  it("needs a label on a bot's pull request too", () => {
    expect(sectionOf({ labels: [], author: "dependabot[bot]" }, config)).toBe("unlabeled")
    expect(labelProblem({ labels: [], author: "dependabot[bot]", body: null }, config)).toContain("Add one changelog label")
    expect(sectionOf({ labels: ["changelog: security"], author: "dependabot[bot]" }, config)).toMatchObject({ id: "security" })
  })

  it("lets dependency updates use the scope deps, and only them", () => {
    const deps = ["changelog: dependencies"]
    expect(titleProblem({ title: "deps: Update dependencies", labels: deps, author: "a" }, config)).toBeNull()
    expect(titleProblem({ title: "deps: Update dependencies", labels: ["changelog: fix"], author: "a" }, config)).toContain("Unknown scope")
    expect(titleProblem({ title: "deps: Update dependencies", labels: deps, author: "a" }, { ...config, scopes: [] })).toBeNull()
    expect(sectionOf({ labels: deps, author: "a" }, config)).toMatchObject({ id: "dependencies", bump: "patch" })
  })

  it("asks a breaking change for its section, under any of the three names", () => {
    const labels = ["changelog: breaking"]
    expect(labelProblem({ labels, author: "a", body: "no section" }, config)).toContain("## Breaking changes")
    expect(labelProblem({ labels, author: "a", body: "## Breaking changes\nRename A." }, config)).toBeNull()
    expect(labelProblem({ labels, author: "a", body: "## Before updating\nRename A." }, config)).toBeNull()
    expect(labelProblem({ labels, author: "a", body: "### Upgrade notes\nRename A." }, config)).toBeNull()
    expect(labelProblem({ labels, author: "a", body: "## Breaking changes\n<!-- what breaks -->\n" }, config)).toContain("## Breaking changes")
  })
})

describe("description sections", () => {
  it("takes the bullets under ## Changelog up to the next heading, without comments", () => {
    const body = "Intro\n\n## Changelog\n<!-- one line per change -->\n- First line\n* Second line\n\nnot a bullet\n## Tests\n- not this"
    expect(changelogSection(body)).toEqual(["First line", "Second line"])
    expect(changelogSection("## Summary\n- a")).toEqual([])
    expect(changelogSection("## Changelog\n<!-- - example -->\n")).toEqual([])
    expect(changelogSection(null)).toEqual([])
  })

  it("removes comments, also one hidden inside another", () => {
    expect(withoutComments("a<!-- x -->b")).toBe("ab")
    expect(withoutComments("a<!<!-- x -->-- y -->b")).toBe("ab")
  })

  it("keeps the lines of a breaking section", () => {
    expect(breakingText("## Breaking changes\n\nRename `A`.\n\n- step one\n- step two\n\n\n## Tests\nx")).toBe("Rename `A`.\n\n- step one\n- step two")
    expect(breakingText("## Summary\nx")).toBeNull()
  })

  it("leaves the tool's lines out of a section, wherever they stand", () => {
    const body = "## Breaking changes\n\nRename `A`.\n\nIssue: #12\nReported-by: @someone\nAdvisory: GHSA-abcd-2345-wxyz\nFixes #13\nCo-authored-by: X <x@y.z>\n\n## Changelog\n\n- Rename A\nIssues: #14"
    expect(breakingText(body)).toBe("Rename `A`.")
    expect(changelogSection(body)).toEqual(["Rename A"])
    expect(issueNumbers(body)).toEqual([12, 14])
    expect(reportedBy(body)).toEqual(["someone"])
  })
})

describe("issues", () => {
  it("reads Issue lines, several numbers each, once, never from comments", () => {
    expect(issueNumbers("Issue: #12, #15\nissues: #15 and #3\n<!-- Issue: #99 -->\nSee #7")).toEqual([12, 15, 3])
    expect(issueNumbers("Issue: Skyfay/Other#4")).toEqual([])
    expect(issueNumbers(null)).toEqual([])
  })

  it("refuses closing keywords, which would close the issue", () => {
    expect(closingKeyword("Text\nFixes #88")).toBe("Fixes #88")
    expect(closingKeyword("closes: Skyfay/SkyLearn#3")).toBe("closes: Skyfay/SkyLearn#3")
    expect(closingKeyword("Fixes the leak.\nThis fixes #4 in passing\n<!-- Fixes #5 -->")).toBeNull()
    expect(bodyProblem("Resolved #9")).toContain("`Issue: #9`")
    expect(bodyProblem("Issue: #9")).toBeNull()
  })
})

describe("sections and bump", () => {
  const prs = [
    pr(1, "learning: Fix the map", ["fix"]),
    pr(2, "packs: Add flags", ["feature"]),
    pr(3, "ci: Tidy CI", ["internal"]),
    pr(4, "Something", []),
    pr(5, "Release v1.1.0", [], { headRef: "dev", baseRef: "main" }),
    pr(6, "account: Harden sign-in", ["security", "fix"]),
    pr(7, "packs: Add moons", ["content"]),
    pr(8, "deps: Bump vitest", ["internal"], { author: "dependabot[bot]" }),
    pr(9, "deps: Update dependencies", ["dependencies"]),
    pr(10, "account: Sign in with a passkey only", ["changed"]),
    pr(11, "admin: Drop the CSV export", ["removed"]),
  ]

  it("orders sections by the config with the extras in place, hides internal, bot and release pull requests", () => {
    const list = sections(prs, config, repo, "Skyfay")
    expect(list.map((s) => s.title)).toEqual(["🔒 Security", "✨ Features", "📚 Content", "🔄 Changed", "🗑 Removed", "🐛 Bug Fixes", "📦 Dependencies", "Other Changes"])
    expect(list.find((s) => s.id === "dependencies")?.entries).toEqual([`- Update dependencies ${link(9)}`])
    expect(list.flatMap((s) => s.entries).join("\n")).not.toMatch(/Tidy CI|Release|vitest/)
  })

  it("takes the largest bump; breaking is a minor step, never major", () => {
    expect(bumpOf(sections(prs, config, repo, "Skyfay"))).toBe("minor")
    expect(bumpOf(sections([pr(1, "a", ["fix"])], config, repo, "Skyfay"))).toBe("patch")
    expect(bumpOf(sections([pr(1, "a", ["breaking"]), pr(2, "b", ["fix"])], config, repo, "Skyfay"))).toBe("minor")
    expect(bumpOf(sections([pr(3, "ci: Tidy", ["internal"])], config, repo, "Skyfay"))).toBeNull()
  })

  it("groups entries by scope in config order, then by number", () => {
    const list = sections([pr(9, "stats: B", ["fix"]), pr(2, "account: A", ["fix"]), pr(1, "learning: C", ["fix"]), pr(3, "stats: D", ["fix"])], config, repo, "Skyfay")
    expect(list[0].entries.map((e) => e.split(" (")[0])).toEqual(["- **learning**: C", "- **stats**: D", "- **stats**: B", "- **account**: A"])
  })
})

describe("titles of pull requests", () => {
  const feature = ["changelog: feature"]
  const internal = ["changelog: internal"]
  const check = (title: string, labels: string[]) => titleProblem({ title, labels, author: "a" }, config)

  it("accepts a known scope with a capitalised text", () => {
    expect(check("learning: Show the due forecast", feature)).toBeNull()
    expect(check("self-hosting: Add flag packs: Europe and Asia", feature)).toBeNull()
    expect(check("ci: Split the workflows", internal)).toBeNull()
  })

  it("refuses no or an unknown scope, and internal scopes on visible changes", () => {
    expect(check("Show the due forecast", feature)).toContain("Start the title with a scope")
    expect(check("feat: Add flags", feature)).toContain("Unknown scope `feat`")
    expect(check("ci: Split the workflows", feature)).toContain("only for pull requests labelled `changelog: internal`")
  })

  it("refuses a lower-case text, bracket tags and a full stop, but no length", () => {
    expect(check("learning: show it", feature)).toContain("capital")
    expect(check("learning: [WIP] Add flags", feature)).toContain("brackets")
    expect(check("packs: Add flags.", feature)).toContain("full stop")
    expect(check(`packs: ${"A".repeat(120)}`, feature)).toBeNull()
  })

  it("needs no scope in a repository without scopes, but refuses type prefixes", () => {
    const plain = { ...config, scopes: [] }
    expect(titleProblem({ title: "Show the due forecast", labels: feature, author: "a" }, plain)).toBeNull()
    expect(titleProblem({ title: "feat: Show it", labels: feature, author: "a" }, plain)).toContain("type prefix")
    expect(titleProblem({ title: "fix(web)!: Map", labels: feature, author: "a" }, plain)).toContain("type prefix")
  })

  it("splits the scope off and keeps unknown prefixes as text", () => {
    expect(splitTitle("stats: Show gems", config)).toEqual({ scope: "stats", text: "Show gems" })
    expect(splitTitle("Note: something", config)).toEqual({ scope: null, text: "Note: something" })
  })
})

describe("lines", () => {
  const issue = { number: 88, url: "https://github.com/Skyfay/SkyLearn/issues/88" }

  it("uses the title with its scope and links the pull request", () => {
    expect(entriesOf(pr(31, "packs: Add a space collection", ["content"]), config, repo, "Skyfay")).toEqual([`- **packs**: Add a space collection ${link(31)}`])
  })

  it("prefers the changelog section; a line of it may bring its own scope", () => {
    const body = "## Changelog\n- Show gems\n- account: Keep the theme"
    expect(entriesOf(pr(5, "stats: Rework the page", ["feature"], { body }), config, repo, "Skyfay")).toEqual([
      `- **stats**: Show gems ${link(5)}`,
      `- **account**: Keep the theme ${link(5)}`,
    ])
  })

  it("links the issues first, then the pull request, then the thanks", () => {
    expect(entriesOf(pr(118, "self-hosting: Cap the storage", ["feature"], { author: "MicLieg", issues: [issue] }), config, repo, "Skyfay")).toEqual([
      `- **self-hosting**: Cap the storage (Issue [#88](https://github.com/Skyfay/SkyLearn/issues/88), PR [#118](https://github.com/Skyfay/SkyLearn/pull/118)) Thanks @MicLieg`,
    ])
    expect(entriesOf(pr(119, "Render HTML", ["feature"], { issues: [issue] }), config, repo, "Skyfay")).toEqual([
      "- Render HTML (Issue [#88](https://github.com/Skyfay/SkyLearn/issues/88), PR [#119](https://github.com/Skyfay/SkyLearn/pull/119))",
    ])
    const two = { number: 90, url: "https://github.com/Skyfay/SkyLearn/issues/90" }
    expect(entriesOf(pr(120, "Render HTML", ["feature"], { issues: [issue, two] }), config, repo, "Skyfay")).toEqual([
      "- Render HTML (Issues [#88](https://github.com/Skyfay/SkyLearn/issues/88), [#90](https://github.com/Skyfay/SkyLearn/issues/90), PR [#120](https://github.com/Skyfay/SkyLearn/pull/120))",
    ])
  })
})

describe("thanks", () => {
  it("thanks authors, commit authors, co-authors and reporters once, never maintainers, the owner or bots", () => {
    const body = "Fixes the leak.\n\nReported-by: @simonerni, @Skyfay\n<!-- Reported-by: @hidden -->"
    const p = pr(7, "Close the leak", ["security"], { body, contributors: ["MicLieg", "skyfay", "dependabot[bot]", "micLieg"] })
    expect(thanksOf(p, config, "Skyfay")).toEqual(["MicLieg", "simonerni"])
    expect(thanksOf(pr(8, "x", ["fix"], { author: "Owner" }), { ...config, maintainers: [] }, "owner")).toEqual([])
    expect(entriesOf(p, config, repo, "Skyfay")[0]).toMatch(/ \(PR \[#7\]\([^)]+\)\) Thanks @MicLieg, @simonerni$/)
  })

  it("reads logins from Reported-by lines and GitHub noreply co-authors", () => {
    expect(reportedBy("reported-by: @a-b\nReported-by: someone without at")).toEqual(["a-b"])
    expect(loginFromEmail("12345+MicLieg@users.noreply.github.com")).toBe("MicLieg")
    expect(loginFromEmail("someone@example.com")).toBeNull()
    expect(coAuthors("Fix it\n\nCo-authored-by: Mic <1+MicLieg@users.noreply.github.com>\nCo-authored-by: X <x@example.com>")).toEqual(["MicLieg"])
  })
})

describe("notices", () => {
  it("puts breaking changes first and keeps the lines of a section as a quote", () => {
    const prs = [
      pr(1, "a", ["feature"], { body: "## Before updating\nMigrate once." }),
      pr(2, "b", ["breaking"], { body: "## Breaking changes\n\nRename `A` to `B`.\n\n- in wrangler.jsonc\n## Tests\nx" }),
    ]
    expect(notices(prs, config)).toEqual(["> ⚠️ **Breaking:** Rename `A` to `B`.\n>\n> - in wrangler.jsonc", "> ⚠️ **Before updating:** Migrate once."])
  })
})

describe("release body", () => {
  it("is the notices, the sections and the Docker section", () => {
    const list = sections([pr(2, "packs: Add flags", ["feature"])], config, repo, "Skyfay")
    expect(renderBody(list, ["> ⚠️ **Before updating:** Back up."], "1.2.0", config)).toBe(
      [
        "> ⚠️ **Before updating:** Back up.",
        "",
        "## What's Changed",
        "",
        "### ✨ Features",
        "",
        `- **packs**: Add flags ${link(2)}`,
        "",
        "### 🐳 Docker",
        "",
        "- **Image**: `skyfay/skylearn:v1.2.0`",
        "- **Also tagged as**: `latest`, `v1`",
        "- **Platforms**: linux/amd64, linux/arm64",
        "",
      ].join("\n"),
    )
  })

  it("names the channel of a prerelease, never latest", () => {
    expect(dockerSection("1.2.0-beta.2", config.docker)).toContain("- **Also tagged as**: `beta`\n")
    expect(dockerSection("0.3.0", config.docker)).toContain("- **Also tagged as**: `latest`\n")
    expect(dockerSection("1.0.0", null)).toBeNull()
  })

  it("starts with the subtitle as a heading", () => {
    const list = sections([pr(2, "packs: Add flags", ["feature"])], config, repo, "Skyfay")
    const body = renderBody(list, ["> ⚠️ **Before updating:** Back up."], "1.2.0", { ...config, docker: null }, "Flags and more")
    expect(body).toBe(["## Flags and more", "", "> ⚠️ **Before updating:** Back up.", "", "## What's Changed", "", "### ✨ Features", "", `- **packs**: Add flags ${link(2)}`, ""].join("\n"))
    const withIntro = renderBody(list, [], "1.2.0", { ...config, docker: null }, "Flags and more", "A big one.\n\nRead this first.")
    expect(withIntro).toBe(["## Flags and more", "", "A big one.", "", "Read this first.", "", "## What's Changed", "", "### ✨ Features", "", `- **packs**: Add flags ${link(2)}`, ""].join("\n"))
    expect(renderInitialBody("First version.\n", "1.0.0", { ...config, docker: null }, "Hello", "Welcome.")).toBe("## Hello\n\nWelcome.\n\nFirst version.\n")
    expect(renderBody([], [], "1.0.1", { ...config, docker: null }, null)).toBe("Maintenance release without user-facing changes.\n")
    expect(renderInitialBody("First version.\n", "1.0.0", { ...config, docker: null }, "Hello")).toBe("## Hello\n\nFirst version.\n")
  })

  it("takes the intro from the release pull request without comments", () => {
    expect(releaseIntro(null)).toBeNull()
    expect(releaseIntro("<!-- Optional: text -->\n")).toBeNull()
    expect(releaseIntro("<!-- hint -->\nThis release moves the data.\n")).toBe("This release moves the data.")
    expect(releaseIntro(RELEASE_PULL_HINT)).toBeNull()
  })

  it("says so when nothing is listed and there is no image", () => {
    expect(renderBody([], [], "1.0.1", { ...config, docker: null })).toBe("Maintenance release without user-facing changes.\n")
  })

  it("is the overview for the first release", () => {
    expect(renderInitialBody("First version.\n\n", "1.0.0", config)).toBe(`First version.\n\n${dockerSection("1.0.0", config.docker)}\n`)
    expect(renderInitialBody("First version.\n", "1.0.0", { ...config, docker: null })).toBe("First version.\n")
  })
})

describe("tag message", () => {
  it("is the tag with the subtitle", () => {
    expect(tagMessage("1.1.0", "New topics, US and Austrian states, constellations")).toBe("v1.1.0 - New topics, US and Austrian states, constellations")
    expect(tagMessage("1.1.1", null)).toBe("v1.1.1")
    expect(tagMessage("5.0.0-beta.1", null)).toBe("v5.0.0-beta.1 - Beta of v5.0.0")
    expect(tagMessage("5.0.0-beta.2", "Pairing")).toBe("v5.0.0-beta.2 - Pairing")
  })
})

describe("release title", () => {
  const features = (...titles: string[]) => sections(titles.map((t, i) => pr(i + 1, t, ["feature"])), config, repo, "Skyfay")

  it("is the version alone without features", () => {
    expect(autoSubtitle(sections([pr(1, "learning: Fix it", ["fix"])], config, repo, "Skyfay"), config)).toBeNull()
    expect(releaseTitle("1.2.0")).toBe("v1.2.0")
  })

  it("takes up to three feature titles without their scope, in the order of the notes", () => {
    expect(autoSubtitle(features("account: Device pairing", "learning: Instant branding"), config)).toBe("Instant branding, Device pairing")
    expect(autoSubtitle(features("stats: Gems", "learning: Forecast", "packs: Moons", "packs: Stars"), config)).toBe("Forecast, Moons, Stars and more")
    expect(releaseTitle("v1.2.0")).toBe("v1.2.0")
  })

  it("skips long titles instead of cutting them, and says when some are left out", () => {
    const sub = autoSubtitle(features("learning: Show the topics that are new or have grown since your last visit", "packs: Constellations"), config)
    expect(sub).toBe("Constellations and more")
    expect(autoSubtitle(features(`learning: ${"Word ".repeat(12).trim()}`), config)).toBeNull()
    const many = autoSubtitle(features("learning: Show the due forecast now", "packs: Add the times tables to 20", "stats: Share your public profile"), config)!
    expect(many.length).toBeLessThanOrEqual(config.subtitle.maxLength)
    expect(many).toBe("Show the due forecast now and more")
    expect(many).not.toContain("…")
  })

  it("is the same for the same pull requests", () => {
    const a = autoSubtitle(features("packs: Moons", "learning: Forecast"), config)
    const b = autoSubtitle(features("packs: Moons", "learning: Forecast"), config)
    expect(a).toBe(b)
  })

  it("reads the subtitle from the title of the release pull request, the version is optional", () => {
    expect(parseReleasePullRequestTitle("Release - Device pairing, instant branding")).toEqual({ version: null, subtitle: "Device pairing, instant branding" })
    expect(parseReleasePullRequestTitle("Release: Device pairing")).toEqual({ version: null, subtitle: "Device pairing" })
    expect(parseReleasePullRequestTitle("Release Device pairing")).toEqual({ version: null, subtitle: "Device pairing" })
    expect(parseReleasePullRequestTitle("release – Sterne")).toEqual({ version: null, subtitle: "Sterne" })
    expect(parseReleasePullRequestTitle("Release v1.2.0 - Device pairing")).toEqual({ version: "1.2.0", subtitle: "Device pairing" })
    expect(parseReleasePullRequestTitle("v1.2.0 – Device pairing")).toEqual({ version: "1.2.0", subtitle: "Device pairing" })
    expect(parseReleasePullRequestTitle("Release 1.2.0-beta.1: Try it")).toEqual({ version: "1.2.0-beta.1", subtitle: "Try it" })
    expect(parseReleasePullRequestTitle("Release v1.2.0")).toEqual({ version: "1.2.0", subtitle: null })
    expect(parseReleasePullRequestTitle("Release")).toEqual({ version: null, subtitle: null })
    expect(parseReleasePullRequestTitle("Dev")).toEqual({ version: null, subtitle: null })
    expect(parseReleasePullRequestTitle("Releases are fun")).toEqual({ version: null, subtitle: null })
    expect(subtitleFromPullRequestTitle("Release - X")).toBe("X")
    expect(versionFromPullRequestTitle("Merge dev")).toBeNull()
  })

})

describe("security advisories", () => {
  const id = "GHSA-abcd-2345-wxyz"

  it("reads Advisory lines, each id once, also several on one line, not in comments", () => {
    expect(advisoryIds(`Fixes the leak.\n\nAdvisory: ${id}\nadvisories: ghsa-ABCD-2345-WXYZ, GHSA-qqqq-rrrr-ssss\n<!-- Advisory: GHSA-hide-hide-hide -->`)).toEqual([
      id,
      "GHSA-qqqq-rrrr-ssss",
    ])
    expect(advisoryIds(`See ${id} somewhere`)).toEqual([])
    expect(advisoryIds(null)).toEqual([])
    expect(advisoryUrl(repo, id)).toBe(`https://github.com/Skyfay/SkyLearn/security/advisories/${id}`)
  })

  it("links the advisory and thanks its credits like a reporter, never maintainers or bots, each once", () => {
    const advisories = [{ id, url: advisoryUrl(repo, id), credits: ["finder", "Skyfay", "helper[bot]", "Finder"] }]
    const p = pr(9, "account: Close the session leak", ["security"], { advisories, body: "Reported-by: @finder" })
    expect(thanksOf(p, config, "Skyfay")).toEqual(["finder"])
    expect(entriesOf(p, config, repo, "Skyfay")).toEqual([
      `- **account**: Close the session leak ([${id}](https://github.com/Skyfay/SkyLearn/security/advisories/${id}), PR [#9](https://github.com/Skyfay/SkyLearn/pull/9)) Thanks @finder`,
    ])
  })

  it("keeps the link when the credits could not be read", () => {
    const p = pr(10, "account: Close it", ["security"], { advisories: [{ id, url: advisoryUrl(repo, id), credits: null }] })
    expect(entriesOf(p, config, repo, "Skyfay")).toEqual([`- **account**: Close it ([${id}](https://github.com/Skyfay/SkyLearn/security/advisories/${id}), PR [#10](https://github.com/Skyfay/SkyLearn/pull/10))`])
  })
})
