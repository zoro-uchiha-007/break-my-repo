# break-my-repo (CLI)

Plant one realistic AST-based bug in a temporary copy of your JavaScript/TypeScript repository and time how long you take to find it.

> **Warning:** This CLI runs your project's test suite. Use it **only on trusted code**. Original files are never modified.

> **Not published to npm yet.** Run it locally from the repository root:

```bash
npm --prefix packages/cli install
npm --prefix packages/cli run build
node packages/cli/dist/cli.js [target-dir] [options]
```

## Options

- `--test <cmd>` — Custom test command (default: `npm test`)
- `--timeout <ms>` — Per-test-run timeout in ms (default: `30000`)
- `--bug-type <type>` — Limit to one bug type (`flipped-condition`, `off-by-one`, `removed-await`, `swapped-arguments`, `removed-check`)
- `--seed <n>` — Deterministic seed for bug selection
- `--include-env` — Copy `.env` files into the temp copy (skipped by default)
- `--max-node-modules-mb <n>` — Max `node_modules` size to copy (default: `500`)
- `--non-interactive` — Plant and verify one bug, print JSON summary, then clean up

## License

MIT — see `LICENSE`.
