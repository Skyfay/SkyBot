# Skyfay Workflows

The shared release flow of the Skyfay repositories: the release tool (`release-tool/`, TypeScript on Node 24, no runtime dependencies) and reusable GitHub workflows (`.github/workflows/`). `README.md` is the reference for setting it up.

- **Release rules** for pull requests and releases in the repositories that use Skyfay Workflows are in [AGENTS.md](AGENTS.md), the single source, keep them there and nowhere else. A change to the tool's behaviour updates AGENTS.md and README.md in the same pull request.
- **Developing:** `cd release-tool && pnpm install && pnpm test && pnpm typecheck`. `src/notes.ts`, `src/version.ts`, `src/config.ts`, `src/bot.ts` and `src/images.ts` are pure and tested in `test/`, `src/cli.ts` and `src/images-cli.ts` talk to git, GitHub and Docker. A change to the notes, versions or checks comes with its test.
- **Workflows:** actions pinned by commit SHA, secrets passed explicitly (never `secrets: inherit`), `tool-ref` equal to the `uses:` ref.
- **Pull requests** go from a feature branch into `main`. English everywhere. No AI attribution in commits or pull requests.
- **Releasing this repository** is automatic: after every push to `main` whose Self-test passes, its job *Move v1* points the `v1` tag at that commit (only forward), and *Run the release bots* then starts the release bot of every repository in `.github/release-bot-repositories.txt`. A new repository of the shared flow goes in that file. Nobody moves `v1` by hand and nobody needs to ask before a merge. So everything merged into `main` must stay compatible with the callers of `v1`. A change that breaks the inputs of a workflow needs `v2`: first change *Move v1* to move `v2`, keep `v1` where it is, and let the callers switch on their own.
