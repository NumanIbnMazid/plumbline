# Vendored view layer

`preact.js` is the prebuilt `htm/preact/standalone` bundle: Preact, its hooks,
and `htm` in one ES module.

| | |
|---|---|
| Package | `htm@3.1.1` (`preact/standalone.module.js`) |
| Source | https://unpkg.com/htm@3.1.1/preact/standalone.module.js |
| SHA-256 | `72284e8e9079c87817145df1110f74e8a2aa040b2fc384922e18dfcb46fc1fd7` |

It is committed rather than declared as a dependency for one reason: Plumbline
installs by cloning, and the promise is that clone plus `npm install` gives you
a working tool. A dashboard that needed a package download and a build step to
render would break that for exactly the people most likely to be offline or
behind a proxy — and a governance tool that cannot start is worse than a plain
one that can.

`htm` uses tagged template literals rather than JSX compilation, so there is no
build step and no `eval`. That is what lets the page serve
`script-src 'self'` without `unsafe-eval`; the test suite asserts the bundle
stays free of runtime code generation.

To update it: fetch the new file, record the version and checksum above, note
the change in `CHANGELOG.md`, and run the suite.
