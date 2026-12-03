import { Node, ParseError, parseTree, printParseErrorCode } from 'jsonc-parser';

/**
 * Turns a JSON document into C# positional records and unions.
 *
 * The JSON file is treated as the complete truth: every type and every `?` is derived
 * only from the values present in the file, and the rules mirror what
 * `System.Text.Json` accepts with `JsonSerializerOptions.Web`
 * (camelCase, case-insensitive names, numbers readable from strings).
 */

export interface GeneratorOptions {
  rootTypeName: string;
  namespace: string;
  collectionType: 'IReadOnlyList' | 'List';
  fractionalNumberType: 'double' | 'decimal';
  dateType: 'DateTime' | 'DateTimeOffset';
  detectDates: boolean;
  detectGuids: boolean;
}

export const defaultOptions: GeneratorOptions = {
  rootTypeName: 'Root',
  namespace: '',
  collectionType: 'IReadOnlyList',
  fractionalNumberType: 'double',
  dateType: 'DateTime',
  detectDates: true,
  detectGuids: true,
};

export interface GenerateResult {
  /** The generated C# source. */
  code: string;
  /** The C# type to deserialize the whole document into, e.g. `Root` or `IReadOnlyList<Root>`. */
  rootType: string;
}

export interface JsonSyntaxIssue {
  message: string;
  offset: number;
  length: number;
}

export class JsonSyntaxError extends Error {
  constructor(public readonly issues: JsonSyntaxIssue[]) {
    super(`The file is not valid JSON: ${issues[0]?.message ?? 'empty document'}`);
  }
}

// ---------------------------------------------------------------------------
// 1. Observation: walk the JSON and record everything seen at each position.
// ---------------------------------------------------------------------------

/** Facts about a set of numbers (from JSON numbers or numeric strings), based on their raw text. */
interface NumberFacts {
  anyFraction: boolean; // contains '.' or an exponent: STJ refuses these for int/long
  allInt32: boolean;
  allInt64: boolean;
  allDecimal: boolean;
  allDouble: boolean; // finite as double
}

interface StringFacts {
  allNumeric: boolean;
  numeric: NumberFacts;
  allDate: boolean;
  allGuid: boolean;
}

interface PropertySlot {
  jsonName: string;
  present: number;
  values: Observed;
}

interface ObjectFacts {
  count: number;
  props: Map<string, PropertySlot>; // insertion order = first appearance
}

interface ArrayFacts {
  count: number;
  items: Observed;
}

/** Everything observed at one structural position (a property path or array element). */
class Observed {
  nulls = 0;
  bools = 0;
  numbers: NumberFacts | null = null;
  strings: StringFacts | null = null;
  object: ObjectFacts | null = null;
  array: ArrayFacts | null = null;

  add(node: Node, text: string): void {
    switch (node.type) {
      case 'null':
        this.nulls++;
        break;
      case 'boolean':
        this.bools++;
        break;
      case 'number':
        this.numbers = mergeNumberFacts(this.numbers, numberFacts(text.substr(node.offset, node.length)));
        break;
      case 'string':
        this.strings = mergeStringFacts(this.strings, stringFacts(node.value as string));
        break;
      case 'object': {
        const obj = (this.object ??= { count: 0, props: new Map() });
        obj.count++;
        const seenHere = new Set<string>();
        for (const prop of node.children ?? []) {
          const [keyNode, valueNode] = prop.children ?? [];
          if (!keyNode || !valueNode) continue;
          // JsonSerializerOptions.Web matches names case-insensitively, so "id" and "Id"
          // fill the same property at runtime: observe them as one.
          const key = foldCase(keyNode.value as string);
          let slot = obj.props.get(key);
          if (!slot) {
            slot = { jsonName: keyNode.value as string, present: 0, values: new Observed() };
            obj.props.set(key, slot);
          }
          if (!seenHere.has(key)) {
            slot.present++;
            seenHere.add(key);
          }
          slot.values.add(valueNode, text);
        }
        break;
      }
      case 'array': {
        const arr = (this.array ??= { count: 0, items: new Observed() });
        arr.count++;
        for (const item of node.children ?? []) arr.items.add(item, text);
        break;
      }
    }
  }
}

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const INTEGER = /^-?\d+$/;
const INT32_MIN = -(2n ** 31n);
const INT32_MAX = 2n ** 31n - 1n;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const DECIMAL_MAX = 79228162514264337593543950335;

