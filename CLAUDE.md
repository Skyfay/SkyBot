# Skyfay Workflows

The shared release flow of the Skyfay repositories: the release tool (`release-tool/`, TypeScript on Node 24, no runtime dependencies) and reusable GitHub workflows (`.github/workflows/`). `README.md` is the reference for setting it up.

- **Release rules** for pull requests and releases in the repositories that use Skyfay Workflows are in [AGENTS.md](AGENTS.md), the single source; keep them there and nowhere else. A change to the tool's behaviour updates AGENTS.md and README.md in the same pull request.
- **Developing:** `cd release-tool && pnpm install && pnpm test && pnpm typecheck`. `src/notes.ts`, `src/version.ts`, `src/config.ts`, `src/bot.ts` and `src/images.ts` are pure and tested in `test/`; `src/cli.ts` and `src/images-cli.ts` talk to git, GitHub and Docker. A change to the notes, versions or checks comes with its test.
- **Workflows:** actions pinned by commit SHA, secrets passed explicitly (never `secrets: inherit`), `tool-ref` equal to the `uses:` ref.
- **Pull requests** go from a feature branch into `main`. English everywhere. No AI attribution in commits or pull requests.
- **Releasing this repository** means moving the `v1` tag to a tested commit of `main`; only the owner decides that. A change that breaks the inputs of a workflow needs `v2`.
