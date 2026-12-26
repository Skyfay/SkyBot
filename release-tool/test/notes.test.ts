import { describe, expect, it } from "vitest"
import {
  advisoryIds,
  advisoryUrl,
  bodyProblem,
  breakingText,
  closingKeyword,
  issueNumbers,
  bumpOf,
  changelogSection,
  coAuthors,
  commitContributors,
  dockerSection,
  authorsOf,
  entriesOf,
  labelProblem,
  loginFromEmail,
  mergedPullRequests,
  nameList,
  notices,
  pullRequestOfMerge,
  releasePullRequestTitleProblem,
  releasePullRequestVersion,
  releaseTitle,
  releaseIntro,
  renderBody,
  renderInitialBody,
  SECURITY_ALERT,
  securityNotice,
  reportedBy,
  reportersOf,
  sectionOf,
  sections,
  splitTitle,
  titleProblem,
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

  it("reads the pull request title as the subject of a merge commit", () => {
    expect(
      mergedPullRequests([
        "Release (#250)",
        "Restore files of older backups by the size their entry holds (#246)",
        "Merge branch 'main' into dev",
        "Merge pull request #243 from Skyfay/skyfay/health-pacing",
        "Show Cloudflare D1 in the banner (#241)",
      ]),
    ).toEqual([241, 243, 246, 250])
    expect(pullRequestOfMerge("Release (#250)")).toBe(250)
    expect(pullRequestOfMerge("Add flags (#12) to the list")).toBeNull()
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
    const list = sections(prs, config, "Skyfay")
    expect(list.map((s) => s.title)).toEqual(["✨ Features", "📚 Content", "🔄 Changed", "🗑 Removed", "🐛 Bug Fixes", "🔒 Security", "📦 Dependencies", "Other Changes"])
    expect(list.find((s) => s.id === "dependencies")?.entries).toEqual([`- Update dependencies ${link(9)}`])
    expect(list.flatMap((s) => s.entries).join("\n")).not.toMatch(/Tidy CI|Release|vitest/)
  })

  it("takes the largest bump, breaking is a minor step, never major", () => {
    expect(bumpOf(sections(prs, config, "Skyfay"))).toBe("minor")
    expect(bumpOf(sections([pr(1, "a", ["fix"])], config, "Skyfay"))).toBe("patch")
    expect(bumpOf(sections([pr(1, "a", ["breaking"]), pr(2, "b", ["fix"])], config, "Skyfay"))).toBe("minor")
    expect(bumpOf(sections([pr(3, "ci: Tidy", ["internal"])], config, "Skyfay"))).toBeNull()
  })

  it("groups entries by scope in config order, then by number", () => {
    const list = sections([pr(9, "stats: B", ["fix"]), pr(2, "account: A", ["fix"]), pr(1, "learning: C", ["fix"]), pr(3, "stats: D", ["fix"])], config, "Skyfay")
    expect(list[0].entries.map((e) => e.split(" by @")[0])).toEqual(["- **learning**: C", "- **stats**: D", "- **stats**: B", "- **account**: A"])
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
    expect(entriesOf(pr(31, "packs: Add a space collection", ["content"]), config, "Skyfay")).toEqual([`- **packs**: Add a space collection ${link(31)}`])
  })

  it("prefers the changelog section, a line of it may bring its own scope", () => {
    const body = "## Changelog\n- Show gems\n- account: Keep the theme"
    expect(entriesOf(pr(5, "stats: Rework the page", ["feature"], { body }), config, "Skyfay")).toEqual([
      `- **stats**: Show gems ${link(5)}`,
      `- **account**: Keep the theme ${link(5)}`,
    ])
  })

  it("names the authors and the pull request, and whoever opened the issues", () => {
    const anna = { ...issue, author: "anna" }
    expect(entriesOf(pr(118, "self-hosting: Cap the storage", ["feature"], { author: "MicLieg", issues: [anna] }), config, "Skyfay")).toEqual([
      "- **self-hosting**: Cap the storage by @MicLieg in #118 requested by @anna",
    ])
    expect(entriesOf(pr(119, "account: Fix the redirect", ["fix"], { issues: [anna] }), config, "Skyfay")).toEqual([
      "- **account**: Fix the redirect by @Skyfay in #119 reported by @anna",
    ])
    const own = { number: 90, url: "https://github.com/Skyfay/SkyLearn/issues/90", author: "Skyfay" }
    expect(entriesOf(pr(120, "Render HTML", ["feature"], { issues: [own] }), config, "Skyfay")).toEqual(["- Render HTML by @Skyfay in #120"])
    const ben = { number: 91, url: "https://github.com/Skyfay/SkyLearn/issues/91", author: "ben" }
    expect(entriesOf(pr(121, "Render HTML", ["feature"], { author: "anna", issues: [anna, ben, own] }), config, "Skyfay")).toEqual([
      "- Render HTML by @anna in #121 requested by @ben",
    ])
  })
})

