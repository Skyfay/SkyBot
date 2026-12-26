import { describe, expect, it } from "vitest"
import {
  isPending,
  manualComment,
  missingPermissions,
  nextReleaseVersion,
  OPTIONAL_PERMISSIONS,
  overrideOf,
  plan,
  prepareBody,
  quietMentions,
  advisoryReminder,
  guideComment,
  guideProblems,
  issuesOf,
  issuesToUnlabel,
  needsGuide,
  releasePreviewComment,
  RELEASE_PREVIEW_MARKER,
  shortReferences,
  releasedComment,
  releasePullTitle,
  RELEASE_PULL_HINT,
} from "../src/bot.ts"
import { config, pr } from "./helpers.ts"

const none = { bump: null, beta: false }

describe("overrideOf", () => {
  it("reads the release labels", () => {
    expect(overrideOf(["changelog: internal"], config)).toEqual(none)
    expect(overrideOf(["changelog: internal", "release: major"], config)).toEqual({ bump: "major", beta: false })
    expect(overrideOf(["release: patch", "release: minor"], config)).toEqual({ bump: "minor", beta: false })
    expect(overrideOf(["release: beta"], config)).toEqual({ bump: null, beta: true })
  })
})

describe("nextReleaseVersion", () => {
  const tags = ["v1.0.0", "v1.1.0"]
  it("takes the step of the labels from the last stable tag", () => {
    expect(nextReleaseVersion(tags, "1.1.0", "minor", none, config)).toBe("1.2.0")
    expect(nextReleaseVersion(tags, "1.1.0", "patch", none, config)).toBe("1.1.1")
  })
  it("is null without a change to release", () => {
    expect(nextReleaseVersion(tags, "1.1.0", null, none, config)).toBeNull()
  })
  it("lets the release labels overrule the step", () => {
    expect(nextReleaseVersion(tags, "1.1.0", "minor", { bump: "major", beta: false }, config)).toBe("2.0.0")
    expect(nextReleaseVersion(tags, "1.1.0", "minor", { bump: "patch", beta: false }, config)).toBe("1.1.1")
    expect(nextReleaseVersion(tags, "1.1.0", null, { bump: "patch", beta: false }, config)).toBe("1.1.1")
  })
  it("counts prereleases on from the tags", () => {
    expect(nextReleaseVersion(tags, "1.1.0", "minor", { bump: null, beta: true }, config)).toBe("1.2.0-beta.1")
    expect(nextReleaseVersion([...tags, "v1.2.0-beta.1"], "1.2.0-beta.1", "minor", { bump: null, beta: true }, config)).toBe("1.2.0-beta.2")
    expect(nextReleaseVersion([...tags, "v1.2.0-beta.1"], "1.2.0-beta.1", "minor", none, config)).toBe("1.2.0")
  })
  it("ignores beta when prereleases are off", () => {
    expect(nextReleaseVersion(tags, "1.1.0", "minor", { bump: null, beta: true }, { ...config, prerelease: false })).toBe("1.2.0")
  })
  it("takes the version on dev for the first release", () => {
    expect(nextReleaseVersion([], "1.0.0", null, none, config)).toBe("1.0.0")
  })
})

