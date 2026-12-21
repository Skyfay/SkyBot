import { describe, expect, it } from "vitest"
import { imageMatrix, manifestCommands, parseImages, smokePlan, suffixOf } from "../src/images.ts"

const skylearn = parseImages(
  JSON.stringify([{ name: "skylearn", health: "/api/health", port: 3000, env: { APP_URL: "http://localhost:3000" }, "random-env": ["BETTER_AUTH_SECRET"] }]),
)
const platforms = ["linux/amd64", "linux/arm64"]

describe("images", () => {
  it("refuses names a registry would refuse and duplicates", () => {
    expect(() => parseImages('[{"name":"SkyLearn"}]')).toThrow("lower-case")
    expect(() => parseImages('{"name":"x"}')).toThrow("list")
    expect(() => parseImages('[{"name":"x"},{"name":"x"}]')).toThrow("same name")
    expect(parseImages("")).toEqual([])
  })

  it("builds every image on a native runner per platform", () => {
    expect(imageMatrix(skylearn, platforms).include.map((e) => [e.label, e.runner])).toEqual([
      ["amd64", "ubuntu-latest"],
      ["arm64", "ubuntu-24.04-arm"],
    ])
    const two = parseImages('[{"name":"server"},{"name":"worker"}]')
    expect(imageMatrix(two, ["linux/amd64"]).include.map((e) => e.label)).toEqual(["server, amd64", "worker, amd64"])
    expect(suffixOf("linux/arm/v7")).toBe("armv7")
  })

  it("starts the container with its variables and random secrets for the health check", () => {
    const plan = smokePlan(skylearn[0], "img:1", () => "r4nd0m")
    expect(plan).toEqual({
      kind: "health",
      runArgs: ["run", "-d", "--name", "smoke", "-p", "3000:3000", "-e", "APP_URL=http://localhost:3000", "-e", "BETTER_AUTH_SECRET=r4nd0m", "img:1"],
      url: "http://localhost:3000/api/health",
      timeout: 60,
    })
    expect(smokePlan({ name: "x", health: "https://localhost:8443/health" }, "img", () => "")).toMatchObject({ url: "https://localhost:8443/health" })
    expect(smokePlan({ name: "x", smoke: "docker run --rm $IMAGE_REF --version" }, "img", () => "")).toEqual({ kind: "command", command: "docker run --rm $IMAGE_REF --version" })
    expect(smokePlan({ name: "x" }, "img", () => "")).toEqual({ kind: "none" })
  })

  it("combines the platform images into every tag, on Docker Hub only with a namespace", () => {
    const calls = manifestCommands(skylearn, platforms, "ghcr.io/skyfay", "v1.2.0", ["v1.2.0", "latest", "v1"], "skyfay")
    expect(calls).toHaveLength(6)
    expect(calls[0]).toEqual(["buildx", "imagetools", "create", "-t", "ghcr.io/skyfay/skylearn:v1.2.0", "ghcr.io/skyfay/skylearn:v1.2.0-amd64", "ghcr.io/skyfay/skylearn:v1.2.0-arm64"])
    expect(calls[5][4]).toBe("skyfay/skylearn:v1")
    expect(manifestCommands(skylearn, platforms, "ghcr.io/skyfay", "v1.2.0-beta.1", ["v1.2.0-beta.1", "beta"], null)).toHaveLength(2)
  })
})
