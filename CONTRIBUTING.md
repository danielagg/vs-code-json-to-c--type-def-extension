# Contributing

```sh
npm install
npm test               # unit tests for the generator
npm run verify:dotnet  # compiles the generated C# for every test/fixtures/*.json and deserializes
                       # each file with AllowTrailingCommas enabled (needs the .NET 10 SDK)
npm run package        # builds a .vsix
```

Press F5 in VS Code to start an Extension Development Host with `test/fixtures` open.

- `src/generator.ts`: type inference and C# output, with no VS Code dependency
- `src/extension.ts`: the VS Code command
- `test/fixtures/`: sample JSON files, used by both test suites

## Releasing

Releases are published by GitHub Actions (`.github/workflows/release.yml`) using Marketplace trusted
publishing, so no token is needed:

```sh
npm version patch        # or minor / major: bumps package.json, commits and tags vX.Y.Z
git push --follow-tags   # the tag starts the Release workflow
```

The workflow runs the tests, publishes to the Marketplace and attaches the `.vsix` to a GitHub Release.
