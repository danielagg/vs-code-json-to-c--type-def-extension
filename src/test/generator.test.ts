import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { generate, JsonSyntaxError } from '../generator';

const fixture = (name: string) => readFileSync(join(__dirname, '..', '..', 'test', 'fixtures', name), 'utf8');

/** Returns the parameter lines of one record, trimmed, e.g. ["string Id,", "string Name);"]. */
function recordBody(code: string, name: string): string[] {
  const lines = code.split('\n');
  const start = lines.indexOf(`public record ${name}(`);
  assert.notEqual(start, -1, `record ${name} not found in:\n${code}`);
  const body: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    body.push(lines[i].trim().replace(/[,;)]+$/, ''));
    if (lines[i].endsWith(');')) break;
  }
  return body;
}

test('the shop example', () => {
  const { code, rootType } = generate(fixture('shop.json'));
  assert.equal(rootType, 'Root');
  assert.deepEqual(recordBody(code, 'Root'), [
    'IReadOnlyList<Customers> Customers',
    'IReadOnlyList<Products> Products',
    'IReadOnlyList<Orders> Orders',
  ]);
  assert.deepEqual(recordBody(code, 'Customers'), ['string Id', 'string Name']);
  assert.deepEqual(recordBody(code, 'Products'), ['string Id', 'string Name', 'double UnitPrice']);
  assert.deepEqual(recordBody(code, 'Orders'), [
    'string Id',
    'string? CustomerId',
    'DateTime? PlacedAt',
    'string Status',
    'IReadOnlyList<Items>? Items',
  ]);
  assert.deepEqual(recordBody(code, 'Items'), ['string ProductId', 'int Quantity']);
});

test('numbers and numeric strings merge the way JsonSerializerOptions.Web reads them', () => {
  const body = (values: string) => recordBody(generate(`{"x":[${values}]}`).code, 'Root')[0];
  assert.equal(body('1, 2'), 'IReadOnlyList<int> X');
  assert.equal(body('1, "1"'), 'IReadOnlyList<int> X');
  assert.equal(body('1, "1", "One"'), 'IReadOnlyList<XValue> X');
  assert.equal(body('"1", "2"'), 'IReadOnlyList<string> X'); // only strings in the file: it is a string
  assert.equal(body('8.0'), 'IReadOnlyList<double> X'); // raw text matters: 8.0 is not an int to STJ
  assert.equal(body('1, 2.5'), 'IReadOnlyList<double> X');
  assert.equal(body('3000000000'), 'IReadOnlyList<long> X');
  assert.equal(body('true, "true"'), 'IReadOnlyList<XValue> X'); // Web does not read bools from strings
  assert.equal(body('1, null'), 'IReadOnlyList<int?> X');
  assert.equal(body(''), 'IReadOnlyList<JsonElement> X');
});

test('numeric strings keep a single numeric type even alongside other union cases', () => {
  const { code } = generate('{"x":[1,"2",true,null]}');
  assert.deepEqual(recordBody(code, 'Root'), ['IReadOnlyList<XValue?> X']);
  assert.match(code, /public union XValue\(bool, int\);/);
  assert.doesNotMatch(code, /Classifier|JsonElement|Strict/);
  assert.deepEqual(recordBody(generate('{"x":[1,"2",null]}').code, 'Root'), ['IReadOnlyList<int?> X']);
});

test('number/text unions probe with the Web serializer and include numeric strings when widening', () => {
  const { code } = generate('{"x":[1,"3000000000","One"]}');
  assert.match(code, /public union XValue\(long, string\);/);
  assert.match(code, /\[JsonUnion\(TypeClassifier = typeof\(XValueClassifier\)\)\]/);
  assert.match(code, /JsonSerializer\.Deserialize<long>\(ref probe, options\)/);
  assert.match(code, /JsonTokenType\.String => typeof\(string\)/);
  assert.doesNotMatch(code, /JsonNumberHandling\.Strict|JsonElement/);
});

