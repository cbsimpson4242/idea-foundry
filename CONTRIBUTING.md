# Contributing to Idea Foundry

Thanks for your interest in improving Idea Foundry. Bug reports, fixes and focused improvements are welcome.

## Setup

1. Install Node.js 22.13 or newer. Python 3 is needed for the project-store tests, and a Chromium or Chrome
   executable for the browser tests.
2. Install the pinned dependencies and start the dev server:

   ```bash
   npm ci
   npm run dev
   ```

3. Open the URL Vite prints (normally `http://127.0.0.1:5173`).

## Before opening a pull request

Run at least:

```bash
npm run lint
npm test
```

`npm run lint` must report no errors and must not raise the warning count above the `--max-warnings` value in
`package.json` (lower that value if your change removes warnings).

If your change touches the UI or an interactive command, also run the browser runner for that area, for example
`npm run test:browser:sketch` or `npm run test:browser:pattern` (see the `test:browser:*` scripts in
`package.json`). Set `CHROMIUM_PATH` if Chromium is not at `/usr/bin/chromium`. Runners test development and
production by default, and production needs `dist/`: run `npm run build` before a runner, or set
`BROWSER_MODES=development` for a quick check. `npm run test:browser:all` runs every suite in sequence; it takes a
long time, and you do not need to run it yourself: GitHub Actions runs the full gate, in parallel shards, on every
push and pull request (`.github/workflows/browser.yml`). Locally, run only the runners relevant to your change.

New behaviour should come with tests: a `tests/*.test.js` test for logic and kernel results, and a browser runner
check for interaction. New browser runners must be registered in `tests/browser-all.js` (or in its exclusion
list), or `tests/browser-gate.test.js` fails.

## Pull requests

- Keep pull requests small and focused on one change. Separate refactors from behaviour changes.
- Describe what changed, why, and how you tested it.
- Follow the existing code style. The ESLint configuration (`eslint.config.js`) enforces correctness rules only;
  match the formatting of the file you are editing rather than reformatting it.
- Do not add dependencies without discussing it first, and keep versions pinned in `package.json` and
  `package-lock.json`.

## Keep personal data and secrets out

Commits, pull request text, test fixtures and screenshots are public. Do not include personal names or email
addresses (use your Git hosting provider's no-reply address if you prefer), home directory paths, hostnames, IP
addresses, private URLs, credentials, tokens or keys. Use generic placeholders such as `/path/to/checkout` or
`localhost` instead.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
