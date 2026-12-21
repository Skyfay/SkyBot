import { describe, expect, it } from "vitest"
import { mergeConfig, readDefaults } from "../src/config.ts"
import {
  channelOf,
  compareVersions,
  dockerTags,
  highestTag,
  nextPrerelease,
  nextVersion,
  previousTag,
  readVersion,
  resolveVersion,
  writeVersion,
} from "../src/version.ts"
import { config } from "./helpers.ts"

describe("versions", () => {
  it("counts up from a release or a prerelease", () => {
    expect(nextVersion("v0.3.1", "patch")).toBe("0.3.2")
    expect(nextVersion("0.3.1", "minor")).toBe("0.4.0")
    expect(nextVersion("v1.2.3", "major")).toBe("2.0.0")
    expect(nextVersion("1.2.0-beta.3", "patch")).toBe("1.2.1")
    expect(() => nextVersion("latest", "patch")).toThrow()
  })

  it("compares versions with semver precedence", () => {
    expect(compareVersions("1.0.0", "v0.9.9")).toBeGreaterThan(0)
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBeLessThan(0)
    expect(compareVersions("v1.2.0", "1.2.0")).toBe(0)
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0)
    expect(compareVersions("1.0.0-beta.10", "1.0.0-beta.9")).toBeGreaterThan(0)
    expect(compareVersions("1.0.0-rc.1", "1.0.0-beta.2")).toBeGreaterThan(0)
  })

  it("resolves the wanted version, major only by hand", () => {
    expect(resolveVersion("major", "1.4.2")).toBe("2.0.0")
    expect(resolveVersion("v2.0.0", "1.4.2")).toBe("2.0.0")
    expect(resolveVersion("2.0.0-beta.1", "1.4.2")).toBe("2.0.0-beta.1")
    expect(() => resolveVersion("next", "1.4.2")).toThrow("auto")
  })
})

describe("prereleases", () => {
  const tags = ["v1.0.0", "v1.1.0-beta.1", "v1.1.0-beta.2", "v1.0.1", "v1.1.0-beta.10", "v0.9.0"]

  it("counts the beta of a version from the existing tags", () => {
    expect(nextPrerelease("1.2.0", tags)).toBe("1.2.0-beta.1")
    expect(nextPrerelease("1.1.0", tags)).toBe("1.1.0-beta.11")
    expect(nextPrerelease("1.1.0-beta.4", tags)).toBe("1.1.0-beta.11")
  })

  it("finds the last release and the tag before a version", () => {
    expect(highestTag(tags)).toBe("v1.1.0-beta.10")
    expect(highestTag(tags, true)).toBe("v1.0.1")
    expect(highestTag([])).toBeNull()
    // A release is compared with the release before it, a prerelease with the tag before it.
    expect(previousTag(tags, "1.1.0")).toBe("v1.0.1")
    expect(previousTag(tags, "1.1.0-beta.11")).toBe("v1.1.0-beta.10")
    expect(previousTag(tags, "0.9.0")).toBeNull()
  })

  it("tags a prerelease with its channel and never latest or vX", () => {
    expect(dockerTags("1.1.0-beta.2")).toEqual(["v1.1.0-beta.2", "beta"])
    expect(channelOf("2.0.0-rc.1")).toBe("rc")
    expect(dockerTags("1.4.2")).toEqual(["v1.4.2", "latest", "v1"])
    expect(dockerTags("0.4.2")).toEqual(["v0.4.2", "latest"])
  })
})

describe("version files", () => {
  it("replaces the first version field of a JSON file and keeps the rest", () => {
    const text = '{\n  "name": "x",\n  "version": "1.0.0",\n  "dependencies": { "a": { "version": "9.9.9" } }\n}\n'
    expect(readVersion(text, "package.json")).toBe("1.0.0")
    expect(writeVersion(text, "package.json", "1.1.0")).toBe(text.replace('"1.0.0"', '"1.1.0"'))
    expect(() => readVersion("{}", "package.json")).toThrow("no version")
  })

  it("replaces the capture group of a pattern", () => {
    const file = { path: "src/version.go", pattern: 'Version = "([^"]+)"' }
    const text = 'package x\n\nconst Version = "1.0.0"\n'
    expect(readVersion(text, file)).toBe("1.0.0")
    expect(writeVersion(text, file, "2.0.0-beta.1")).toBe('package x\n\nconst Version = "2.0.0-beta.1"\n')
  })
})

describe("config", () => {
  it("puts extra categories after the named one and keeps the shared order", () => {
    expect(config.categories.map((c) => c.id)).toEqual(["breaking", "security", "feature", "improvement", "content", "design", "changed", "removed", "fix", "performance", "translations", "docs", "dependencies"])
    expect(config.categories.find((c) => c.id === "breaking")?.bump).toBe("minor")
  })

  it("adds internal scopes to the shared ones", () => {
    const merged = mergeConfig(readDefaults(), { internalScopes: [{ id: "content-tools", description: "x" }] })
    expect(merged.internalScopes.map((s) => s.id)).toContain("ci")
    expect(merged.internalScopes.map((s) => s.id)).toContain("content-tools")
  })

  it("refuses duplicates and unknown places", () => {
    expect(() => mergeConfig(readDefaults(), { extraCategories: [{ id: "fix", title: "x", bump: "patch", color: "000000", description: "" }] })).toThrow("twice")
    expect(() => mergeConfig(readDefaults(), { extraCategories: [{ id: "x", title: "x", bump: "patch", color: "000000", description: "", after: "nope" }] })).toThrow("unknown")
    expect(() => mergeConfig(readDefaults(), { scopes: [{ id: "ci", description: "" }] })).toThrow("twice")
  })

  it("prefixes every label the same way", () => {
    const labels = [...config.categories, ...config.hidden].map((c) => `${config.labelPrefix}${c.id}`)
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels.every((l) => l.startsWith("changelog: "))).toBe(true)
  })
})
