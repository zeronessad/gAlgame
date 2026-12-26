import test from 'node:test';
import assert from 'node:assert/strict';
import { characterFixture, secondCharacter, worldFixture, testRegex } from './workspace-fixtures.mjs';
import {
  extractPngTextChunks, embedTavernCharacterIntoPng, parseTavernCharacterPng,
  exportTavernCharacterV2, exportTavernCharacterV3, parseCharacterImport,
  exportTavernWorldInfo, parseWorldImport,
  exportTavernPersonasBackup, parsePersonaImport
} from '../src/tavern.js';
import {
  replaceMacros, sanitizeInlineHtml, processTurnForDisplay,
  buildSandboxSrcdoc, buildBuiltinHudWidget
} from '../src/renderer.js';

test('SillyTavern PNG character card embeds both chara (V2) and ccv3 (V3) chunks and roundtrips Chinese UTF-8 losslessly', async () => {
  const pack = { character: characterFixture, world: worldFixture };
  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XbTkAAAAASUVORK5CYII=', 'base64');
  const richChar = {
    ...pack.character,
    first_mes: '雨夜里，{{char}}向{{user}}递出碎裂的蓝玻璃棱镜。',
    alternate_greetings: ['备用开场：霓虹熄灭后的高架桥下。'],
    scenario: pack.world.background,
    system_prompt: '保持冷峻克制的赛博悬疑语调。',
    creator: 'gAlgame Studio',
    regex_scripts: [testRegex[0]]
  };

  const packed = embedTavernCharacterIntoPng(pngBytes, richChar, pack.world, richChar.regex_scripts);
  const chunks = extractPngTextChunks(packed);
  assert.ok(chunks.chara, 'Expected V2 chara chunk');
  assert.ok(chunks.ccv3, 'Expected V3 ccv3 chunk');

  const imported = parseTavernCharacterPng(packed, 'data:image/png;base64,AAA');
  assert.equal(imported.format, 'tavern-v3');
  assert.equal(imported.character.name, characterFixture.name);
  assert.equal(imported.character.first_mes, richChar.first_mes);
  assert.equal(imported.character.alternate_greetings.length, 1);
  assert.equal(imported.character.system_prompt, richChar.system_prompt);
  assert.equal(imported.character.portrait, 'data:image/png;base64,AAA');
  assert.equal(imported.worldBook.entries.length, pack.world.entries.length);
  assert.equal(imported.regexScripts.length, 1);
});

test('SillyTavern V2 and V3 JSON character cards parse cleanly with character_book and regex_scripts', () => {
  const pack = { character: secondCharacter, world: worldFixture };
  const v2 = exportTavernCharacterV2(pack.character, pack.world, [testRegex[1]]);
  assert.equal(v2.spec, 'chara_card_v2');
  const parsedV2 = parseCharacterImport(v2);
  assert.equal(parsedV2.format, 'tavern-v2');
  assert.equal(parsedV2.character.name, pack.character.name);
  assert.equal(parsedV2.worldBook.entries.length, pack.world.entries.length);
  assert.equal(parsedV2.regexScripts.length, 1);

  const v3 = exportTavernCharacterV3(pack.character, pack.world, [testRegex[0]]);
  assert.equal(v3.spec, 'chara_card_v3');
  const parsedV3 = parseCharacterImport(v3);
  assert.equal(parsedV3.format, 'tavern-v3');
  assert.equal(parsedV3.character.name, pack.character.name);
});

test('SillyTavern World Info / Lorebook JSON export and import preserve entries, keys and constant flags', () => {
  const world = worldFixture;
  const lorebook = exportTavernWorldInfo(world);
  assert.equal(typeof lorebook.entries, 'object');
  assert.equal(Array.isArray(lorebook.entries), false);
  assert.equal(Object.keys(lorebook.entries).length, world.entries.length);

  const { world: restored, format } = parseWorldImport(lorebook);
  assert.equal(format, 'tavern-lorebook');
  assert.equal(restored.name, world.name);
  assert.equal(restored.entries.length, world.entries.length);
  assert.equal(restored.entries[0].alwaysOn, world.entries[0].alwaysOn);
  assert.deepEqual(restored.entries[0].keys, world.entries[0].keys);
});