test('the legacy export keeps records through mixed orders and mixed item shapes', () => {
  const { code } = generate(fixture('legacy-orders.json'));
  assert.deepEqual(recordBody(code, 'Root'), ['Export Export', 'IReadOnlyList<OrdersValue?> Orders']);
  assert.match(code, /public union OrdersValue\(string, Orders\);/);
  assert.match(code, /public union ItemsValue\(Items, IReadOnlyList<OrdersItems>\);/);
  assert.match(code, /public union CreatedAtValue\(long, string\);/);
  assert.match(code, /public union UnitPriceValue\(double, string\);/);
  assert.match(code, /public union TotalValue\(double, string\);/);
  assert.ok(recordBody(code, 'Orders').includes('Customer? Customer'));
  assert.ok(recordBody(code, 'Orders').includes('ItemsValue? Items'));
  assert.ok(recordBody(code, 'OrdersItems').includes('double Quantity'));
  assert.deepEqual(recordBody(code, 'Customer'), ['string Name', 'string Email', 'string Country']);
  assert.doesNotMatch(code, /JsonElement/);
});

test('root and nested arrays can contain unions, and unions reuse identical shapes', () => {
  const { code, rootType } = generate('[{"x":[1,"text"]},"id",null]');
  assert.equal(rootType, 'IReadOnlyList<RootValue?>');
  assert.match(code, /public union RootValue\(string, Root\);/);
  assert.deepEqual(recordBody(code, 'Root'), ['IReadOnlyList<XValue> X']);
  const shared = generate('{"a":{"x":[1,"a"]},"b":{"x":[2,"b"]}}').code;
  assert.equal(shared.match(/public union XValue\(/g)?.length, 1);
});

test('records, unions, classifiers, and framework types share safe type names', () => {
  const { code } = generate(fixture('unions.json'));
  assert.match(code, /public union XValue\(int, string\);/);
  assert.match(code, /public record RootXValue\(/);
  assert.match(code, /public record RootXValueClassifier\(/);
  const names = [...code.matchAll(/(?:public record|public union|internal sealed class) (\w+)/g)].map((m) => m[1]);
  assert.equal(new Set(names).size, names.length);
});

test('union cases honor collection, number, date, and GUID options', () => {
  const input = '{"x":[1.5,"text"],"y":[1,"2026-12-01T06:00:00Z"],"z":[[],{}]}';
  const { code } = generate(input, { collectionType: 'List', fractionalNumberType: 'decimal', dateType: 'DateTimeOffset' });
  assert.match(code, /public union XValue\(decimal, string\);/);
  assert.match(code, /public union YValue\(int, DateTimeOffset\);/);
  assert.match(code, /public union ZValue\(Z, List<JsonElement>\);/);
  const noDates = generate(input, { detectDates: false }).code;
  assert.match(noDates, /public union YValue\(int, string\);/);
});

test('JsonElement stays at positions with no known type, including unrepresentable numbers', () => {
  const { code } = generate('{"x":[{"unknown":null},"id"],"empty":[],"big":[1e1000,true]}');
  assert.deepEqual(recordBody(code, 'X'), ['JsonElement? Unknown']);
  assert.match(code, /IReadOnlyList<JsonElement> Empty/);
  assert.match(code, /public union BigValue\(bool, JsonElement\);/);
  assert.match(code, /JsonTokenType.Number => typeof\(JsonElement\)/);
  const knownNumbers = generate('{"x":[1,"1e1000","text"]}').code;
  assert.match(knownNumbers, /public union XValue\(int, string\);/);
  assert.doesNotMatch(knownNumbers, /JsonElement/);
});

test('nullability comes from nulls and from missing properties', () => {
  const { code } = generate('{"a":[{"x":1,"y":"s"},{"x":null}]}');
  assert.deepEqual(recordBody(code, 'A'), ['int? X', 'string? Y']);
});

test('names stay as in the JSON, with attributes only where Web naming would not match', () => {
  const { code } = generate('{"customerId":1,"first_name":"a","user-id":2,"2fa":true,"toString":"x"}');
  assert.deepEqual(recordBody(code, 'Root'), [
    'int CustomerId',
    '[property: JsonPropertyName("first_name")] string FirstName',
    '[property: JsonPropertyName("user-id")] int UserId',
    '[property: JsonPropertyName("2fa")] bool _2fa',
    '[property: JsonPropertyName("toString")] string ToStringValue',
  ]);
});

test('same JSON name: same shape shares a record, a different shape gets the parent as prefix', () => {
  const { code } = generate(fixture('messy.json'));
  assert.deepEqual(recordBody(code, 'Carts'), ['IReadOnlyList<Items> Items']);
  assert.deepEqual(recordBody(code, 'Orders'), ['IReadOnlyList<Items> Items']);
  assert.deepEqual(recordBody(code, 'Wishlists'), ['IReadOnlyList<WishlistsItems> Items']);
});

test('a root array deserializes as a list', () => {
  assert.equal(generate(fixture('root-array.json')).rootType, 'IReadOnlyList<Root>');
});

test('trailing commas in the users example preserve escaped quotes and optional properties', () => {
  const { code, rootType } = generate(fixture('trailing-commas.json'));
  assert.equal(rootType, 'Root');
  assert.deepEqual(recordBody(code, 'Root'), ['IReadOnlyList<Users> Users']);
  assert.deepEqual(recordBody(code, 'Users'), ['int Id', 'string Name', 'string? Notes']);
  assert.equal(code, generate(JSON.stringify({ users: [
    { id: 1, name: 'John Doe', notes: 'Hello ", there!' },
    { id: 2, name: 'Jane Doe' },
  ] })).code);
});

test('trailing commas work in objects, root arrays and nested collections', () => {
  for (const [input, strict] of [
    ['{"a": 1, \r\n\t}', '{"a": 1}'],
    ['[{"id": 1,}, {"id": 2,},]', '[{"id": 1}, {"id": 2}]'],
    ['{"groups": [{"values": [8.0,],},],}', '{"groups": [{"values": [8.0]}]}'],
    [String.raw`{"quote\",]}": "Hello \",]}",}`, String.raw`{"quote\",]}": "Hello \",]}"}`],
  ]) {
    assert.deepEqual(generate(input), generate(strict), input);
  }
});

test('invalid JSON still reports syntax issues', () => {
  for (const input of ['{"a": 1,,}', '[1,,]', '[,]', '{,}', '{"a":}', '{"a":1', '{} {}', '// comment\n{}', '{/* comment */"a":1}']) {
    assert.throws(() => generate(input), (error: unknown) => {
      assert.ok(error instanceof JsonSyntaxError);
      assert.ok(error.issues.length > 0);
      assert.equal(typeof error.issues[0].offset, 'number');
      return true;
    }, input);
  }
});

test('keys that differ only in case become one property, as Web matching does at runtime', () => {
  const { code } = generate('{"a":[{"id":1},{"Id":2},{"ID":null}],"b":{"x":1,"X":"2"}}');
  assert.deepEqual(recordBody(code, 'A'), ['int? Id']);
  assert.deepEqual(recordBody(code, 'B'), ['int X']);
  assert.doesNotMatch(code, /Id2|X2/);
});

test('property names are escaped as C# string literals', () => {
  // String.raw: the backslashes below are exactly what is in the JSON and in the C# source.
  const { code } = generate(String.raw`{"a\u2028b":1,"c\u0085d":2,"q\"\\":3,"n\nl":4}`);
  assert.deepEqual(recordBody(code, 'Root'), [
    String.raw`[property: JsonPropertyName("a\u2028b")] int AB`,
    String.raw`[property: JsonPropertyName("c\u0085d")] int CD`,
    String.raw`[property: JsonPropertyName("q\"\\")] int Q`,
    String.raw`[property: JsonPropertyName("n\u000Al")] int NL`,
  ]);
});
