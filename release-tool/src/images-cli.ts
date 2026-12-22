// The image steps of the workflows, configured through environment variables:
//
//   node release-tool/src/images-cli.ts matrix      IMAGES, PLATFORMS, GITHUB_REPOSITORY_OWNER, DOCKERHUB_NAMESPACE, PRERELEASE
//   node release-tool/src/images-cli.ts smoke       IMAGE_JSON, IMAGE_REF
//   node release-tool/src/images-cli.ts manifests   IMAGES, PLATFORMS, REGISTRY, TAG, DOCKER_TAGS, DOCKERHUB_NAMESPACE, PRERELEASE
//
// PRERELEASE (`true` for a prerelease) leaves out the images marked `stable-only`.

import { execFileSync, spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import { imageMatrix, manifestCommands, parseImages, readmeImages, releaseImages, smokePlan, type Image } from "./images.ts"

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback
  if (value === undefined) throw new Error(`${name} is not set.`)
  return value
}

function output(values: Record<string, string>): void {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join("")
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines)
  else process.stdout.write(lines)
}

function platforms(): string[] {
  const list = JSON.parse(env("PLATFORMS", '["linux/amd64","linux/arm64"]')) as unknown
  if (!Array.isArray(list) || !list.length || !list.every((p) => typeof p === "string" && /^[a-z]+\/[a-z0-9]+(\/[a-z0-9]+)?$/.test(p))) {
    throw new Error('The input platforms must be a JSON list like ["linux/amd64","linux/arm64"].')
  }
  return list as string[]
}

function prerelease(): boolean {
  return env("PRERELEASE", "false") === "true"
}

function matrix(): void {
  const images = releaseImages(parseImages(env("IMAGES", "[]")), prerelease())
  output({
    matrix: JSON.stringify(imageMatrix(images, platforms())),
    count: String(images.length),
    // The images whose README goes to Docker Hub (a JSON list for the readme job's matrix).
    readme: JSON.stringify(readmeImages(images)),
    "readme-count": String(readmeImages(images).length),
    registry: `ghcr.io/${env("GITHUB_REPOSITORY_OWNER").toLowerCase()}`,
    // Image references are lower case, GitHub owners need not be.
    dockerhub: env("DOCKERHUB_NAMESPACE", "").trim().toLowerCase(),
  })
}

async function smoke(): Promise<void> {
  const image = JSON.parse(env("IMAGE_JSON")) as Image
  const ref = env("IMAGE_REF")
  const plan = smokePlan(image, ref, () => randomBytes(32).toString("base64"))
  if (plan.kind === "none") return console.log("No health check or smoke command for this image: nothing to test.")
  if (plan.kind === "command") {
    console.log("Running the smoke command of the image.")
    const result = spawnSync("bash", ["-euo", "pipefail", "-c", plan.command], { stdio: "inherit", env: { ...process.env, IMAGE_REF: ref } })
    process.exit(result.status ?? 1)
  }
  // A self-signed certificate (an app that serves HTTPS itself) is fine for the smoke test.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"
  execFileSync("docker", plan.runArgs, { stdio: ["ignore", "ignore", "inherit"] })
  try {
    for (let i = 1; i <= plan.timeout; i++) {
      const ok = await fetch(plan.url, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false)
      if (ok) return console.log(`Health check passed after ${i}s (${plan.url}).`)
      await new Promise((r) => setTimeout(r, 1000))
    }
    console.error(`::error::The container did not answer on ${plan.url} within ${plan.timeout}s.`)
    spawnSync("docker", ["logs", "smoke"], { stdio: "inherit" })
    process.exitCode = 1
  } finally {
    spawnSync("docker", ["rm", "-f", "smoke"], { stdio: "ignore" })
  }
}

function manifests(): void {
  const tags = env("DOCKER_TAGS").split(/\s+/).filter(Boolean)
  const namespace = env("DOCKERHUB_NAMESPACE", "").trim().toLowerCase()
  for (const args of manifestCommands(releaseImages(parseImages(env("IMAGES")), prerelease()), platforms(), env("REGISTRY"), env("TAG"), tags, namespace || null)) {
    console.log(`docker ${args.join(" ")}`)
    execFileSync("docker", args, { stdio: "inherit" })
  }
}

const command = process.argv[2]
if (command === "matrix") matrix()
else if (command === "smoke") await smoke()
else if (command === "manifests") manifests()
else {
  console.error("usage: images-cli.ts matrix | smoke | manifests")
  process.exit(2)
}