describe("people", () => {
  it("names the author first, then commit authors and co-authors, each once, bots only as the author", () => {
    const p = pr(7, "Close the leak", ["security"], { author: "MicLieg", contributors: ["MicLieg", "skyfay", "dependabot[bot]", "micLieg", "simonerni"] })
    expect(authorsOf(p)).toEqual(["MicLieg", "skyfay", "simonerni"])
    expect(authorsOf(pr(8, "x", ["dependencies"], { author: "dependabot[bot]" }))).toEqual(["dependabot[bot]"])
    expect(nameList(["a"])).toBe("@a")
    expect(nameList(["a", "b"])).toBe("@a and @b")
    expect(nameList(["a", "b", "c"])).toBe("@a, @b and @c")
    expect(entriesOf(p, config, "Skyfay")).toEqual(["- Close the leak by @MicLieg, @skyfay and @simonerni in #7"])
  })

  it("names reporters once, never the authors, the owner, maintainers or bots", () => {
    const body = "Fixes the leak.\n\nReported-by: @simonerni, @Skyfay, @MicLieg, @x[bot]\n<!-- Reported-by: @hidden -->"
    const issues = [{ number: 3, url: "u", author: "Simonerni" }, { number: 4, url: "u", author: "carol" }]
    const p = pr(7, "Close the leak", ["security"], { author: "MicLieg", body, issues })
    expect(reportersOf(p, config, "Skyfay")).toEqual(["Simonerni", "carol"])
    expect(reportersOf(pr(8, "x", ["fix"], { author: "a", body: "Reported-by: @Owner" }), { ...config, maintainers: [] }, "owner")).toEqual([])
    expect(entriesOf(p, config, "Skyfay")[0]).toBe("- Close the leak by @MicLieg in #7 reported by @Simonerni and @carol")
  })

  it("reads logins from Reported-by lines and GitHub noreply co-authors", () => {
    expect(reportedBy("reported-by: @a-b\nReported-by: someone without at")).toEqual(["a-b"])
    expect(loginFromEmail("12345+MicLieg@users.noreply.github.com")).toBe("MicLieg")
    expect(loginFromEmail("someone@example.com")).toBeNull()
    expect(coAuthors("Fix it\n\nCo-authored-by: Mic <1+MicLieg@users.noreply.github.com>\nCo-authored-by: X <x@example.com>")).toEqual(["MicLieg"])
  })

  it("leaves out merge commits and commits an earlier release holds already", () => {
    const c = (login: string | null, extra: Partial<{ message: string; merge: boolean; released: boolean }> = {}) => ({ login, message: "Change", merge: false, released: false, ...extra })
    expect(
      commitContributors([
        c("alanchan-io", { message: "Add zh-TW\n\nCo-authored-by: Mic <1+MicLieg@users.noreply.github.com>" }),
        // The owner's commit on main, older than the branch, came along when the branch was updated.
        c("Skyfay", { released: true }),
        c("Skyfay", { merge: true }),
        c(null),
      ]),
    ).toEqual(["alanchan-io", "MicLieg"])
    // A commit of the owner written for the pull request still counts.
    expect(commitContributors([c("alanchan-io"), c("Skyfay")])).toEqual(["alanchan-io", "Skyfay"])
  })
})

describe("notices", () => {
  it("puts breaking changes first and keeps the lines of a section as a quote", () => {
    const prs = [
      pr(1, "a", ["feature"], { body: "## Before updating\nMigrate once." }),
      pr(2, "b", ["breaking"], { body: "## Breaking changes\n\nRename `A` to `B`.\n\n- in wrangler.jsonc\n## Tests\nx" }),
    ]
    expect(notices(prs, config)).toEqual(["> [!WARNING]\n> **Breaking:** Rename `A` to `B`.\n>\n> - in wrangler.jsonc\n>\n> **Before updating:** Migrate once."])
  })
})

