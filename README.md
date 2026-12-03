# JSON to C# Records

Turn a JSON file into C# records in one click. Types and nullability are worked out from the data
itself, and the result is ready for `System.Text.Json` with `JsonSerializerOptions.Web`.

## Usage

Right-click a `.json` file in the Explorer or in the editor and choose **Generate C# Records (Types.cs)**.
It is also in the Command Palette as **JSON to C#: Generate C# Records (Types.cs)**.

`Types.cs` is written next to the JSON file. If it already exists, you are asked before it is overwritten.

Then read the file with:

```csharp
var root = JsonSerializer.Deserialize<Root>(json, JsonSerializerOptions.Web);
```

Trailing commas in objects and arrays are supported. To deserialize a file containing them, enable
`AllowTrailingCommas`:

```csharp
var options = new JsonSerializerOptions(JsonSerializerOptions.Web) { AllowTrailingCommas = true };
var root = JsonSerializer.Deserialize<Root>(json, options);
```

## Example

This JSON:

```json
{
  "customers": [
    { "id": "C001", "name": "Ada" }
  ],
  "orders": [
    {
      "id": "O1001",
      "customerId": "C001",
      "placedAt": "2026-01-02T10:00:00Z",
      "items": [{ "productId": "P100", "quantity": 2 }]
    },
    { "id": "O1002", "customerId": null, "placedAt": null, "items": null }
  ]
}
```

becomes:

```csharp
using System;
using System.Collections.Generic;

public record Root(
    IReadOnlyList<Customers> Customers,
    IReadOnlyList<Orders> Orders);

public record Customers(
    string Id,
    string Name);

public record Orders(
    string Id,
    string? CustomerId,
    DateTime? PlacedAt,
    IReadOnlyList<Items>? Items);

public record Items(
    string ProductId,
    int Quantity);
```

## How types are chosen

The JSON file is treated as the complete truth: types come only from the values in it.

| In the file | C# |
|---|---|
| `1`, `2` | `int` (`long` if too large for `int`) |
| `8.0`, `12.5` | `double` (or `decimal`, see settings) |
| `1` and `"1"` | `int`, since `JsonSerializerOptions.Web` reads numbers from strings |
| `1`, `"1"` and `"One"` | `JsonElement` |
| only strings, even `"1"` | `string` |
| only ISO 8601 dates | `DateTime` |
| only GUIDs | `Guid` |
| `true` and `"true"` | `JsonElement`, since numbers can be read from strings but booleans cannot |
| any value plus `null`, or a property missing from some objects | the same type with `?` |
| `[]` only, `null` only, or a mix of objects, arrays and plain values | `JsonElement` |

### Naming

- Records are named after their JSON key in PascalCase (`customers` → `Customers`). The top-level record is `Root`.
- Objects under the same key with the same shape share one record. A different shape under the same key
  gets the parent's name as a prefix, e.g. `WishlistsItems`.
- `[property: JsonPropertyName("...")]` is added only when the default naming would not match the key,
  as with `first_name`, `user-id` or `2fa`.
- Keys that differ only in case (`id`, `Id`) become one property, because `JsonSerializerOptions.Web`
  matches names case-insensitively.

## Requirements

- The generated code uses nullable annotations (`string?`), so enable them in your project:
  `<Nullable>enable</Nullable>`.
- `JsonSerializerOptions.Web` needs .NET 9 or later.
- JSON comments are not supported.

## Settings

| Setting | Default | |
|---|---|---|
| `jsonToCSharp.outputFileName` | `Types.cs` | File written next to the JSON file |
| `jsonToCSharp.rootTypeName` | `Root` | Name of the top-level record |
| `jsonToCSharp.namespace` | *(none)* | File-scoped namespace |
| `jsonToCSharp.collectionType` | `IReadOnlyList` | `IReadOnlyList` or `List` |
| `jsonToCSharp.fractionalNumberType` | `double` | `double` or `decimal` |
| `jsonToCSharp.dateType` | `DateTime` | `DateTime` or `DateTimeOffset` |
| `jsonToCSharp.detectDates` | `true` | Map ISO 8601 date strings to the date type |
| `jsonToCSharp.detectGuids` | `true` | Map GUID strings to `Guid` |

## License

[MIT](LICENSE)