function numberFacts(raw: string): NumberFacts {
  const value = Number(raw);
  const allDouble = Number.isFinite(value);
  const allDecimal = allDouble && Math.abs(value) <= DECIMAL_MAX;
  if (INTEGER.test(raw)) {
    const big = BigInt(raw);
    return {
      anyFraction: false,
      allInt32: big >= INT32_MIN && big <= INT32_MAX,
      allInt64: big >= INT64_MIN && big <= INT64_MAX,
      allDecimal,
      allDouble,
    };
  }
  return { anyFraction: true, allInt32: false, allInt64: false, allDecimal, allDouble };
}

function mergeNumberFacts(a: NumberFacts | null, b: NumberFacts): NumberFacts {
  if (!a) return b;
  return {
    anyFraction: a.anyFraction || b.anyFraction,
    allInt32: a.allInt32 && b.allInt32,
    allInt64: a.allInt64 && b.allInt64,
    allDecimal: a.allDecimal && b.allDecimal,
    allDouble: a.allDouble && b.allDouble,
  };
}

const NO_NUMBER: NumberFacts = { anyFraction: false, allInt32: true, allInt64: true, allDecimal: true, allDouble: true };

function stringFacts(value: string): StringFacts {
  const numeric = JSON_NUMBER.test(value);
  return {
    allNumeric: numeric,
    numeric: numeric ? numberFacts(value) : NO_NUMBER,
    allDate: isIsoDate(value),
    allGuid: GUID.test(value),
  };
}

function mergeStringFacts(a: StringFacts | null, b: StringFacts): StringFacts {
  if (!a) return b;
  return {
    allNumeric: a.allNumeric && b.allNumeric,
    numeric: mergeNumberFacts(a.numeric, b.numeric),
    allDate: a.allDate && b.allDate,
    allGuid: a.allGuid && b.allGuid,
  };
}

const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,7})?)?(?:Z|[+-](\d{2}):(\d{2}))?)?$/;