describe("security notice", () => {
  const advisory = (severity: string | null, id = "GHSA-abcd-2345-wxyz") => ({ id, url: "u", credits: [], severity })

  it("puts the security notice first, then every breaking change and update note in one warning", () => {
    const prs = [
      pr(1, "a", ["feature"], { body: "## Before updating\nMigrate once." }),
      pr(2, "b", ["security"], { advisories: [advisory("high")] }),
      pr(3, "c", ["breaking"], { body: "## Breaking changes\nRename A." }),
      pr(4, "d", ["breaking"], { body: "## Breaking changes\nRename B." }),
    ]
    expect(notices(prs, config)).toEqual([SECURITY_ALERT, "> [!WARNING]\n> **Breaking:** Rename A.\n>\n> **Breaking:** Rename B.\n>\n> **Before updating:** Migrate once."])
    expect(SECURITY_ALERT).toBe("> [!IMPORTANT]\n> This release contains important security fixes. Please update as soon as possible.")
  })

  it("comes with a high or critical advisory, not with a lower one, an unknown one or none", () => {
    expect(notices([pr(4, "d", ["security"], { advisories: [advisory("critical")] })], config)).toEqual([SECURITY_ALERT])
    expect(notices([pr(4, "d", ["security"], { advisories: [advisory("medium"), advisory("low", "GHSA-qqqq-rrrr-ssss")] })], config)).toEqual([])
    expect(notices([pr(5, "deps: Update sharp to fix CVE-2026-1234", ["security"])], config)).toEqual([])
    const unknown = [pr(6, "e", ["security"], { advisories: [advisory(null), advisory("high", "GHSA-qqqq-rrrr-ssss")] })]
    expect(securityNotice(unknown, config)).toEqual({ show: true, unknown: ["GHSA-abcd-2345-wxyz"] })
    expect(securityNotice([pr(7, "f", ["security"], { advisories: [advisory(null)] })], config).show).toBe(false)
  })

  it("follows the release labels on any pull request of the release, leaving it out wins", () => {
    const low = pr(8, "g", ["security"], { advisories: [advisory("low")] })
    const prepare = (labels: string[]) => pr(9, "Prepare", ["internal", ...labels], { headRef: "skyfay/release-next" })
    expect(notices([low, prepare(["release: security notice"])], config)).toEqual([SECURITY_ALERT])
    const high = pr(10, "h", ["security"], { advisories: [advisory("high")] })
    expect(notices([high, prepare(["release: no security notice"])], config)).toEqual([])
    expect(notices([high, prepare(["release: no security notice", "release: security notice"])], config)).toEqual([])
    expect(config.releaseLabels.map((l) => l.id)).toContain("security notice")
  })
})

describe("section order", () => {
  it("puts security after the bug fixes", () => {
    const ids = config.categories.map((c) => c.id)
    expect(ids.slice(0, 8)).toEqual(["breaking", "feature", "improvement", "content", "design", "changed", "removed", "fix"])
    expect(ids.slice(8)).toEqual(["security", "performance", "translations", "docs", "dependencies"])
  })
})