describe("plan", () => {
  const tags = ["v1.0.0", "v1.1.0"]
  it("prepares the next release when dev is released", () => {
    expect(plan("1.1.0", tags, "1.2.0")).toEqual({ prepare: "1.2.0", releasePr: false })
  })
  it("closes the preparation when nothing is to release", () => {
    expect(plan("1.1.0", tags, null)).toEqual({ prepare: null, releasePr: false })
  })
  it("opens the release pull request for a version waiting on dev", () => {
    expect(isPending("1.2.0", tags)).toBe(true)
    expect(plan("1.2.0", tags, "1.2.0")).toEqual({ prepare: null, releasePr: true })
    expect(plan("1.2.0", tags, "1.1.1")).toEqual({ prepare: null, releasePr: true })
  })
  it("raises a waiting version when a larger step was merged after it", () => {
    expect(plan("1.1.1", tags, "1.2.0")).toEqual({ prepare: "1.2.0", releasePr: true })
  })
  it("keeps a major version chosen by label", () => {
    expect(plan("2.0.0", tags, "1.2.0")).toEqual({ prepare: null, releasePr: true })
  })
  it("lets a waiting prerelease be released first", () => {
    expect(plan("1.2.0-beta.1", tags, "1.2.0")).toEqual({ prepare: null, releasePr: true })
  })
  it("prepares the stable release after a released prerelease", () => {
    expect(isPending("1.2.0-beta.1", [...tags, "v1.2.0-beta.1"])).toBe(false)
    expect(plan("1.2.0-beta.1", [...tags, "v1.2.0-beta.1"], "1.2.0")).toEqual({ prepare: "1.2.0", releasePr: false })
  })
  it("does nothing for a tagged next version", () => {
    expect(plan("1.1.0", tags, "1.1.0")).toEqual({ prepare: null, releasePr: false })
  })
  it("opens the release pull request for the first release", () => {
    expect(plan("1.0.0", [], "1.0.0")).toEqual({ prepare: null, releasePr: true })
  })
})

describe("texts", () => {
  it("titles the release pull request Release and explains the optional description", () => {
    expect(releasePullTitle("5.2.0")).toBe("Release v5.2.0")
    const preview = releasePreviewComment("v5.2.0", "An intro by @someone.\n\n## What's Changed\n\n- Pairing by @someone in #3\n", "Skyfay/DBackup")
    expect(preview.startsWith(RELEASE_PREVIEW_MARKER)).toBe(true)
    expect(preview).toContain("# Preview of v5.2.0")
    expect(preview).toContain("An intro by `@someone`.")
    expect(preview).toContain("- Pairing by `@someone` in [`#3`](https://github.com/Skyfay/DBackup/issues/3)")
    expect(releasePullTitle("v1.0.0-beta.2")).toBe("Release v1.0.0-beta.2")
    expect(RELEASE_PULL_HINT).toMatch(/^<!--[\s\S]*top of the release notes[\s\S]*-->\n$/)
  })
  it("keeps mentions quiet in previews", () => {
    expect(quietMentions("Add it by @MicLieg and @dependabot[bot] in #1 reported by @x")).toBe("Add it by `@MicLieg` and `@dependabot[bot]` in #1 reported by `@x`")
    expect(quietMentions("mail me at a@b.ch, see `@kept`")).toBe("mail me at a@b.ch, see `@kept`")
    expect(shortReferences("- Fix it by `@a` in #12 ([GHSA-x](u))\n### ✨ Features\n`#4` and (#5)", "Skyfay/SkyLearn")).toBe(
      "- Fix it by `@a` in [`#12`](https://github.com/Skyfay/SkyLearn/issues/12) ([GHSA-x](u))\n### ✨ Features\n`#4` and ([`#5`](https://github.com/Skyfay/SkyLearn/issues/5))",
    )
  })
  it("writes the preparation pull request with the notes", () => {
    const body = prepareBody("1.2.0", "v1.2.0", "## Pairing\n\n### ✨ Features\n\n- Pairing by @someone in #3\n", config, "Skyfay/SkyLearn")
    expect(body).toContain("**1.2.0**")
    expect(body).toContain("`release: major`")
    expect(body).toContain("`release: beta`")
    expect(body).toContain("# Preview of v1.2.0\n\n## Pairing\n")
    expect(body).toContain("by `@someone` in [`#3`](https://github.com/Skyfay/SkyLearn/issues/3)")
    expect(body).toContain("`release: security notice`")
  })
  it("marks its comments", () => {
    expect(releasedComment("v1.2.0", "https://x/v1.2.0")).toBe("<!-- skybot:released v1.2.0 -->\nReleased in [v1.2.0](https://x/v1.2.0).")
    expect(manualComment("1.2.0", config)).toMatch(/^<!-- skybot:release-prepare-manual 1\.2\.0 -->\n/)
  })
})

