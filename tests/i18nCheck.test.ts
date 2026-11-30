import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import ts from 'typescript';

import { LANGUAGES, SOURCE_LANGUAGE, type Language } from '../src/i18n/languages';
import { MODULES } from '../src/i18n/resources';

/**
 * 多语言的检查（docs/i18n.md「检查」），npm test 一起跑，也可以单独跑：npm run i18n:check
 * 1. 每种语言的文案文件、键和简体中文（源语言）一样多，不多不少；值都是不空的字符串；
 * 2. 复数键：英语、西语、葡语要有 _one 和 _other，别的语言只有 _other；
 * 3. 插值参数（{{count}} 这种）只能用简体中文那条里有的，不能多出来（少写可以，比如英语 _one 不写数字）；
 * 4. tests/i18n/checked-files.json 里列的文件（已经改成 t() 的）不能再有界面用的中文字面量，
 *    注释不算；要留的在那一行或上一行写「i18n-allow: 原因」，或者加到 checked-files.json 的 allow 里。
 */

const ROOT = join(__dirname, '..');
const LOCALES = join(ROOT, 'src/i18n/locales');

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, 'utf8')) as Json;
}

/** 摊平成「a.b.c → 值」 */
function flatten(value: Json, prefix: string, out: Map<string, Json>) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
    return;
  }
  out.set(prefix, value);
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** 每种语言要写哪些复数形式（和 i18next 一样按 Intl.PluralRules；many 不用写，找不到 i18next 用 other） */
function pluralForms(language: Language): string[] {
  const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories as string[];
  return categories.filter((category) => category !== 'many').sort();
}

type Entry = { plural: Map<string, string> | null; value: string | null };

/** 一种语言一个模块的键：复数的几种形式合成一个键 */
function entriesOf(language: Language, module: string): Map<string, Entry> {
  const flat = new Map<string, Json>();
  flatten(readJson(join(LOCALES, language, `${module}.json`)), '', flat);
  const entries = new Map<string, Entry>();
  for (const [key, value] of flat) {
    assert.equal(typeof value, 'string', `${language}/${module}.json 的 ${key} 不是字符串`);
    assert.ok((value as string).trim().length > 0, `${language}/${module}.json 的 ${key} 是空的`);
    const match = PLURAL_SUFFIX.exec(key);
    if (match) {
      const base = key.slice(0, -match[0].length);
      const entry = entries.get(base) ?? { plural: new Map(), value: null };
      entry.plural!.set(match[1]!, value as string);
      entries.set(base, entry);
    } else {
      entries.set(key, { plural: null, value: value as string });
    }
  }
  return entries;
}

function paramsOf(text: string): Set<string> {
  return new Set([...text.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)].map((match) => match[1]!));
}

function entryParams(entry: Entry): Set<string> {
  const texts = entry.plural ? [...entry.plural.values()] : [entry.value ?? ''];
  return new Set(texts.flatMap((text) => [...paramsOf(text)]));
}

/** format 模块的写法各语言用的占位不一样（有的写月份数字、有的写月份名），只要在这些里面 */
const FORMAT_PARAMS = new Set([
  'amount', 'unit', 'scale', 'year', 'month', 'month2', 'day', 'day2', 'monthName', 'monthShort', 'weekday', 'weekdayShort', 'start', 'end', 'date', 'time',
]);

