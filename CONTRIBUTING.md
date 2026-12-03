# Contributing

```sh
npm install
npm test               # unit tests for the generator
npm run verify:dotnet  # compiles generated C# and checks deserialization, union values, and round trips
                       # with Web defaults and AllowTrailingCommas enabled (needs the .NET 11 SDK)
npm run package        # builds a .vsix
```

Press F5 in VS Code to start an Extension Development Host with `test/fixtures` open.

- `src/generator.ts`: type inference and C# output, with no VS Code dependency
- `src/extension.ts`: the VS Code command
- `test/fixtures/`: sample JSON files, used by both test suites
- `test/dotnet/Assertions.cs`: checks typed union cases and Web's numeric-string conversions

The .NET checks cover default settings, `List`/`decimal`/`DateTimeOffset`, and disabled date/GUID
detection. Each profile runs with and without `RespectNullableAnnotations`.

## Releasing

Releases are published by GitHub Actions (`.github/workflows/release.yml`) using Marketplace trusted
publishing, so no token is needed:

```sh
npm version patch        # or minor / major: bumps package.json, commits and tags vX.Y.Z
git push --follow-tags   # the tag starts the Release workflow
```

The workflow runs the tests, publishes to the Marketplace and attaches the `.vsix` to a GitHub Release.