describe("missingPermissions", () => {
  it("lists what the app lacks", () => {
    const full = { contents: "write", pull_requests: "write", issues: "write", workflows: "write", metadata: "read" }
    expect(missingPermissions(full)).toEqual([])
    expect(missingPermissions({ ...full, issues: "read", workflows: undefined as unknown as string })).toEqual(["issues: write (has read)", "workflows: write"])
    expect(missingPermissions(full, OPTIONAL_PERMISSIONS)).toEqual(["repository_advisories: read", "actions: write"])
  })
})

describe("advisory reminder", () => {
  const a = (id: string, state: string) => ({ id, url: `https://github.com/Skyfay/DBackup/security/advisories/${id}`, state })

  it("mentions the owner once with the advisories that wait, by id and link only", () => {
    const body = advisoryReminder("v5.2.0", "Skyfay", [a("GHSA-aaaa-bbbb-cccc", "draft"), a("GHSA-dddd-eeee-ffff", "published"), a("GHSA-gggg-hhhh-iiii", "triage")])!
    expect(body.startsWith("<!-- skybot:advisory-reminder v5.2.0 -->")).toBe(true)
    expect(body).toContain("@Skyfay v5.2.0 is out. These security advisories of the release are not published yet:")
    expect(body).toContain("- [GHSA-aaaa-bbbb-cccc](https://github.com/Skyfay/DBackup/security/advisories/GHSA-aaaa-bbbb-cccc)")
    expect(body).toContain("- [GHSA-gggg-hhhh-iiii]")
    expect(body).not.toContain("GHSA-dddd-eeee-ffff")
    expect(body).not.toContain(";")
  })

  it("says nothing when every advisory is published or closed", () => {
    expect(advisoryReminder("v5.2.0", "Skyfay", [a("GHSA-aaaa-bbbb-cccc", "published"), a("GHSA-dddd-eeee-ffff", "closed")])).toBeNull()
    expect(advisoryReminder("v5.2.0", "Skyfay", [])).toBeNull()
    expect(advisoryReminder("v1.0.0", "Skyfay", [a("GHSA-aaaa-bbbb-cccc", "draft")])).toContain("This security advisory of the release is not published yet")
  })
})

describe("next-release label", () => {
  const issue = (number: number) => ({ number, url: `https://github.com/Skyfay/SkyLearn/issues/${number}`, author: "anna" })

  it("takes the issues of the change pull requests, not of release pull requests or bots", () => {
    const prs = [
      pr(10, "learning: Show the forecast", ["feature"], { issues: [issue(3), issue(5)] }),
      pr(11, "learning: Fix the forecast", ["fix"], { issues: [issue(3)] }),
      pr(12, "Release v1.2.0", ["internal"], { issues: [issue(7)], headRef: "dev", baseRef: "main" }),
      pr(13, "release: Prepare v1.2.0", ["internal"], { issues: [issue(8)], headRef: "skyfay/release-next" }),
      pr(14, "deps: Update vitest", ["dependencies"], { issues: [issue(9)], author: "renovate[bot]" }),
      pr(15, "stats: Show the streak", ["feature"]),
    ]
    expect(issuesOf(prs, config)).toEqual([3, 5])
  })

  it("keeps the label on an issue a pull request after the release names again", () => {
    expect(issuesToUnlabel([3, 5, 9], [5, 12])).toEqual([3, 9])
    expect(issuesToUnlabel([3], [])).toEqual([3])
  })

  it("is on by default and can be switched off", () => {
    expect(config.nextReleaseLabel?.name).toBe("status: next release")
  })
})