/** A conservative subset of the ISO 8601 forms System.Text.Json parses as DateTime/DateTimeOffset. */
function isIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s, oh, om] = m;
  const year = +y;
  const month = +mo;
  const day = +d;
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(2000, month, 0)).getUTCDate(); // leap-year agnostic upper bound
  if (day > daysInMonth) return false;
  if (month === 2 && day === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) return false;
  if (h !== undefined && (+h > 23 || +mi > 59)) return false;
  if (s !== undefined && +s > 59) return false;
  if (oh !== undefined && (+oh > 14 || +om > 59)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// 2. Resolution: decide C# types and records.
// ---------------------------------------------------------------------------

interface RecordProperty {
  csName: string;
  jsonName: string;
  type: string;
  needsAttribute: boolean;
}

interface RecordDef {
  kind: 'record';
  name: string;
  properties: RecordProperty[];
  signature: string;
}

interface UnionCase {
  type: string;
  tokens: string[];
}

interface UnionDef {
  kind: 'union';
  name: string;
  cases: UnionCase[];
  classifier?: string;
  numericProbe?: string;
}

type TypeDef = RecordDef | UnionDef;

/** Type names that would shadow the framework types the generated code relies on. */
const RESERVED_TYPE_NAMES = new Set([
  'System', 'Collections', 'Generic', 'Text', 'Json', 'Serialization',
  'IReadOnlyList', 'List', 'JsonElement', 'JsonPropertyName', 'JsonPropertyNameAttribute',
  'DateTime', 'DateTimeOffset', 'Guid', 'Object', 'String', 'Boolean',
  'Int32', 'Int64', 'Double', 'Decimal', 'Nullable',
  'Type', 'JsonSerializer', 'JsonSerializerOptions', 'Utf8JsonReader', 'JsonTokenType',
  'JsonException', 'JsonUnion', 'JsonUnionAttribute', 'JsonTypeClassifier',
  'JsonTypeClassifierFactory', 'JsonTypeClassifierContext',
]);

/** Members every record already has; a property with one of these names would not compile. */
const RESERVED_MEMBER_NAMES = new Set([
  'EqualityContract', 'Equals', 'GetHashCode', 'ToString', 'PrintMembers',
  'Deconstruct', 'GetType', 'MemberwiseClone', 'Finalize', 'ReferenceEquals', 'Clone',
]);

class Resolver {
  /** Types in output order; null marks a slot whose record turned out to be a duplicate. */
  private readonly slots: (TypeDef | null)[] = [];
  private readonly usedNames = new Set<string>();
  /** "JsonName#signature" -> record name, so identical shapes under the same JSON name share a record. */
  private readonly byShape = new Map<string, string>();
  private readonly byUnion = new Map<string, string>();
  readonly usings = new Set<string>();

  constructor(private readonly options: GeneratorOptions) {}

  types(): TypeDef[] {
    return this.slots.filter((r): r is TypeDef => r !== null);
  }

  /** The non-nullable C# type for the values observed at a position. */
  typeOf(obs: Observed, nameHint: string, parentName: string): string {
    const cases: UnionCase[] = [];
    let foldStrings = false;
    if (obs.bools > 0) cases.push({ type: 'bool', tokens: ['True', 'False'] });
    if (obs.numbers) {
      // Keep Web's numeric-string conversion, including when other union cases exist.
      // Numeric strings also widen the numeric case when some strings are nonnumeric.
      const facts = obs.strings ? mergeNumberFacts(obs.numbers, obs.strings.numeric) : obs.numbers;
      const mergedType = this.numberType(facts);
      foldStrings = !!obs.strings?.allNumeric && mergedType !== null;
      cases.push({
        // An unreadable numeric string must not erase a known JSON number's type.
        type: mergedType ?? this.numberType(obs.numbers) ?? this.jsonElement(),
        tokens: foldStrings ? ['Number', 'String'] : ['Number'],
      });
    }
    if (obs.strings && !foldStrings) cases.push({ type: this.stringType(obs.strings), tokens: ['String'] });
    if (obs.object) cases.push({ type: this.recordFor(obs.object, nameHint, parentName), tokens: ['StartObject'] });
    if (obs.array) cases.push({ type: this.listOf(obs.array, nameHint, parentName), tokens: ['StartArray'] });

    if (cases.length === 0) return this.jsonElement(); // only nulls, or no values at all (e.g. `[]`)
    if (cases.length === 1) return cases[0].type;

    const numericCase = cases.find((c) => c.tokens.includes('Number'));
    // Web's numeric case also claims strings. Probe with the built-in serializer to
    // select numbers it can read; leave other strings to the string/date/Guid case.
    const numericProbe = obs.numbers && obs.strings && !foldStrings && numericCase?.type !== 'JsonElement'
      ? numericCase?.type : undefined;
    return this.unionFor(cases, nameHint, parentName, numericProbe);
  }

  private unionFor(cases: UnionCase[], nameHint: string, parentName: string, numericProbe?: string): string {
    const desired = toIdentifier(nameHint, 'Type') + 'Value';
    const signature = JSON.stringify([desired, cases, numericProbe]);
    const existing = this.byUnion.get(signature);
    if (existing) return existing;

    const name = this.typeName(desired, parentName);
    // JsonElement accepts every token kind, so it too needs explicit classification
    // when it represents only an unrepresentable number alongside other cases.
    const needsClassifier = !!numericProbe || cases.some((c) => c.type === 'JsonElement');
    const classifier = needsClassifier ? this.typeName(name + 'Classifier', parentName) : undefined;
    if (classifier) {
      this.usings.add('System');
      this.usings.add('System.Text.Json');
      this.usings.add('System.Text.Json.Serialization');
    }
    this.slots.push({ kind: 'union', name, cases, classifier, numericProbe });
    this.byUnion.set(signature, name);
    return name;
  }

  private typeName(desired: string, parentName: string, memberNames = new Set<string>()): string {
    const isFree = (n: string) => !this.usedNames.has(n) && !RESERVED_TYPE_NAMES.has(n) && !memberNames.has(n);
    let name = desired;
    if (!isFree(name)) {
      const prefixed = parentName + desired;
      if (parentName && isFree(prefixed)) {
        name = prefixed;
      } else {
        let i = 2;
        while (!isFree(`${desired}${i}`)) i++;
        name = `${desired}${i}`;
      }
    }
    this.usedNames.add(name);
    return name;
  }

  private jsonElement(): string {
    this.usings.add('System.Text.Json');
    return 'JsonElement';
  }

  private numberType(n: NumberFacts): string | null {
    if (!n.anyFraction) {
      if (n.allInt32) return 'int';
      if (n.allInt64) return 'long';
      if (n.allDecimal) return 'decimal';
      return n.allDouble ? 'double' : null;
    }
    if (this.options.fractionalNumberType === 'decimal' && n.allDecimal) return 'decimal';
    if (n.allDouble) return 'double';
    return n.allDecimal ? 'decimal' : null;
  }

  private stringType(s: StringFacts): string {
    if (this.options.detectDates && s.allDate) {
      this.usings.add('System');
      return this.options.dateType;
    }
    if (this.options.detectGuids && s.allGuid) {
      this.usings.add('System');
      return 'Guid';
    }
    return 'string';
  }

  private listOf(arr: ArrayFacts, nameHint: string, parentName: string): string {
    const item = this.typeOf(arr.items, nameHint, parentName) + (arr.items.nulls > 0 ? '?' : '');
    this.usings.add('System.Collections.Generic');
    return `${this.options.collectionType}<${item}>`;
  }

  /** Builds (or reuses) the record for an object position and returns its name. */
  recordFor(obj: ObjectFacts, nameHint: string, parentName: string): string {
    const desired = toIdentifier(nameHint, 'Type');
    const slot = this.slots.length;
    this.slots.push(null); // reserve the position so parents are emitted before children

    const properties: RecordProperty[] = [];
    const usedMembers = new Set<string>();

    for (const prop of obj.props.values()) {
      let csName = toIdentifier(prop.jsonName, 'Property');
      if (RESERVED_MEMBER_NAMES.has(csName)) csName += 'Value';
      csName = uniqueName(csName, usedMembers);
      usedMembers.add(csName);

      const nullable = prop.values.nulls > 0 || prop.present < obj.count;
      const type = this.typeOf(prop.values, prop.jsonName, desired) + (nullable ? '?' : '');
      // Web options use a camelCase policy and case-insensitive matching, so an attribute
      // is only needed when the C# name differs from the JSON name by more than case.
      const needsAttribute = foldCase(csName) !== foldCase(prop.jsonName);
      if (needsAttribute) this.usings.add('System.Text.Json.Serialization');
      properties.push({ csName, jsonName: prop.jsonName, type, needsAttribute });
    }

    const signature = properties.map((p) => `${p.jsonName}:${p.type}`).join('|');
    const memberNames = new Set(properties.map((p) => p.csName));

    // Same JSON name and same shape: reuse the record.
    const shapeKey = `${desired}#${signature}`;
    const existing = this.byShape.get(shapeKey);
    if (existing) return existing;

    // Otherwise pick a free name shared by records, unions, and classifiers.
    const name = this.typeName(desired, parentName, memberNames);

    const record: RecordDef = { kind: 'record', name, properties, signature };
    this.byShape.set(shapeKey, name);
    this.slots[slot] = record;
    return name;
  }
}

/** PascalCases a JSON name into a valid C# identifier. */
function toIdentifier(raw: string, fallback: string): string {
  const parts = raw.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let id = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  if (!id) id = fallback;
  if (/^\p{N}/u.test(id)) id = '_' + id;
  return id;
}

/**
 * Case folding close to .NET's OrdinalIgnoreCase, which System.Text.Json uses for
 * case-insensitive names: per-character simple uppercase mapping, never changing length
 * (so "ß" is not expanded to "SS" the way String.toUpperCase would).
 */
function foldCase(s: string): string {
  let out = '';
  for (const ch of s) {
    const upper = ch.toUpperCase();
    out += upper.length === ch.length ? upper : ch;
  }
  return out;
}

/**
 * A C# regular string literal. JSON.stringify is not enough: it leaves U+0085, U+2028 and
 * U+2029 raw, and C# treats those as line breaks inside a literal.
 */
function csharpString(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const isHigh = c >= 0xd800 && c <= 0xdbff;
    const isLow = c >= 0xdc00 && c <= 0xdfff;
    const pairedHigh = isHigh && i + 1 < s.length && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff;
    if (s[i] === '"') out += '\\"';
    else if (s[i] === '\\') out += '\\\\';
    else if (pairedHigh) out += s[i] + s[++i];
    else if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || isHigh || isLow) {
      out += '\\u' + c.toString(16).toUpperCase().padStart(4, '0');
    } else out += s[i];
  }
  return out + '"';
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) return name;
  let i = 2;
  while (used.has(`${name}${i}`)) i++;
  return `${name}${i}`;
}

