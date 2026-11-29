#!/usr/bin/env node
/**
 * 把 src/i18n/locales 下的文案生成鸿蒙版的资源文件（docs/i18n.md「鸿蒙版」）。
 *
 *   node scripts/i18n-harmony.mjs <输出目录>
 *   例：node scripts/i18n-harmony.mjs ../item-keeper-harmony/entry/src/main/resources
 *
 * 生成：
 * - <输出目录>/<限定词>/element/string.json：普通文案，{"string":[{"name","value"}]}
 * - <输出目录>/<限定词>/element/plural.json：复数文案（_one / _other），{"plural":[{"name","value":[{"quantity","value"}]}]}
 * - <输出目录>/i18n-params.json：每条文案的参数顺序（鸿蒙取文案时按这个顺序传参数）
 * 限定词：base 放英文（系统语言不在列表里时用英文，和 App 一样）；简体 zh_CN，繁体 zh_TW、zh_HK、zh_MO（内容一样），
 * 其余 en、ja、ko、vi、th、id、es、pt_BR。
 *
 * 换写法：
 * - 键 settings.language.title → 名字 settings_language_title（鸿蒙的名字只能是字母、数字、下划线；键里的 - 换成 _）；
 * - {{name}} → %N$s，N 是这个参数在简体中文那条里第一次出现的顺序（从 1 起），i18n-params.json 里写着顺序；
 * - 文案里本来的 % 写成 %%；
 * - 缺的键按 App 的规则补：繁体先用简体，其余先用英文、再用简体（所以每种语言生成的条数一样）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCALES = path.join(ROOT, 'src/i18n/locales');
const LANGUAGES = ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'vi', 'th', 'id', 'es', 'pt-BR'];
const SOURCE = 'zh-Hans';
const QUALIFIERS = {
  'zh-Hans': ['zh_CN'],
  'zh-Hant': ['zh_TW', 'zh_HK', 'zh_MO'],
  en: ['base', 'en'],
  ja: ['ja'],
  ko: ['ko'],
  vi: ['vi'],
  th: ['th'],
  id: ['id'],
  es: ['es'],
  'pt-BR': ['pt_BR'],
};
const PLURAL = /_(zero|one|two|few|many|other)$/;

function fallbacks(language) {
  if (language === SOURCE) return [];
  if (language === 'zh-Hant' || language === 'en') return [SOURCE];
  return ['en', SOURCE];
}

function flatten(value, prefix, out) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, String(value));
  }
}

/** 一种语言的全部文案：键 → { plural: { one, other } } 或 { text } */
function load(language) {
  const flat = new Map();
  for (const file of fs.readdirSync(path.join(LOCALES, language)).filter((name) => name.endsWith('.json')).sort()) {
    const module = file.slice(0, -'.json'.length);
    flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, language, file), 'utf8')), module, flat);
  }
  const entries = new Map();
  for (const [key, value] of flat) {
    const match = PLURAL.exec(key);
    if (match) {
      const base = key.slice(0, -match[0].length);
      const entry = entries.get(base) ?? { plural: {} };
      entry.plural[match[1]] = value;
      entries.set(base, entry);
    } else {
      entries.set(key, { text: value });
    }
  }
  return entries;
}

function resourceName(key) {
  return key.replace(/[^A-Za-z0-9]/g, '_');
}

/** 简体中文那条里参数第一次出现的顺序 */
function paramOrder(entry) {
  const texts = entry.plural ? Object.values(entry.plural) : [entry.text];
  const order = [];
  for (const text of texts) {
    for (const match of text.matchAll(/\{\{\s*([\w.]+)[^}]*\}\}/g)) if (!order.includes(match[1])) order.push(match[1]);
  }
  return order;
}

function convert(text, order) {
  return text.replace(/%/g, '%%').replace(/\{\{\s*([\w.]+)[^}]*\}\}/g, (_match, name) => {
    let index = order.indexOf(name);
    if (index === -1) {
      order.push(name);
      index = order.length - 1;
    }
    return `%${index + 1}$s`;
  });
}

const outDir = process.argv[2];
if (!outDir) {
  console.error('用法：node scripts/i18n-harmony.mjs <输出目录>');
  process.exit(1);
}

const all = Object.fromEntries(LANGUAGES.map((language) => [language, load(language)]));
const source = all[SOURCE];
const params = {};
for (const [key, entry] of source) params[resourceName(key)] = paramOrder(entry);

for (const language of LANGUAGES) {
  const strings = [];
  const plurals = [];
  for (const [key, sourceEntry] of source) {
    const name = resourceName(key);
    const order = params[name];
    const entry = [language, ...fallbacks(language)].map((code) => all[code].get(key)).find(Boolean) ?? sourceEntry;
    if (sourceEntry.plural) {
      const forms = entry.plural ?? sourceEntry.plural;
      const other = forms.other ?? Object.values(forms)[0];
      const value = [{ quantity: 'one', value: convert(forms.one ?? other, order) }, { quantity: 'other', value: convert(other, order) }];
      plurals.push({ name, value });
    } else {
      strings.push({ name, value: convert(entry.text ?? sourceEntry.text, order) });
    }
  }
  for (const qualifier of QUALIFIERS[language]) {
    const dir = path.join(outDir, qualifier, 'element');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'string.json'), `${JSON.stringify({ string: strings }, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'plural.json'), `${JSON.stringify({ plural: plurals }, null, 2)}\n`);
  }
}
fs.writeFileSync(path.join(outDir, 'i18n-params.json'), `${JSON.stringify(params, null, 2)}\n`);
console.log(`已生成 ${LANGUAGES.length} 种语言，每种 ${source.size} 条，输出到 ${outDir}`);