describe("guide for contributors", () => {
  const scopes = { name: "contributing guide", url: "https://github.com/Skyfay/SkyLearn/blob/HEAD/CONTRIBUTING.md#pull-request-titles" }
  const withExample = { ...config, titleExample: "learning: Show the due forecast" }

  it("is only for contributors", () => {
    expect(needsGuide("ben", "CONTRIBUTOR", "Skyfay", config)).toBe(true)
    expect(needsGuide("ben", "FIRST_TIME_CONTRIBUTOR", "Skyfay", config)).toBe(true)
    expect(needsGuide("ben", "NONE", "Skyfay", config)).toBe(true)
    expect(needsGuide("Skyfay", "OWNER", "Skyfay", config)).toBe(false)
    expect(needsGuide("skyfay", "NONE", "Skyfay", config)).toBe(false)
    expect(needsGuide("anna", "COLLABORATOR", "Skyfay", config)).toBe(false)
    expect(needsGuide("anna", "MEMBER", "Skyfay", config)).toBe(false)
    expect(needsGuide("renovate[bot]", "NONE", "Skyfay", config)).toBe(false)
    expect(needsGuide("max", "NONE", "Skyfay", { ...config, maintainers: ["Max"] })).toBe(false)
  })

  it("finds what is missing", () => {
    expect(guideProblems({ title: "learning: Show the forecast", labels: [], author: "ben" }, config)).toEqual({ title: null, label: true })
    expect(guideProblems({ title: "learning: Show the forecast", labels: ["changelog: feature"], author: "ben" }, config)).toEqual({ title: null, label: false })
    expect(guideProblems({ title: "Fix typo", labels: ["changelog: fix"], author: "ben" }, config).title).toContain("Start the title with a scope")
    expect(guideProblems({ title: "learning: show the forecast.", labels: [], author: "ben" }, config).title).toBe("Start the text with a capital letter.")
    // An internal scope is fine as long as the label is not set yet.
    expect(guideProblems({ title: "ci: Cache the store", labels: [], author: "ben" }, config).title).toBeNull()
  })

  it("lists both missing things", () => {
    const body = guideComment("ben", "Skyfay", { title: "Start the title with a scope.", label: true }, false, withExample, scopes)!
    expect(body).toBe(
      [
        "<!-- skybot:pr-guide -->",
        "Thanks for the pull request, @ben! Two small things are missing:",
        "",
        "- **Title:** It becomes a line in the release notes, so please write it as `scope: What changed`, for example `learning: Show the due forecast`. All scopes are in the [contributing guide](https://github.com/Skyfay/SkyLearn/blob/HEAD/CONTRIBUTING.md#pull-request-titles). The check says: Start the title with a scope.",
        "- **Label:** Nothing to do for you. @Skyfay will add the `changelog: …` label.",
        "",
      ].join("\n"),
    )
    expect(body).not.toContain(";")
  })

  it("lists only what is missing", () => {
    const body = guideComment("ben", "Skyfay", { title: null, label: true }, false, config, scopes)!
    expect(body).toContain("One small thing is missing:")
    expect(body).not.toContain("**Title:**")
    expect(guideComment("ben", "Skyfay", { title: "x.", label: false }, false, config, scopes)).not.toContain("for example")
  })

  it("says nothing when all was right from the start, and thanks once fixed", () => {
    expect(guideComment("ben", "Skyfay", { title: null, label: false }, false, config, scopes)).toBeNull()
    expect(guideComment("ben", "Skyfay", { title: null, label: false }, true, config, scopes)).toBe("<!-- skybot:pr-guide -->\nTitle and label are all set. Thanks, @ben!\n")
  })

  it("asks for no scope in a repository without scopes", () => {
    const body = guideComment("ben", "Skyfay", { title: "Start the text with a capital letter.", label: false }, false, { ...config, scopes: [] }, scopes)!
    expect(body).toContain("so please write it as what changed, starting with a capital letter. The check says")
    expect(body).not.toContain("All scopes")
  })
})
