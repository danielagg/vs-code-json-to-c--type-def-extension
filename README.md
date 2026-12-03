# JSON to C# Records

A VS Code extension that turns a JSON file into `Types.cs`: C# positional records meant to be read with
`JsonSerializer.Deserialize<Root>(json, JsonSerializerOptions.Web)`.

The JSON file is the complete truth. Types and nullability come only from the values in the file.

## Use

Right-click a `.json` file in the Explorer or in the editor and choose **Generate C# Records (Types.cs)**.
You can also run it from the Command Palette. `Types.cs` is written next to the JSON file, and you are
asked before an existing one is overwritten.

## Rules

| In the file | C# |
|---|---|
| `1`, `2` | `int` (`long` past `int`'s range) |
| `1`, `"1"` | `int`, since Web options read numbers from strings |
| `1`, `"1"`, `"One"` | `JsonElement` |
| `8.0`, `12.5` | `double` (or `decimal`, see settings) |
| only strings, even `"1"` | `string` |
| only ISO 8601 dates / only GUIDs | `DateTime` / `Guid` |
| `true`, `"true"` | `JsonElement`, since Web options do not read bools from strings |
| any value plus `null`, or a property missing from some objects | the type with `?` |
| `[]` only, `null` only, or mixed objects/arrays/primitives | `JsonElement` |

- Records are named after their JSON key in PascalCase (`customers` → `Customers`). The root is `Root`.
- Objects under the same key with the same shape share one record. A different shape under the same
  key gets the parent's name as a prefix (`WishlistsItems`).
- `[property: JsonPropertyName("...")]` is added only when the Web naming policy (camelCase,
  case-insensitive) would not match the key, as with `first_name`, `user-id` or `2fa`.
- The JSON must be strict: no comments and no trailing commas, the same as `JsonSerializerOptions.Web`.

## Settings

`jsonToCSharp.outputFileName`, `rootTypeName`, `namespace`, `collectionType` (`IReadOnlyList`/`List`),
`fractionalNumberType` (`double`/`decimal`), `dateType` (`DateTime`/`DateTimeOffset`), `detectDates`, `detectGuids`.

## Develop

```sh
npm install
npm test               # unit tests for the generator
npm run verify:dotnet  # compiles generated C# for every test/fixtures/*.json and deserializes it (needs the .NET 10 SDK)
npm run package        # builds a .vsix
```

Press F5 in VS Code to start an Extension Development Host with `test/fixtures` open.
