# Break My Repo

A debugging game that plants **one realistic bug** in a temporary copy of your JavaScript/TypeScript repository and times how long you take to find it.

![Break My Repo Demo](./docs/assets/demo.gif)

- **CLI** (`packages/cli`): Works on your real JS/TS repos that have tests, using the TypeScript AST compiler API—never regex/text replacement.
- **Web Demo** (`apps/web`): 5 built-in code puzzles with a live timer, hints, diff reveal, and shareable score. Zero uploads, zero backend, zero code execution.
- **Sample App** (`examples/sample-app`): Small Node test project used for verifying and demonstrating the CLI.

> **Live Demo:** [https://break-my-repo.vercel.app](https://break-my-repo.vercel.app)

---

## Safety First

> **Warning:** The CLI runs your project's test suite. Use it **only on trusted code**.

- **Original files are never modified.** Work happens exclusively inside a fresh temporary directory under the OS temp folder.
- **No symlinked `node_modules`.** `node_modules` is copied into the temp folder (if it exceeds `--max-node-modules-mb`, the CLI stops and asks before proceeding).
- **`.env` files are skipped by default.** (Use `--include-env` only if tests require them and you explicitly approve.)
- **Automatic safe cleanup.** The temp folder is deleted when the game ends, on `Ctrl+C` (`SIGINT`), `SIGTERM`, or unexpected errors—and only after verifying the folder is inside `os.tmpdir()` and carries this run's ownership token.
- **Test-run timeout.** Every test execution has a strict timeout (default `30000ms`) and kills the full process tree if a planted bug triggers an infinite loop.
- **Flakiness guard.** Baseline tests must **pass twice** before planting a bug, and a candidate bug is kept only if it makes tests **fail twice consistently**.

---

## Bug Types (AST-Based)

All mutations are generated using the TypeScript compiler API (`typescript`) and re-parsed to guarantee zero syntax errors:

| Bug Type | Example |
|---|---|
| `flipped-condition` | `===` ↔ `!==`, `&&` ↔ `\|\|`, `<` ↔ `>=`, `!flag` → `flag` |
| `off-by-one` | `<` ↔ `<=`, `>` ↔ `>=`, `+ 1` ↔ `- 1` |
| `removed-await` | `await fetchTaxRate(...)` → `fetchTaxRate(...)` |
| `swapped-arguments` | `applyEntry(from, to, amt)` → `applyEntry(to, from, amt)` |
| `removed-check` | Deletes a guard `if (...) return/throw ...;` |

---

## CLI Usage

> Not published to npm yet. Run locally from this repository after building:

```bash
npm --prefix packages/cli install
npm --prefix packages/cli run build

# Run against the included sample app
node packages/cli/dist/cli.js examples/sample-app
```

When published in the future, it can be invoked directly with:

```bash
npx break-my-repo [target-dir] [options]
```

### Options

| Flag | Description |
|---|---|
| `--test <cmd>` | Custom test command (default: `npm test`) |
| `--timeout <ms>` | Per-test-run timeout in ms (default: `30000`) |
| `--bug-type <type>` | Restrict to one bug type |
| `--seed <n>` | Deterministic seed for bug selection |
| `--include-env` | Copy `.env` files into the temp sandbox (skipped by default) |
| `--max-node-modules-mb <n>` | Max `node_modules` size allowed to copy (default: `500`) |
| `--non-interactive` | Plant & verify a bug, print JSON summary, and clean up |

### During a Round

```text
guess> src/cart.mjs:29   # Submit your guess (file:line)
guess> hint              # Reveal up to 4 graduated hints (-150 pts each)
guess> give up           # End the round and inspect the unified diff
```

---

## Screenshots

| CLI Session (`examples/sample-app`) | Web Demo (Desktop & Puzzles) |
|---|---|
| ![CLI Screenshot](./docs/assets/cli-session.png) | ![Web Demo Screenshot](./docs/assets/web-demo.png) |

---

## Web Demo Development

```bash
npm --prefix apps/web install
npm --prefix apps/web run dev
npm --prefix apps/web run build
```

All 5 puzzles are static TypeScript snippets bundled in `apps/web/src/data/puzzles.ts`. Visitor code is never uploaded, sent to a server, or executed.

---

## Running Tests

```bash
# CLI unit tests (AST mutators, sandbox safety, timeout handling, scoring, diff)
npm --prefix packages/cli test

# Sample app tests
npm --prefix examples/sample-app test

# Web demo production build
npm --prefix apps/web run build
```

---

## License

MIT © [zoro-uchiha-007](https://github.com/zoro-uchiha-007)
