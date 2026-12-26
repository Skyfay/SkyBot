import fs from "node:fs"
import path from "node:path"
import { mergeConfig, readDefaults, type Config, type RepositoryConfig } from "../src/config.ts"
import type { PullRequest } from "../src/notes.ts"

export const repo = "Skyfay/SkyLearn"

/** The shared defaults plus a SkyLearn-like repository config. */
export const config: Config = mergeConfig(
  readDefaults(),
  JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/release.json"), "utf8")) as RepositoryConfig,
)

/** A pull request, labels without a space get the `changelog: ` prefix. */
export function pr(number: number, title: string, labels: string[], extra: Partial<PullRequest> = {}): PullRequest {
  const prefixed = labels.map((l) => (l.includes(" ") ? l : `changelog: ${l}`))
  return { number, title, body: null, labels: prefixed, author: "Skyfay", contributors: [], issues: [], headRef: `skyfay/b${number}`, baseRef: "dev", ...extra }
}

/** The end of a line by the owner: `by @Skyfay in #N`. */
export const link = (n: number) => `by @Skyfay in #${n}`
