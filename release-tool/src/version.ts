// Versions: comparing them, the next one, prerelease counters and the files that carry them.

import type { Bump, VersionFile } from "./config.ts"

/** A version without `v`, optionally with a prerelease suffix like `-beta.1`. */
export const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export function parse(version: string): { major: number; minor: number; patch: number; pre: string | null } {
  const m = VERSION.exec(version.replace(/^v/, ""))
  if (!m) throw new Error(`Not a version: ${version}`)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null }
}

export function isVersion(version: string): boolean {
  return VERSION.test(version.replace(/^v/, ""))
}

export function isPrerelease(version: string): boolean {
  return parse(version).pre !== null
}

/** `1.2.3-beta.4` → `1.2.3`. */
export function baseOf(version: string): string {
  const v = parse(version)
  return `${v.major}.${v.minor}.${v.patch}`
}

/** The channel of a prerelease, `beta` for `1.2.0-beta.3`; null for a release. */
export function channelOf(version: string): string | null {
  const pre = parse(version).pre
  return pre ? (/^[A-Za-z]+/.exec(pre)?.[0].toLowerCase() ?? "pre") : null
}

/** Negative, zero or positive as `a` is below, equal to or above `b` (a prerelease sorts before its release). */
export function compareVersions(a: string, b: string): number {
  const pa = parse(a)
  const pb = parse(b)
  for (const k of ["major", "minor", "patch"] as const) if (pa[k] !== pb[k]) return pa[k] - pb[k]
  if (pa.pre === pb.pre) return 0
  if (pa.pre === null) return 1
  if (pb.pre === null) return -1
  return comparePre(pa.pre, pb.pre)
}

/** Semver precedence of two prerelease suffixes: numeric parts as numbers, `beta.10` after `beta.9`. */
function comparePre(a: string, b: string): number {
  const pa = a.split(".")
  const pb = b.split(".")
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1
    if (pb[i] === undefined) return 1
    const na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : null
    const nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : null
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb
    } else if (na !== null) return -1
    else if (nb !== null) return 1
    else if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1
  }
  return 0
}

/** `0.3.1` + minor → `0.4.0`. Accepts a leading `v` and a prerelease suffix, returns a plain version. */
export function nextVersion(current: string, bump: Bump): string {
  const { major, minor, patch } = parse(current)
  if (bump === "major") return `${major + 1}.0.0`
  if (bump === "minor") return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/** The next prerelease of `base` on a channel: one above the highest existing tag `v<base>-<channel>.N`, from 1. */
export function nextPrerelease(base: string, tags: string[], channel = "beta"): string {
  const prefix = `${baseOf(base)}-${channel}.`
  const used = tags
    .map((t) => t.replace(/^v/, ""))
    .filter((t) => t.startsWith(prefix) && /^\d+$/.test(t.slice(prefix.length)))
    .map((t) => Number(t.slice(prefix.length)))
  return `${prefix}${Math.max(0, ...used) + 1}`
}

/** The highest tag of the list, optionally only releases (no prerelease); null when there is none. */
export function highestTag(tags: string[], stableOnly = false): string | null {
  const list = tags.filter(isVersion).filter((t) => !stableOnly || !isPrerelease(t))
  return list.sort(compareVersions).at(-1) ?? null
}

/** The tag a release is compared with: the release before it, or for a prerelease the tag before it of any kind. */
export function previousTag(tags: string[], version: string): string | null {
  const below = tags.filter(isVersion).filter((t) => compareVersions(t, version) < 0)
  return highestTag(below, !isPrerelease(version))
}

/** An exact version, or patch, minor or major from the current one. */
export function resolveVersion(wanted: string, current: string): string {
  if (wanted === "patch" || wanted === "minor" || wanted === "major") return nextVersion(current, wanted)
  const v = wanted.replace(/^v/, "")
  if (!isVersion(v)) throw new Error(`Not a version: ${wanted} (use 1.2.3, patch, minor, major or auto)`)
  return v
}

/** The Docker tags of a release: the version, then `latest` and `vX` (from v1 on), or for a prerelease its channel. */
export function dockerTags(version: string): string[] {
  const tag = `v${version.replace(/^v/, "")}`
  const channel = channelOf(tag)
  if (channel) return [tag, channel]
  const major = parse(tag).major
  return [tag, "latest", ...(major > 0 ? [`v${major}`] : [])]
}

const DEFAULT_PATTERN = /"version"\s*:\s*"([^"]*)"/

function patternOf(file: VersionFile): RegExp {
  return typeof file === "string" || !file.pattern ? DEFAULT_PATTERN : new RegExp(file.pattern, "m")
}

export function pathOf(file: VersionFile): string {
  return typeof file === "string" ? file : file.path
}

/** The version a version file names. */
export function readVersion(text: string, file: VersionFile): string {
  const m = patternOf(file).exec(text)
  if (!m || m[1] === undefined) throw new Error(`${pathOf(file)} has no version${typeof file === "string" ? " field" : ` matching ${(file as { pattern?: string }).pattern}`}`)
  return m[1]
}

/** The text of a version file with another version, the rest as it was. */
export function writeVersion(text: string, file: VersionFile, version: string): string {
  const pattern = patternOf(file)
  const m = pattern.exec(text)
  if (!m || m[1] === undefined) throw new Error(`${pathOf(file)} has no version to replace`)
  const start = m.index + m[0].indexOf(m[1])
  return text.slice(0, start) + version + text.slice(start + m[1].length)
}
