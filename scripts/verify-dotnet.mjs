// Generates C# for every fixture with each supported option profile, then compiles and runs a .NET program that
// deserializes each fixture with JsonSerializerOptions.Web and AllowTrailingCommas, both with and without
// RespectNullableAnnotations, so a wrong type or a missing `?` fails the run.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { generate } = createRequire(import.meta.url)(join(root, 'out', 'generator.js'));
const fixtures = join(root, 'test', 'fixtures');
const project = join(root, 'test', 'dotnet');
const generated = join(project, 'Generated');

rmSync(generated, { recursive: true, force: true });
mkdirSync(generated, { recursive: true });

const checks = [];
const profiles = [
  { suffix: '', options: {} },
  { suffix: '_Configured', options: { collectionType: 'List', fractionalNumberType: 'decimal', dateType: 'DateTimeOffset' } },
  { suffix: '_PlainStrings', options: { detectDates: false, detectGuids: false } },
];
for (const file of readdirSync(fixtures).filter((f) => f.endsWith('.json')).sort()) {
  for (const { suffix, options } of profiles) {
    const ns = 'Fixture_' + file.replace(/\.json$/, '').replace(/[^A-Za-z0-9]/g, '_') + suffix;
    const { code, rootType } = generate(readFileSync(join(fixtures, file), 'utf8'), { ...options, namespace: ns });
    writeFileSync(join(generated, `${ns}.cs`), code);
    checks.push(`        Check<${qualify(rootType, ns)}>(${JSON.stringify(join(fixtures, file))}, ${JSON.stringify(suffix || 'Default')});`);
  }
}

// Generated record and union names in the root type expression need the fixture's namespace.
function qualify(type, ns) {
  return type.replace(/\b([A-Z]\w*)\b/g, (m) =>
    ['IReadOnlyList', 'List', 'JsonElement', 'DateTime', 'DateTimeOffset', 'Guid'].includes(m) ? m : `${ns}.${m}`,
  );
}

writeFileSync(
  join(generated, 'Program.cs'),
  `using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;

public static class Program
{
    static readonly JsonSerializerOptions Web = new(JsonSerializerOptions.Web) { AllowTrailingCommas = true };
    static readonly JsonSerializerOptions Strict = new(Web) { RespectNullableAnnotations = true };
    static int failures;

    public static int Main()
    {
${checks.join('\n')}
        foreach (var options in new[] { Web, Strict })
        {
            Assertions.Run(${JSON.stringify(fixtures)}, options);
        }
        return failures;
    }

    static void Check<T>(string path, string profile)
    {
        var json = File.ReadAllText(path);
        foreach (var (label, options) in new[] { ("Web+AllowTrailingCommas", Web), ("Web+AllowTrailingCommas+RespectNullableAnnotations", Strict) })
        {
            try
            {
                var value = JsonSerializer.Deserialize<T>(json, options);
                var roundTrip = JsonSerializer.Serialize(value, options);
                JsonSerializer.Deserialize<T>(roundTrip, options);
                Console.WriteLine($"OK    {Path.GetFileName(path)} [{profile}, {label}] -> {typeof(T).Name}");
            }
            catch (Exception e)
            {
                failures++;
                Console.WriteLine($"FAIL  {Path.GetFileName(path)} [{profile}, {label}]: {e.Message}");
            }
        }
    }
}
`,
);

execFileSync('dotnet', ['run', '--project', project], { stdio: 'inherit' });