describe('文案文件', () => {
  it('每种语言都有全部模块的文件，没有多余的', () => {
    for (const language of LANGUAGES) {
      const files = readdirSync(join(LOCALES, language)).filter((name) => name.endsWith('.json')).sort();
      assert.deepEqual(files, MODULES.map((module) => `${module}.json`).sort(), `${language} 的文件和模块列表对不上`);
    }
  });

  for (const module of MODULES) {
    it(`${module}：各语言的键和简体中文一样，复数形式、插值参数对得上`, () => {
      const source = entriesOf(SOURCE_LANGUAGE, module);
      for (const language of LANGUAGES) {
        const target = language === SOURCE_LANGUAGE ? source : entriesOf(language, module);
        const missing = [...source.keys()].filter((key) => !target.has(key));
        const extra = [...target.keys()].filter((key) => !source.has(key));
        assert.deepEqual(missing, [], `${language}/${module}.json 缺键`);
        assert.deepEqual(extra, [], `${language}/${module}.json 多了键（简体中文里没有）`);
        const forms = pluralForms(language);
        for (const [key, entry] of target) {
          const sourceEntry = source.get(key)!;
          assert.equal(!!entry.plural, !!sourceEntry.plural, `${language} ${module}.${key}：简体中文是不是复数和这里不一样`);
          if (entry.plural) {
            assert.deepEqual([...entry.plural.keys()].sort(), forms, `${language} ${module}.${key} 的复数形式应该是 ${forms.join('、')}`);
          }
          const allowed = module === 'format' ? FORMAT_PARAMS : entryParams(sourceEntry);
          const unknown = [...entryParams(entry)].filter((param) => !allowed.has(param));
          assert.deepEqual(unknown, [], `${language} ${module}.${key} 用了简体中文里没有的插值参数`);
        }
      }
    });
  }
});

// ---------- 改造过的文件里不能有界面用的中文 ----------

const CHINESE = /[㐀-鿿豈-﫿　-〿！-｠]/;

type CheckedFiles = { modules: Record<string, string[]>; allow: Record<string, string[] | string> };

const checked = readJson(join(ROOT, 'tests/i18n/checked-files.json')) as unknown as CheckedFiles;

/** 文件里带中文的字面量（字符串、模板字符串、JSX 里的字），注释不算；返回行号和原文 */
function chineseLiterals(path: string, text: string): { line: number; text: string }[] {
  const kind = path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const lines = text.split('\n');
  const found: { line: number; text: string }[] = [];
  const allowedOn = (line: number) => (lines[line] ?? '').includes('i18n-allow') || (lines[line - 1] ?? '').includes('i18n-allow');
  const visit = (node: ts.Node) => {
    // 类型里的字面量（'万' | '亿' 这种）、import 的路径不是界面文案
    if (ts.isLiteralTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    let literal: string | null = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literal = node.text;
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) literal = node.text;
    else if (ts.isJsxText(node)) literal = node.text.trim();
    if (literal !== null && CHINESE.test(literal)) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line;
      if (!allowedOn(line)) found.push({ line: line + 1, text: literal });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('改成 t() 的文件里没有界面用的中文字面量', () => {
  for (const [module, files] of Object.entries(checked.modules)) {
    for (const path of files) {
      it(`${module}：${path}`, (context) => {
        const full = join(ROOT, path);
        // 有的文件只在一个分支有（单机版的使用场景、联网版的同步）
        if (!existsSync(full)) {
          context.skip('这个分支没有这个文件');
          return;
        }
        const allow = new Set(Array.isArray(checked.allow[path]) ? (checked.allow[path] as string[]) : []);
        const left = chineseLiterals(path, readFileSync(full, 'utf8')).filter((item) => !allow.has(item.text));
        assert.deepEqual(
          left.map((item) => `${path}:${item.line} ${item.text}`),
          [],
          '这些中文要改成 t()；确实不是界面文案的，在那一行后面写 // i18n-allow: 原因',
        );
      });
    }
  }

  it('检查本身：注释不算，字面量、模板、JSX 里的字都算，写了 i18n-allow 的放过', () => {
    const sample = [
      '// 注释里的中文不算',
      "const a = '界面文案';",
      'const b = `模板 ${a} 文案`;',
      "const c = '存库的值'; // i18n-allow: 存库的值",
      'type Unit = \'万\' | \'亿\';',
      'const d = <Text>按钮</Text>;',
    ].join('\n');
    assert.deepEqual(
      chineseLiterals('sample.tsx', sample).map((item) => item.line),
      [2, 3, 3, 6],
    );
  });
});