test('SillyTavern Persona backup JSON export and import roundtrip all user cards and default selection', () => {
  const cards = [
    { id: 'u1', name: '沈夜', bio: '记忆修复师', identity: '曾在穹顶任职的夜班修复师', position: 0, depth: 2, avatar: '' },
    { id: 'u2', name: '顾清辞', bio: '古籍修复师', identity: '槐影胡同的常客', position: 2, depth: 4, avatar: '' }
  ];
  const backup = exportTavernPersonasBackup(cards, 'u2');
  assert.equal(Object.keys(backup.personas).length, 2);
  assert.ok(backup.default_persona.includes('u2'));

  const parsed = parsePersonaImport(backup);
  assert.equal(parsed.format, 'tavern-personas-backup');
  assert.equal(parsed.personas.length, 2);
  assert.equal(parsed.personas[1].name, '顾清辞');
  assert.equal(parsed.personas[1].position, 2);
  assert.equal(parsed.personas[1].depth, 4);
});

test('Tavo-style frontend rendering expands macros, runs regex scripts, extracts sandboxed widgets and strips XSS', () => {
  const mockState = {
    story: {
      title: '第七夜雨停之时',
      scene: '午夜记忆修复铺',
      chapter: '第一夜',
      turn: 2,
      flags: { sync: 3, truth: 1 },
      player: { name: '沈夜', identity: '修复师' },
      line: { speaker: '苍井 汐那', mood: '警惕', text: '' }
    },
    characters: [{ name: '苍井 汐那', subtitle: '银发潜行者' }]
  };

  assert.equal(replaceMacros('{{char}}望向{{user}}（同步 {{flag:sync}}）', mockState), '苍井 汐那望向沈夜（同步 3）');

  const raw = '你好 **{{user}}** <img src=x onerror=alert(1)><div onerror="alert(3)">安全内容</div><script>alert(2)</script>\n<status>好感: {{flag:sync}}/5\n位置: {{scene}}</status>\n<think>她在隐瞒白鸦号的编号。</think>';
  const display = processTurnForDisplay(raw, {
    state: mockState,
    scripts: [testRegex[0], testRegex[1]],
    renderSettings: { enabled: true, allowScripts: true, builtinHud: false }
  });

  assert.equal(display.widgets.length, 1);
  assert.match(display.widgets[0].html, /好感: 3\/5/);
  assert.match(display.dialogueHtml, /<strong>沈夜<\/strong>/);
  assert.match(display.dialogueHtml, /<div>安全内容<\/div>/);
  assert.match(display.dialogueHtml, /<details class="vn-thought">/);
  assert.doesNotMatch(display.dialogueHtml, /<script|<img/i);
  assert.doesNotMatch(display.dialogueHtml, /<div[^>]*onerror=/i);

  const srcdocWithJs = buildSandboxSrcdoc(display.widgets[0].html, { state: mockState, theme: { dark: true, accent: '#4d9eff' }, widgetId: 'w1', allowScripts: true });
  assert.match(srcdocWithJs, /window\.galgame\s*=/);
  assert.match(srcdocWithJs, /window\.tavo\s*=/);
  assert.match(srcdocWithJs, /window\.TavernHelper\s*=/);

  const srcdocStatic = buildSandboxSrcdoc('<script>evil()</script><div>Safe</div>', { state: mockState, theme: { dark: false }, widgetId: 'w2', allowScripts: false });
  assert.doesNotMatch(srcdocStatic, /<script/i);
  assert.match(srcdocStatic, /<div>Safe<\/div>/);

  const hud = buildBuiltinHudWidget(mockState);
  assert.match(hud.html, /window\.galgame\.send/);
  assert.match(hud.html, /sync/);

  // Direct inline XSS sanitizer check
  const safe = sanitizeInlineHtml('<span style="color:red;background:url(javascript:alert(1))" onclick="hack()">OK</span>');
  assert.match(safe, /color:red/);
  assert.doesNotMatch(safe, /onclick|javascript:/i);
});
