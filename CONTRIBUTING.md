# Contributing to RelayDock

Use a local Demo session to reproduce the behavior you want to change. Keep production data, credentials and private work notes out of issues, screenshots and commits.

## Local development

Install Git, Node.js 24 LTS and [pnpm 12.31.0](package.json). See [supported Node versions](docs/configuration.md#one-click-installer) for other options. From your clone, create a branch and start Demo.

```bash
git switch -c feat/your-change
pnpm install --frozen-lockfile
pnpm dev:demo
```

Open `http://127.0.0.1:5173`. The API listens on loopback port 8790. This session ignores configured executors and uses in-memory simulated tasks without authentication. Try [an example task](docs/configuration.md#first-task), then stop both processes with **Ctrl+C**.

For configured development, read [Security](docs/configuration.md#security), run [the doctor](docs/configuration.md#first-run-doctor) and use `pnpm dev`. Keep credentials in the server environment. Never put them in `VITE_*` variables or fixtures.

## Making a change

- Read the [engineering guide](AGENTS.md). Keep TypeScript strict and use existing dependencies where possible.
- Put shared types, event payloads and bot state mappings in [the protocol package](packages/protocol). Update [MockAdapter](apps/server/src/MockAdapter.ts) and contract tests alongside API changes.
- Exercise new UI behavior with MockAdapter first. Route real commands through the Adapter Hub. Keep live logs virtualized and batch incoming events.
- Cover the behavior with a regression test. CLI tests use [local fixtures](apps/server/test/fixtures) so contributors can run them without provider accounts.
- Update [README.md](README.md) and [llms.txt](llms.txt) when setup, user workflows or API contracts change.

## Before you push

Run all four commands from the repository root.

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

For UI changes, inspect the overview and a task detail at 1280 px and around 390 px. Check for horizontal overflow, clipped text and overlapping cards. Confirm the six Demo bot states have the expected colors and animations.

## Pull requests

Review `git diff --check` and the staged diff. Use a descriptive commit subject and keep each PR focused on one outcome. Push your branch with `git push -u origin HEAD`.

In the upstream repository, [GitHub Actions](docs/release.md#automatic-pull-requests) opens a PR from a new `feat/**` branch to `main`. Check for the existing PR before creating one. For a fork, open a PR against upstream `main` on GitHub.

Explain what changed, how to reproduce it and which checks you ran. Include relevant test results, limitations and sanitized screenshots for visible changes. Label Demo data explicitly. Leave merging to a human reviewer.
