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
  assert.equal(body('1, "1", "One"'), 'IReadOnlyList<JsonElement> X');
  assert.equal(body('"1", "2"'), 'IReadOnlyList<string> X'); // only strings in the file: it is a string
  assert.equal(body('8.0'), 'IReadOnlyList<double> X'); // raw text matters: 8.0 is not an int to STJ
  assert.equal(body('1, 2.5'), 'IReadOnlyList<double> X');
  assert.equal(body('3000000000'), 'IReadOnlyList<long> X');
  assert.equal(body('true, "true"'), 'IReadOnlyList<JsonElement> X'); // Web does not read bools from strings
  assert.equal(body('1, null'), 'IReadOnlyList<int?> X');
  assert.equal(body(''), 'IReadOnlyList<JsonElement> X');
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