describe("release body", () => {
  it("is the notices, the sections and the Docker section", () => {
    const list = sections([pr(2, "packs: Add flags", ["feature"])], config, "Skyfay")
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

  it("gives labelled images a line each, unlabelled ones share a line", () => {
    const docker = { images: [{ image: "ghcr.io/skyfay/skyping", label: "Web app" }, { image: "ghcr.io/skyfay/skyping-netd", label: "Lookup service" }, "ghcr.io/skyfay/a", "ghcr.io/skyfay/b"], platforms: ["linux/amd64"] }
    expect(dockerSection("1.4.0", docker)).toBe(
      [
        "### 🐳 Docker",
        "",
        "- **Web app**: `ghcr.io/skyfay/skyping:v1.4.0`",
        "- **Lookup service**: `ghcr.io/skyfay/skyping-netd:v1.4.0`",
        "- **Images**: `ghcr.io/skyfay/a:v1.4.0`, `ghcr.io/skyfay/b:v1.4.0`",
        "- **Also tagged as**: `latest`, `v1`",
        "- **Platforms**: linux/amd64",
      ].join("\n"),
    )
    expect(dockerSection("1.4.0", { images: [{ image: "ghcr.io/skyfay/skychess-node", label: "Analysis node" }], platforms: [] })).toBe("### 🐳 Docker\n\n- **Analysis node**: `ghcr.io/skyfay/skychess-node:v1.4.0`\n- **Also tagged as**: `latest`, `v1`")
  })

  it("lists an image with a fixed tag after the release's tags, and leaves a stable-only one out of prereleases", () => {
    const docker = { images: ["skyfay/dbackup", { image: "skyfay/dbackup", label: "CI Image", tag: "ci", stableOnly: true }], platforms: ["linux/amd64", "linux/arm64"] }
    expect(dockerSection("5.2.0", docker)).toBe(
      [
        "### 🐳 Docker",
        "",
        "- **Image**: `skyfay/dbackup:v5.2.0`",
        "- **Also tagged as**: `latest`, `v5`",
        "- **CI Image**: `skyfay/dbackup:ci`",
        "- **Platforms**: linux/amd64, linux/arm64",
      ].join("\n"),
    )
    expect(dockerSection("5.2.0-beta.1", docker)).not.toContain("CI Image")
  })

  it("starts with the alerts, then the intro, never with a heading of its own", () => {
    const list = sections([pr(2, "packs: Add flags", ["feature"])], config, "Skyfay")
    const body = renderBody(list, ["> ⚠️ **Before updating:** Back up."], "1.2.0", { ...config, docker: null })
    expect(body).toBe(["> ⚠️ **Before updating:** Back up.", "", "## What's Changed", "", "### ✨ Features", "", `- **packs**: Add flags ${link(2)}`, ""].join("\n"))
    const withIntro = renderBody(list, ["> ⚠️ **Before updating:** Back up."], "1.2.0", { ...config, docker: null }, "A big one.\n\nRead this first.")
    expect(withIntro).toBe(["> ⚠️ **Before updating:** Back up.", "", "A big one.", "", "Read this first.", "", "## What's Changed", "", "### ✨ Features", "", `- **packs**: Add flags ${link(2)}`, ""].join("\n"))
    expect(renderInitialBody("First version.\n", "1.0.0", { ...config, docker: null }, "Welcome.")).toBe("Welcome.\n\nFirst version.\n")
    expect(renderBody([], [], "1.0.1", { ...config, docker: null }, null)).toBe("Maintenance release without user-facing changes.\n")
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

describe("release title", () => {
  it("is the version alone", () => {
    expect(releaseTitle("1.2.0")).toBe("v1.2.0")
    expect(releaseTitle("v1.2.0")).toBe("v1.2.0")
  })

  it("is the title of the release pull request, with an optional version and no subtitle", () => {
    expect(releasePullRequestVersion("Release")).toBeNull()
    expect(releasePullRequestVersion(" release ")).toBeNull()
    expect(releasePullRequestVersion("Release v1.2.0")).toBe("1.2.0")
    expect(releasePullRequestVersion("Release 1.2.0-beta.1")).toBe("1.2.0-beta.1")
    expect(releasePullRequestVersion("Release - Device pairing")).toBeUndefined()
    expect(releasePullRequestVersion("Release v1.2.0 - Device pairing")).toBeUndefined()
    expect(releasePullRequestVersion("Dev")).toBeUndefined()
    expect(releasePullRequestTitleProblem("Release", "1.2.0")).toBeNull()
    expect(releasePullRequestTitleProblem("Release v1.2.0", "1.2.0")).toBeNull()
    expect(releasePullRequestTitleProblem("Release v1.3.0", "1.2.0")).toContain("names 1.3.0")
    expect(releasePullRequestTitleProblem("Release - Pairing", "1.2.0")).toContain("a release has no subtitle")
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

  it("links the advisory and names its credits as reporters, never maintainers or bots, each once", () => {
    const advisories = [{ id, url: advisoryUrl(repo, id), credits: ["finder", "Skyfay", "helper[bot]", "Finder"] }]
    const p = pr(9, "account: Close the session leak", ["security"], { advisories, body: "Reported-by: @finder" })
    expect(reportersOf(p, config, "Skyfay")).toEqual(["finder"])
    expect(entriesOf(p, config, "Skyfay")).toEqual([
      `- **account**: Close the session leak ([${id}](https://github.com/Skyfay/SkyLearn/security/advisories/${id})) by @Skyfay in #9 reported by @finder`,
    ])
  })

  it("keeps the link when the credits could not be read", () => {
    const p = pr(10, "account: Close it", ["security"], { advisories: [{ id, url: advisoryUrl(repo, id), credits: null }] })
    expect(entriesOf(p, config, "Skyfay")).toEqual([`- **account**: Close it ([${id}](https://github.com/Skyfay/SkyLearn/security/advisories/${id})) by @Skyfay in #10`])
  })
})
