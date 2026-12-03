using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using Legacy = Fixture_legacy_orders;

internal static class Assertions
{
    public static void Run(string fixtures, JsonSerializerOptions options)
    {
        CheckLegacy(fixtures, options);
        CheckUnions(fixtures, options);
        CheckNumericStrings(options);
        var rootUnion = JsonSerializer.Deserialize<IReadOnlyList<Fixture_mixed_root.RootValue?>>(
            File.ReadAllText(Path.Combine(fixtures, "mixed-root.json")), options)!;
        Assert(rootUnion.Count == 6 && rootUnion[0] is Fixture_mixed_root.Root, "Root arrays keep typed object cases");
        Assert(rootUnion[2] is null && rootUnion[3] is IReadOnlyList<int> numbers && numbers[1] == 2, "Root unions preserve null and Web numeric-string arrays");
        Console.WriteLine($"OK    typed union assertions [RespectNullableAnnotations={options.RespectNullableAnnotations}]");
    }

    private static void CheckLegacy(string fixtures, JsonSerializerOptions options)
    {
        var root = JsonSerializer.Deserialize<Legacy.Root>(File.ReadAllText(Path.Combine(fixtures, "legacy-orders.json")), options)!;
        Assert(root.Orders.Count == 11, "All order entries must survive");
        var first = OrderAt(root, 0);
        Assert(first.Customer?.Name == "José Álvarez", "Customer stays typed");
        Assert(first.CreatedAt is string date && date == "2026-09-15T15:30:14Z", "Date strings survive mixed timestamps");
        Assert(first.Items is IReadOnlyList<Legacy.OrdersItems> items && items[0].Quantity == 3, "Array items stay typed");
        Assert(OrderAt(root, 1).CreatedAt is long seconds && seconds == 1792407600, "Unix seconds stay numeric");
        Assert(ArrayItemsAt(root, 1)[0].UnitPrice is string price && price == "€ 24,95", "Currency text is preserved");
        Assert(OrderAt(root, 2).Items is Legacy.Items item && item.Quantity == 1, "A singleton item stays typed");
        Assert(ArrayItemsAt(root, 3)[0].Quantity == 2, "Web reads numeric-string quantities without a union");
        Assert(ArrayItemsAt(root, 3)[0].UnitPrice is double numericPrice && numericPrice == 14.5, "Web reads numeric strings in number/text unions");
        Assert(OrderAt(root, 3).Total is double total && total == 29, "Numeric-string totals select the numeric case");
        Assert(OrderAt(root, 4).CreatedAt is null && OrderAt(root, 4).Total is null, "Null and missing union properties stay null");
        Assert(ArrayItemsAt(root, 4)[0].Quantity == 1.5 && ArrayItemsAt(root, 4)[0].UnitPrice is null, "Fractional quantity and null price survive");
        Assert(ArrayItemsAt(root, 5).Count == 0, "Empty items inherit the observed item type");
        Assert(OrderAt(root, 6).Total is string localized && localized == "79,00", "Localized numeric text stays text");
        Assert(OrderAt(root, 7).CreatedAt is long milliseconds && milliseconds == 1793875500000, "Unix milliseconds widen the timestamp type");
        Assert(OrderAt(root, 8).Items is null, "Missing items stay null");
        Assert(root.Orders[9] is null, "Null orders survive");
        Assert(root.Orders[10] is string id && id == "ORD-1099", "The standalone order ID stays a string");

        var copy = JsonSerializer.Deserialize<Legacy.Root>(JsonSerializer.Serialize(root, options), options)!;
        Assert(copy.Orders[10] is string && OrderAt(copy, 2).Items is Legacy.Items, "Union cases survive a round trip");
        Assert(OrderAt(copy, 6).Total is string && ArrayItemsAt(copy, 3)[0].UnitPrice is double, "Text and converted numbers survive a round trip");
    }

    private static void CheckUnions(string fixtures, JsonSerializerOptions options)
    {
        var json = File.ReadAllText(Path.Combine(fixtures, "unions.json"));
        var root = JsonSerializer.Deserialize<Fixture_unions.Root>(json, options)!;
        Assert(root.NumericStrings[1] == 2, "Numeric strings do not require a union");
        Assert(root.NumericWithBoolean[1] is int number && number == 2, "Numeric strings also work beside boolean cases");
        Assert(root.NumericWithBoolean[2] is bool flag && flag, "Boolean cases survive");
        Assert(root.NumericWithText[1] is long wide && wide == 3000000000, "Numeric strings widen number/text unions");
        Assert(root.NumericWithText[2] is string text && text == "One", "Nonnumeric strings select the text case");
        Assert(root.AllKinds[2] is int converted && converted == 3, "Numeric probing works in a union with all token kinds");
        Assert(root.DatesWithNumbers[1] is DateTime, "Dates stay typed beside numeric cases");
        Assert(root.GuidsWithNumbers[1] is Guid, "GUIDs stay typed beside numeric cases");
        Assert(root.UnknownNumbers[0] is JsonElement raw && raw.GetRawText() == "1e1000", "Unrepresentable numbers remain raw at their position");
        Assert(root.UnknownNumericStrings[1] is string rawString && rawString == "2", "Known strings remain typed beside unrepresentable numbers");
        Assert(root.UnreadableNumericStrings[0] is int, "Unreadable numeric strings do not erase a known number's type");
        Assert(root.UnreadableNumericStrings[1] is string unreadable && unreadable == "1e1000", "Unreadable numeric text stays text");

        var configured = JsonSerializer.Deserialize<Fixture_unions_Configured.Root>(json, options)!;
        Assert(configured.DecimalWithText[1] is decimal amount && amount == 2.5m, "Decimal number/text unions use Web conversion");
        Assert(configured.DatesWithNumbers[1] is DateTimeOffset, "DateTimeOffset works inside unions");
    }

    private static void CheckNumericStrings(JsonSerializerOptions options)
    {
        var values = JsonSerializer.Deserialize<IReadOnlyList<Fixture_unions.NumericWithTextValue>>(
            """["2", "2.5", "not numeric", "9223372036854775808"]""", options)!;
        Assert(values[0] is long value && value == 2, "The classifier uses the built-in numeric-string reader");
        Assert(values[1] is string fraction && fraction == "2.5", "Strings rejected by the numeric case stay text");
        Assert(values[2] is string, "Nonnumeric text survives");
        Assert(values[3] is string overflow && overflow == "9223372036854775808", "Strings outside the inferred number range stay text");
        try
        {
            JsonSerializer.Deserialize<Fixture_unions.NumericWithTextValue>("{}", options);
            throw new Exception("Unexpected tokens must be rejected");
        }
        catch (JsonException) { }
    }

    private static Legacy.Orders OrderAt(Legacy.Root root, int index) => root.Orders[index] switch
    {
        Legacy.Orders order => order,
        _ => throw new Exception($"Expected typed order at index {index}"),
    };

    private static IReadOnlyList<Legacy.OrdersItems> ArrayItemsAt(Legacy.Root root, int index) => OrderAt(root, index).Items switch
    {
        IReadOnlyList<Legacy.OrdersItems> items => items,
        _ => throw new Exception($"Expected typed item array at index {index}"),
    };

    private static void Assert(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }
}
