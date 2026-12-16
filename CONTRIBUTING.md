# Contributing

Filament is open source so anyone can read it, check what it does and build on it. Here is how you can help.

## Report a bug or ask for something

Open an issue: [Bug report](https://github.com/invertibleMatrix/filament/issues/new?template=bug_report.yml) or
[Idea](https://github.com/invertibleMatrix/filament/issues/new?template=feature_request.yml). For a security problem,
please follow [SECURITY.md](SECURITY.md) instead.

## Code changes

A small fix can go straight to a pull request. For anything larger, open an issue first, so we agree on the approach
before you spend time on it. A pull request should pass `npm test` and `npm run typecheck`, and say what it changes
and why.

Filament is under the [Apache License 2.0](LICENSE): a contribution you send is under the same licence (its section 5).

## Build it yourself

Requires Node.js 22.13 or newer.

```bash
git clone https://github.com/invertibleMatrix/filament.git && cd filament
npm install
node bin/filament.js --open        # the console and the harness, in your browser
npm run desktop                    # the desktop app over the checkout
```

A Filament run from a checkout keeps its own data folder (`Filament-dev`, port 20301), apart from an installed one.
Builds you make yourself send no usage counts unless you turn them on.

To check the code: `npm test` runs the suite and `npm run typecheck` checks the types. The code is plain ES modules
with JSDoc types and no build step; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) maps every folder and file.
`npm test -- test/a.test.js test/b.test.js` runs those files alone. A test file whose process still runs a minute
after its tests ended is held by something it left open (a server with a request on it, a socket, a timer, a child
process): it fails, naming what holds it, so close that in the test's own teardown. A test or hook that runs past five
minutes fails too ([scripts/test.mjs](scripts/test.mjs)). A run keeps what its tests write in one temp folder of its
own, removed as it ends (one a killed run left goes with the next run), in the system's temp folder, or in
`FILAMENT_TEST_TMP` where you set it: another drive's folder when the system drive is short of room.

`npm run test:covering` lists the test files that cover what you changed (the working tree, files git does not know
yet among them; `--since <ref>`, `--commit <ref>` or the files named), and `npm run test:covering -- --run` runs the
typecheck and then those files alone ([scripts/covering-tests.mjs](scripts/covering-tests.mjs)). A test covers what it
or its helpers import, name, read or walk, and code whose words a capture it reads holds: test/golden.test.js covers
the agent's prompt and tools, which its captures hold as the app composes them.

## Be decent

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).
