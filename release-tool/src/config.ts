// The configuration of a repository: release-tool/defaults.json plus the repository's own
// .github/release.json. Lists in the repository file add to the defaults (extraCategories,
// internalScopes) or replace them (everything else).

import fs from "node:fs"
import path from "node:path"

export type Bump = "major" | "minor" | "patch"

export type Category = {
  /** The label without the prefix: `feature` for the label `changelog: feature`. */
  id: string
  title: string
  bump: Bump
  color: string
  description: string
  /** A scope only this category may use (`deps` for dependencies), its lines do not repeat it. */
  scope?: string
}

/** A category a repository adds, placed after the category `after` (or before the hidden ones at the end). */
export type ExtraCategory = Category & { after?: string }

export type Hidden = { id: string; color: string; description: string }

export type Scope = { id: string; description: string }

/** A file that carries the version. Without a pattern the first `"version": "..."` of the file, with one, its first capture group. */
export type VersionFile = string | { path: string; pattern?: string }

/**
 * An image named in the Docker section of the notes: its full name (`ghcr.io/skyfay/app`), or the
 * name with a label (`{ "image": "ghcr.io/skyfay/app-netd", "label": "Lookup service" }`). `tag`
 * names an image that carries one fixed tag instead of the release's tags (`{ "image":
 * "skyfay/app", "label": "CI Image", "tag": "ci" }`), `stableOnly` leaves it out of prereleases.
 */
export type DockerImage = string | { image: string; label?: string; tag?: string; stableOnly?: boolean }

export type Config = {
  labelPrefix: string
  categories: Category[]
  hidden: Hidden[]
  unlabeled: { title: string; bump: Bump }
  /** The labels that steer the release preparation pull request: `release: major`, ..., `release: beta`. */
  releaseLabelPrefix: string
  releaseLabels: Hidden[]
  /** The branch of the release preparation pull request the bot keeps up to date. */
  releasePrepareBranch: string
  /** The label of an issue whose pull request is merged into dev and waits for its release. Null for none. */
  nextReleaseLabel: { name: string; color: string; description: string } | null
  /** A good title for the guide comment on pull requests of contributors, like `storage: Keep the real age of a remote listing`. */
  titleExample: string | null
  /** The scopes a title starts with, in the order the notes group them. Without any, titles need no scope. */
  scopes: Scope[]
  /** Scopes only for pull requests labelled internal. */
  internalScopes: Scope[]
  /** GitHub logins never named as reporters or requesters, besides the repository owner. They are named as authors. */
  maintainers: string[]
  /** The branch releases are merged into, and the branch work is merged into. */
  releaseBranch: string
  devBranch: string
  /** The files that carry the version, the first one is where the current version is read. */
  versionFiles: VersionFile[]
  /** Whether `X.Y.Z-beta.N` releases are allowed. */
  prerelease: boolean
  /** The Docker section at the end of the notes: images on Docker Hub (or any registry) and platforms. Null for none. */
  docker: { images: DockerImage[]; platforms: string[] } | null
  /** A file with the notes of the first release (when the repository has no tag yet). Null lists the merged pull requests instead. */
  initialRelease: string | null
}

export type RepositoryConfig = Partial<Omit<Config, "categories">> & {
  extraCategories?: ExtraCategory[]
  /** Replaces the shared categories completely, rarely needed. */
  categories?: Category[]
}

const DEFAULTS_FILE = path.resolve(import.meta.dirname, "../defaults.json")

export function readDefaults(): Config {
  const { $comment: _, ...defaults } = JSON.parse(fs.readFileSync(DEFAULTS_FILE, "utf8")) as Config & { $comment?: string }
  return { ...defaults, scopes: defaults.scopes ?? [] }
}

/** The defaults with a repository's configuration on top. */
export function mergeConfig(defaults: Config, repo: RepositoryConfig): Config {
  const { extraCategories = [], categories, internalScopes = [], ...rest } = repo
  const merged: Config = { ...defaults, ...stripMeta(rest) }
  const list = [...(categories ?? defaults.categories)]
  for (const extra of extraCategories) {
    const { after, ...category } = extra
    const at = after ? list.findIndex((c) => c.id === after) : -1
    if (after && at < 0) throw new Error(`release.json: extraCategories ${extra.id} comes after an unknown category ${after}`)
    list.splice(at < 0 ? list.length : at + 1, 0, category)
  }
  merged.categories = list
  merged.internalScopes = [...defaults.internalScopes, ...internalScopes.filter((s) => !defaults.internalScopes.some((d) => d.id === s.id))]
  validate(merged)
  return merged
}

function stripMeta<T extends object>(value: T): T {
  const copy = { ...value } as Record<string, unknown>
  delete copy.$schema
  delete copy.$comment
  return copy as T
}

function validate(config: Config): void {
  const ids = [...config.categories.map((c) => c.id), ...config.hidden.map((h) => h.id)]
  const dupe = ids.find((id, i) => ids.indexOf(id) !== i)
  if (dupe) throw new Error(`release.json: the category ${dupe} is defined twice`)
  const scopes = [...config.scopes, ...config.internalScopes].map((s) => s.id)
  const dupeScope = scopes.find((id, i) => scopes.indexOf(id) !== i)
  if (dupeScope) throw new Error(`release.json: the scope ${dupeScope} is defined twice`)
  for (const c of config.categories) {
    if (!["major", "minor", "patch"].includes(c.bump)) throw new Error(`release.json: category ${c.id} has an unknown bump ${c.bump}`)
  }
  if (!config.versionFiles.length) throw new Error("release.json: versionFiles is empty")
}

/** The configuration of the repository in `root`: defaults plus `.github/release.json` when it exists. */
export function loadConfig(root: string): Config {
  const file = path.join(root, ".github/release.json")
  const repo = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as RepositoryConfig) : {}
  return mergeConfig(readDefaults(), repo)
}

/** The full label of a category or hidden id. */
export function labelOf(config: Config, id: string): string {
  return `${config.labelPrefix}${id}`
}