// ---------------------------------------------------------------------------
// 3. Emission.
// ---------------------------------------------------------------------------

function emit(types: TypeDef[], usings: Set<string>, options: GeneratorOptions): string {
  const lines: string[] = [];

  const sortedUsings = [...usings].sort();
  for (const u of sortedUsings) lines.push(`using ${u};`);
  if (sortedUsings.length) lines.push('');

  if (options.namespace.trim()) {
    lines.push(`namespace ${options.namespace.trim()};`, '');
  }

  types.forEach((record, i) => {
    if (i > 0) lines.push('');
    if (record.kind === 'union') {
      if (record.classifier) lines.push(`[JsonUnion(TypeClassifier = typeof(${record.classifier}))]`);
      lines.push(`public union ${record.name}(${record.cases.map((c) => c.type).join(', ')});`);
      if (record.classifier) emitClassifier(record, lines);
      return;
    }
    if (record.properties.length === 0) {
      lines.push(`public record ${record.name}();`);
      return;
    }
    lines.push(`public record ${record.name}(`);
    record.properties.forEach((p, j) => {
      const attribute = p.needsAttribute ? `[property: JsonPropertyName(${csharpString(p.jsonName)})] ` : '';
      const end = j === record.properties.length - 1 ? ');' : ',';
      lines.push(`    ${attribute}${p.type} ${p.csName}${end}`);
    });
  });

  return lines.join('\n') + '\n';
}

