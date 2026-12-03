# Contributing

```sh
npm install
npm test               # unit tests for the generator
npm run verify:dotnet  # compiles the generated C# for every test/fixtures/*.json and deserializes
                       # each file with it (needs the .NET 10 SDK)
npm run package        # builds a .vsix
```

Press F5 in VS Code to start an Extension Development Host with `test/fixtures` open.

- `src/generator.ts`: type inference and C# output, with no VS Code dependency
- `src/extension.ts`: the VS Code command
- `test/fixtures/`: sample JSON files, used by both test suites

## Releasing

```sh
npx vsce publish patch   # or minor / major: bumps the version, commits, tags and publishes
git push --follow-tags
```
