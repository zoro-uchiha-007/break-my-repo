# Break My Repo

A friendly game that helps you spot realistic bugs in real code — even if you build with AI and don't read code well.

![Break My Repo Demo](./docs/assets/demo.gif)

---

## Play in Your Browser

**No install, no account, nothing uploaded.** Open the game on your phone or laptop:

👉 **[https://break-my-repo.vercel.app](https://break-my-repo.vercel.app)**

- **Beginner Mode (on by default):** Starts with a 3-step visual walkthrough, tells each puzzle as an everyday story (like *"Signed-out users get in"*), explains any line in plain English when you tap it, removes timer pressure and penalties, and gives you a copyable prompt to ask your AI coding tool after each round.
- **Expert Mode:** Includes a live timer, scoring, hints penalty, unified diff reveal, and a shareable score card.
- **Play Your Own Code (browser only):** Click **Own code** to drop a folder or ZIP, pick files, or paste a public GitHub link (JS/TS only). Everything is parsed in your browser using the TypeScript AST compiler — **never uploaded, run, or rendered as HTML**. Automatically skips `.env`, `node_modules`, build output, test files, and files over 200 KB (limits: 10 MB ZIP, 25 MB unpacked, 300 files). Custom puzzles are labeled **"Not verified by tests"**.
- **Smooth, fast animations:** Drop-zone glow, brief "planting the bug" animation, wrong-guess shake, correct-guess celebration, and view transitions — automatically disabled when `prefers-reduced-motion` is enabled.

![Web Demo Screenshot](./docs/assets/web-demo.png)

---

## Advanced: Run the CLI on Your Own Repo

> **Warning:** The CLI runs your project's test suite. Use it **only on trusted code**.

The CLI (`packages/cli`) plants **one realistic bug** in a temporary copy of your JavaScript/TypeScript project using the TypeScript AST compiler API (never regex/text replacement) and times how long you take to find it.

![CLI Screenshot](./docs/assets/cli-session.png)

### Safety Guarantees

- **Original files are never modified.** All edits happen inside a fresh temporary folder under `os.tmpdir()`.
- **No symlinked `node_modules`.** `node_modules` is copied into the temp folder (and stops to ask if it exceeds `--max-node-modules-mb`, default `500`).
- **`.env` files are skipped by default.** Pass `--include-env` only if tests need them and you explicitly approve.
- **Safe automatic cleanup.** The temp folder is deleted when the game ends, on `Ctrl+C` (`SIGINT`), `SIGTERM`, or errors—only after verifying it is inside `os.tmpdir()` and carries this run's ownership token.
- **Test-run timeout.** Every test execution has a strict timeout (default `30000ms`) and kills the process tree if a planted bug causes an infinite loop.
- **Flakiness guard.** Baseline tests must **pass twice** before planting a bug, and a bug is kept only if tests **fail twice consistently**.

### Bug Types

| Bug Type | Example |
|---|---|
| `flipped-condition` | `===` ↔ `!==`, `&&` ↔ `\|\|`, `<` ↔ `>=`, `!flag` → `flag` |
| `off-by-one` | `<` ↔ `<=`, `>` ↔ `>=`, `+ 1` ↔ `- 1` |
| `removed-await` | `await fetchTaxRate(...)` → `fetchTaxRate(...)` |
| `swapped-arguments` | `applyEntry(from, to, amt)` → `applyEntry(to, from, amt)` |
| `removed-check` | Deletes a guard `if (...) return/throw ...;` |

### Local Setup (not published to npm yet)

```bash
npm --prefix packages/cli install
npm --prefix packages/cli run build

# Run against the included sample app
node packages/cli/dist/cli.js examples/sample-app
```

When published in the future, it can be run directly with `npx break-my-repo [target-dir]`.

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

### During a CLI Round

```text
guess> src/cart.mjs:29   # Submit your guess (file:line)
guess> hint              # Reveal up to 4 graduated hints (-150 pts each)
guess> give up           # End the round and inspect the unified diff
```

### Development & Tests

```bash
# CLI unit tests
npm --prefix packages/cli test

# Sample app tests
npm --prefix examples/sample-app test

# Web demo dev / production build
npm --prefix apps/web run dev
npm --prefix apps/web run build
```

---

## License

MIT © [zoro-uchiha-007](https://github.com/zoro-uchiha-007)