function emitClassifier(union: UnionDef, lines: string[]): void {
  lines.push(
    '',
    `internal sealed class ${union.classifier} : JsonTypeClassifierFactory<${union.name}>`,
    '{',
    '    public override JsonTypeClassifier CreateJsonClassifier(',
    '        JsonTypeClassifierContext context, JsonSerializerOptions options)',
    '    {',
    '        return (ref Utf8JsonReader reader) =>',
    '        {',
  );
  if (union.numericProbe) {
    lines.push(
      '            if (reader.TokenType == JsonTokenType.String)',
      '            {',
      '                var probe = reader;',
      '                try',
      '                {',
      `                    JsonSerializer.Deserialize<${union.numericProbe}>(ref probe, options);`,
      `                    return typeof(${union.numericProbe});`,
      '                }',
      '                catch (JsonException) { }',
      '            }',
      '',
    );
  }
  lines.push('            return reader.TokenType switch', '            {');
  for (const c of union.cases) {
    const tokens = c.tokens.map((t) => `JsonTokenType.${t}`).join(' or ');
    lines.push(`                ${tokens} => typeof(${c.type}),`);
  }
  lines.push(
    `                _ => throw new JsonException("Unexpected JSON token for ${union.name}."),`,
    '            };',
    '        };',
    '    }',
    '}',
  );
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

export function generate(json: string, partialOptions: Partial<GeneratorOptions> = {}): GenerateResult {
  const options: GeneratorOptions = { ...defaultOptions, ...partialOptions };
  if (!options.rootTypeName.trim()) options.rootTypeName = defaultOptions.rootTypeName;

  // Accept trailing commas without changing string contents or raw number text.
  const errors: ParseError[] = [];
  const root = parseTree(json, errors, { disallowComments: true, allowTrailingComma: true });
  if (errors.length || !root) {
    throw new JsonSyntaxError(
      errors.length
        ? errors.map((e) => ({ message: printParseErrorCode(e.error), offset: e.offset, length: e.length }))
        : [{ message: 'The document is empty.', offset: 0, length: 0 }],
    );
  }

  const observed = new Observed();
  observed.add(root, json);

  const resolver = new Resolver(options);
  const rootType = resolver.typeOf(observed, options.rootTypeName, '') + (observed.nulls > 0 ? '?' : '');
  const code = emit(resolver.types(), resolver.usings, options);
  return { code, rootType };
}
