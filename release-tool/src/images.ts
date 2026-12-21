// The Docker images of the image workflows: the build matrix, the smoke test and the manifests.
// Pure functions; images-cli.ts runs them.

/** One entry of the `images` input of release.yml and image-pr-build.yml. */
export type Image = {
  /** The repository name on GHCR and Docker Hub: `ghcr.io/<owner>/<name>`, `<namespace>/<name>`. */
  name: string
  context?: string
  dockerfile?: string
  /** Extra build arguments, one `KEY=value` per line; `VERSION=<tag>` is always passed. */
  "build-args"?: string
  /** The OCI description and licence labels. */
  description?: string
  license?: string
  /** The smoke test: a health path on `port` (or a full URL) that must answer... */
  health?: string
  port?: number
  /** ...within `timeout` seconds, with these variables... */
  timeout?: number
  env?: Record<string, string>
  /** ...and these set to a random value each (secrets the app needs to start). */
  "random-env"?: string[]
  /** Or a shell command that tests the image itself; it gets IMAGE_REF. */
  smoke?: string
  /** The README pushed to Docker Hub for this image, instead of the workflow's `dockerhub-readme`. */
  readme?: string
}

export type MatrixEntry = { image: Image; platform: string; suffix: string; runner: string; label: string }

const NAME = /^[a-z0-9][a-z0-9._-]*$/

/** Parses and checks the `images` input. */
export function parseImages(json: string): Image[] {
  const images = JSON.parse(json || "[]") as unknown
  if (!Array.isArray(images)) throw new Error("The input images must be a JSON list.")
  for (const image of images) {
    if (typeof image !== "object" || image === null || typeof (image as Image).name !== "string" || !NAME.test((image as Image).name)) {
      throw new Error(`Every image needs a lower-case name: ${JSON.stringify(image)}`)
    }
  }
  const names = images.map((i: Image) => i.name)
  if (new Set(names).size !== names.length) throw new Error("Two images have the same name.")
  return images as Image[]
}

/** `linux/arm64` → `arm64`, `linux/arm/v7` → `armv7`. */
export function suffixOf(platform: string): string {
  return platform.split("/").slice(1).join("")
}

/** One build per image and platform, each on a native runner. The label names the job: the platform, and the image when there are several. */
export function imageMatrix(images: Image[], platforms: string[]): { include: MatrixEntry[] } {
  return {
    include: images.flatMap((image) =>
      platforms.map((platform) => {
        const suffix = suffixOf(platform)
        return {
          image,
          platform,
          suffix,
          runner: suffix.startsWith("arm") ? "ubuntu-24.04-arm" : "ubuntu-latest",
          label: images.length === 1 ? suffix : `${image.name}, ${suffix}`,
        }
      }),
    ),
  }
}

export type SmokePlan =
  | { kind: "none" }
  | { kind: "command"; command: string }
  | { kind: "health"; runArgs: string[]; url: string; timeout: number }

/** What the smoke test of an image does. `random` makes the value of a `random-env` variable. */
export function smokePlan(image: Image, imageRef: string, random: () => string): SmokePlan {
  if (image.smoke) return { kind: "command", command: image.smoke }
  if (!image.health) return { kind: "none" }
  const port = image.port ?? 3000
  const env = [...Object.entries(image.env ?? {}).map(([k, v]) => `${k}=${v}`), ...(image["random-env"] ?? []).map((k) => `${k}=${random()}`)]
  const url = /^https?:\/\//.test(image.health) ? image.health : `http://localhost:${port}${image.health}`
  return {
    kind: "health",
    runArgs: ["run", "-d", "--name", "smoke", "-p", `${port}:${port}`, ...env.flatMap((e) => ["-e", e]), imageRef],
    url,
    timeout: image.timeout ?? 60,
  }
}

/** The `imagetools create` calls of a release: every tag on GHCR and, with a namespace, on Docker Hub, from the per-platform images. */
export function manifestCommands(images: Image[], platforms: string[], registry: string, tag: string, tags: string[], dockerhub: string | null): string[][] {
  return images.flatMap((image) => {
    const sources = platforms.map((p) => `${registry}/${image.name}:${tag}-${suffixOf(p)}`)
    const targets = [`${registry}/${image.name}`, ...(dockerhub ? [`${dockerhub}/${image.name}`] : [])]
    return targets.flatMap((target) => tags.map((t) => ["buildx", "imagetools", "create", "-t", `${target}:${t}`, ...sources]))
  })
}
