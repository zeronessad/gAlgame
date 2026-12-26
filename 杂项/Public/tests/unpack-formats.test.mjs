import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { unpackAutoFiles, unpackDesktop } from '../plugins/galgame-unpacker/desktop-unpack.mjs';
import { importGame } from '../plugins/galgame-unpacker/unpacker.js';
import { unpackOnsArchive } from '../plugins/galgame-unpacker/ons-archives.js';
import { decodeEscudeMessBytes, readEscudeMdbText, unpackEscudeArchive } from '../plugins/galgame-unpacker/escude-archives.js';
import { carveArchiveEntries, extractBgiScriptNodes, unpackBgi, unpackPfs } from '../plugins/galgame-unpacker/game-archives.js';
import { advanceReplay, packGameZip, unpackGameZip, startReplay, replayNode, validateGame } from '../src/story-graph.js';
import { deriveGameLore } from '../src/game-session.js';
function asciiBytes(groups) {
  const bits = groups.flatMap(group => {
    const result = [];
    for (let i = 0; i < group.length; i += 2) result.push(group[i].toString(2).padStart(group[i + 1], '0'));
    return result;
  }).join('');
  const bytes = Buffer.alloc(Math.ceil(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8).padEnd(8, '0'), 2);
  return bytes;
}

function onsArchive(entries, { nsa = false, prefix = false } = {}) {
  let offset = 0;
  const records = entries.map(([name, bytes, method = 0, size = bytes.length]) => {
    const fields = Buffer.alloc(nsa ? 13 : 8);
    if (nsa) fields[0] = method;
    fields.writeUInt32BE(offset, nsa ? 1 : 0);
    fields.writeUInt32BE(bytes.length, nsa ? 5 : 4);
    if (nsa) fields.writeUInt32BE(size, 9);
    offset += bytes.length;
    return Buffer.concat([Buffer.from(name + '\0'), fields]);
  });
  const header = Buffer.alloc(6);
  header.writeUInt16BE(entries.length);
  header.writeUInt32BE(header.length + records.reduce((sum, row) => sum + row.length, 0), 2);
  return Buffer.concat([Buffer.alloc(prefix ? 2 : 0), header, ...records, ...entries.map(([, bytes]) => bytes)]);
}

function escudeArchive(version, entries) {
  const names = entries.map(([name]) => Buffer.from(name + '\0'));
  const namesSize = version === 2 ? names.reduce((size, name) => size + name.length, 0) : 0;
  const header = Buffer.alloc(version === 1 ? 16 : 20);
  const stride = version === 1 ? 136 : 12;
  const records = Buffer.alloc(entries.length * stride);
  let seed = 12345;
  const mask = () => {
    seed ^= 0x65ac9365;
    seed ^= (((seed >>> 1) ^ seed) >>> 3) ^ (((seed << 1) ^ seed) << 3);
    return seed >>> 0;
  };
  header.write(`ESC-ARC${version}`);
  header.writeUInt32LE(seed, 8);
  header.writeUInt32LE((entries.length ^ mask()) >>> 0, 12);
  if (version === 2) header.writeUInt32LE((namesSize ^ mask()) >>> 0, 16);
  let offset = header.length + records.length + namesSize;
  let nameOffset = 0;
  entries.forEach(([, data], i) => {
    const row = i * stride;
    if (version === 1) names[i].copy(records, row);
    else records.writeUInt32LE(nameOffset, row);
    records.writeUInt32LE(offset, row + stride - 8);
    records.writeUInt32LE(data.length, row + stride - 4);
    offset += data.length;
    nameOffset += names[i].length;
  });
  for (let pos = 0; pos < records.length; pos += 4) records.writeUInt32LE((records.readUInt32LE(pos) ^ mask()) >>> 0, pos);
  return Buffer.concat([header, records, ...(version === 2 ? names : []), ...entries.map(([, bytes]) => bytes)]);
}

test('reads NSA/SAR, decodes compressed entries and preserves resolved background and raw scripts in ZIP', async () => {
  const script = '*start\nbg "bg/room.bmp",1\n`Archive dialogue@\n';
  const lzss = asciiBytes([...Buffer.from(script)].map(byte => [1, 1, byte, 8]));
  const spb = Buffer.from([0, 1, 0, 1, 15, 20, 30]);
  for (const prefix of [false, true]) {
    const nsa = onsArchive([['0.txt', lzss, 2, script.length], ['bg\\room.bmp', spb, 1, 58]], { nsa: true, prefix });
    const game = await importGame(new Map([['arc.nsa', new Blob([nsa])]]));
    const imported = await unpackGameZip(await packGameZip(game));
    const cursor = startReplay(imported);
    assert.equal(replayNode(imported, cursor).text, 'Archive dialogue');
    const image = Buffer.from(await imported.media.get(cursor.stage.bg).arrayBuffer());
    assert.equal(image.toString('ascii', 0, 2), 'BM');
    assert.deepEqual([...image.subarray(54, 57)], [15, 20, 30]);
    const plainScript = Object.keys(imported.manifest.mediaCatalog).find(key => key.endsWith('/0.txt'));
    assert.equal(plainScript, undefined);
  }
  const sar = onsArchive([['bg/plain.png', Buffer.from('picture')]]);
  assert.equal(await (await unpackOnsArchive(sar, 'arc.sar')).get('bg/plain.png').text(), 'picture');
  await assert.rejects(unpackOnsArchive(onsArchive([['../escape.png', Buffer.from('x')]]), 'arc.sar'), /无效文件路径/);
});

test('opens ESC-ARC1/2 and keeps ACP output while excluding raw non-media scripts from mediaCatalog', async () => {
  const payload = 'AAA';
  const acp = Buffer.alloc(8);
  acp.write('acp');
  acp.writeUInt32BE(payload.length, 4);
  const tokens = asciiBytes([[65, 9, 259, 9]]);
  const header = Buffer.alloc(24);
  header.write('@code:__');
  const text = Buffer.from('Fallback text\0');
  header.writeUInt32LE(1, 12);
  header.writeUInt32LE(text.length, 16);
  header.writeUInt32LE(1, 20);
  const script = Buffer.concat([header, Buffer.alloc(4), text]);
  for (const version of [1, 2]) {
    const file = escudeArchive(version, [
      ['bg/room.png', Buffer.concat([acp, tokens])], ['scene.bin', script], ['scene.001', Buffer.from('Plain sidecar dialogue\r\n')]
    ]);
    const game = await importGame(new Map([['assets.bin', new Blob([file])]]));
    assert.equal(game.manifest.engine, 'escude');
    assert.equal(replayNode(game, startReplay(game)).text, 'Plain sidecar dialogue');
    const restored = await unpackGameZip(await packGameZip(game));
    const image = Object.keys(restored.manifest.mediaCatalog).find(key => key.endsWith('/bg/room.png'));
    assert.equal(await restored.media.get(image).text(), payload);
    assert.equal(Object.values(restored.manifest.mediaCatalog).filter(row => row.roles.includes('other')).length, 0);
    await assert.rejects(unpackEscudeArchive(new Blob([file]), { maxBytes: 2 }), /上限/);
  }
});

test('exports an Escude text database and related media into one playable ZIP without editing the source', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = await mkdtemp(path.join(tmpdir(), 'galgame-unpack-test-'));
  try {
    const source = path.join(dir, 'script.db');
    const db = new DatabaseSync(source);
    try {
      db.exec("CREATE TABLE scene__text (Text TEXT); INSERT INTO scene__text VALUES ('stale'); CREATE TABLE scene__mess (Mess TEXT); INSERT INTO scene__mess VALUES ('first line'), ('second line')");
    } finally {
      db.close();
    }
    const originally = await readFile(source);
    await writeFile(path.join(dir, 'sample.png'), 'picture');
    const { bytes, log } = await unpackDesktop({ source: dir, authorized: true, tool: 'escude-db' });
    const game = await unpackGameZip(bytes);
    assert.deepEqual(game.graph.nodes.map(node => node.text), ['first line', 'second line']);
    assert.match(log.join('\n'), /script\.db/);
    assert.deepEqual(Object.values(game.manifest.mediaCatalog).map(row => row.source), ['sample.png']);
    assert.deepEqual(await readFile(source), originally);
  } finally {
    if (path.dirname(dir) === path.resolve(tmpdir()) && path.basename(dir).startsWith('galgame-unpack-test-')) await rm(dir, { recursive: true, force: true });
  }
});

test('decodes Escu:de @mess:__ encrypted .001 message tables and mdb\\0 db_*.bin databases', async () => {
  const lines = ['遥「欢迎回到月台。」', '雾气在轨道尽头慢慢散开。'];
  const rawChunks = lines.map(line => Buffer.from(line + '\0', 'utf8'));
  const offsets = [];
  let offset = 0;
  for (const chunk of rawChunks) {
    offsets.push(offset);
    offset += chunk.length;
  }
  const plainPayload = Buffer.concat(rawChunks);
  const xor55Payload = Buffer.from(plainPayload.map(b => b ^ 0x55));
  const messHeader = Buffer.alloc(16 + offsets.length * 4);
  messHeader.write('@mess:__');
  messHeader.writeUInt32LE(offsets.length, 8);
  messHeader.writeUInt32LE(xor55Payload.length, 12);
  offsets.forEach((off, idx) => messHeader.writeUInt32LE(off, 16 + idx * 4));
  const messFile = Buffer.concat([messHeader, xor55Payload]);
  const decoded = decodeEscudeMessBytes(new Uint8Array(messFile));
  assert.deepEqual(decoded, lines);

  const game = await importGame(new Map([['scene01.001', new Blob([messFile])]]));
  assert.equal(game.graph.nodes[0].speaker, '遥');
  assert.equal(game.graph.nodes[0].text, '欢迎回到月台。');

  // Build mdb\0 database with 1 sheet and 1 text column (type=4, size=4)
  const structBuf = Buffer.alloc(24);
  structBuf.writeUInt32LE(0, 0); // sheet name offset in structText
  structBuf.writeUInt32LE(1, 4); // 1 column
  structBuf.writeUInt16LE(4, 8); // size 4
  structBuf.writeUInt16LE(4, 10); // type 4 (string)
  structBuf.writeUInt32LE(7, 12); // col name offset
  const structText = Buffer.from('dialog\0text\0', 'utf8');
  const fullStruct = Buffer.concat([structBuf, structText]);
  const sheetData = Buffer.alloc(4);
  sheetData.writeUInt32LE(0, 0); // offset 0 in sheetText
  const sheetText = Buffer.from('数据库提取出的台词内容\0', 'utf8');
  const mdbHeader = Buffer.alloc(4);
  mdbHeader.write('mdb\0');
  const sizes = Buffer.alloc(16);
  sizes.writeUInt32LE(fullStruct.length, 0);
  const dataSizeBuf = Buffer.alloc(4);
  dataSizeBuf.writeUInt32LE(sheetData.length, 0);
  const textSizeBuf = Buffer.alloc(4);
  textSizeBuf.writeUInt32LE(sheetText.length, 0);
  const endBuf = Buffer.alloc(4);
  const mdbBytes = new Uint8Array(Buffer.concat([
    mdbHeader,
    sizes.subarray(0, 4),
    fullStruct,
    dataSizeBuf,
    sheetData,
    textSizeBuf,
    sheetText,
    endBuf
  ]));
  const mdbLines = await readEscudeMdbText(mdbBytes);
  assert.deepEqual(mdbLines, ['数据库提取出的台词内容']);
});

test('unpacks NScripter .ns2 and prompts PASSWORD_REQUIRED on password-protected .nsa', async () => {
  const script = '*start\n`NS2 归档剧情测试@\n';
  const scriptBytes = Buffer.from(script, 'utf8');
  const entryMeta = Buffer.from('"0.txt"', 'utf8');
  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32LE(scriptBytes.length, 0);
  const dataOffset = 4 + entryMeta.length + sizeBuf.length + 1;
  const headerOffsetBuf = Buffer.alloc(4);
  headerOffsetBuf.writeUInt32LE(dataOffset, 0);
  const ns2 = Buffer.concat([headerOffsetBuf, entryMeta, sizeBuf, Buffer.from([0]), scriptBytes]);
  const ns2Entries = await unpackOnsArchive(new Blob([ns2]), 'data.ns2');
  assert.equal(await ns2Entries.get('0.txt').text(), script);

  // Encrypted .nsa using repeating password key
  const plainNsa = onsArchive([['0.txt', scriptBytes, 0, scriptBytes.length]], { nsa: true });
  const key = Buffer.from('galgame-secret');
  const encryptedNsa = Buffer.from(plainNsa.map((b, i) => b ^ key[i % key.length]));
  await assert.rejects(
    importGame(new Map([['secret.nsa', new Blob([encryptedNsa])]])),
    err => err.code === 'PASSWORD_REQUIRED'
  );
  const unlockedGame = await importGame(new Map([['secret.nsa', new Blob([encryptedNsa])]]), { password: 'galgame-secret' });
  assert.equal(replayNode(unlockedGame, startReplay(unlockedGame)).text, 'NS2 归档剧情测试');
});

test('unpacks Artemis PFS (pf8 with SHA-1 index XOR) and BGI PackFile / BURIKO ARC20', async () => {
  const { createHash } = await import('node:crypto');
  const scriptBytes = Buffer.from('*start\n`Artemis PFS 与 BGI 双引擎剧本测试@\n', 'utf8');
  const nameBytes = Buffer.from('0.txt', 'utf8');
  const entryHeader = Buffer.alloc(4 + nameBytes.length + 12);
  entryHeader.writeUInt32LE(nameBytes.length, 0);
  nameBytes.copy(entryHeader, 4);
  const dataOffset = 7 + 4 + entryHeader.length;
  entryHeader.writeUInt32LE(0, 4 + nameBytes.length);
  entryHeader.writeUInt32LE(dataOffset, 4 + nameBytes.length + 4);
  entryHeader.writeUInt32LE(scriptBytes.length, 4 + nameBytes.length + 8);
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(1, 0);
  const indexBytes = Buffer.concat([countBuf, entryHeader]);
  const sha1Key = createHash('sha1').update(indexBytes).digest();
  const encryptedPayload = Buffer.from(scriptBytes.map((b, i) => b ^ sha1Key[i % sha1Key.length]));
  const pf8Header = Buffer.alloc(7);
  pf8Header.write('pf8', 0);
  pf8Header.writeUInt32LE(indexBytes.length, 3);
  const pf8File = Buffer.concat([pf8Header, indexBytes, encryptedPayload]);
  const pfsOut = await unpackPfs(new Blob([pf8File]));
  assert.equal(await pfsOut.get('0.txt').text(), scriptBytes.toString('utf8'));

  // BGI PackFile v1 with script + bw-wrapped OGG audio + BURIKO ARC20 Ver1.00 0x140 bytecode extraction
  const bgiHeader = Buffer.alloc(16);
  bgiHeader.write('PackFile    ', 0, 'ascii');
  bgiHeader.writeUInt32LE(2, 12);
  const oggInner = Buffer.from('OggS\x00dummy-ogg-payload', 'latin1');
  const bwHdr = Buffer.alloc(64);
  bwHdr.writeUInt32LE(64, 0);
  bwHdr.write('bw  ', 4, 'ascii');
  const bwAudio = Buffer.concat([bwHdr, oggInner]);

  const bgiEntry1 = Buffer.alloc(32);
  bgiEntry1.write('0.txt', 0, 'ascii');
  bgiEntry1.writeUInt32LE(0, 16);
  bgiEntry1.writeUInt32LE(scriptBytes.length, 20);
  const bgiEntry2 = Buffer.alloc(32);
  bgiEntry2.write('bgm001', 0, 'ascii');
  bgiEntry2.writeUInt32LE(scriptBytes.length, 16);
  bgiEntry2.writeUInt32LE(bwAudio.length, 20);

  const bgiFile = Buffer.concat([bgiHeader, bgiEntry1, bgiEntry2, scriptBytes, bwAudio]);
  const bgiOut = await unpackBgi(new Blob([bgiFile]));
  assert.equal(await bgiOut.get('0.txt').text(), scriptBytes.toString('utf8'));
  const extractedBgm = Buffer.from(await bgiOut.get('bgm/bgm001.ogg').arrayBuffer());
  assert.equal(extractedBgm.toString('latin1', 0, 4), 'OggS');

  // Verify BURIKO Ver1.00 opcode 0x140 dialogue extraction
  const strTable = Buffer.from('BGM001\0_PlayBGM\0千絵莉\0「测试对话台词。」\0', 'utf8');
  const scriptHdr = Buffer.alloc(0x50);
  scriptHdr.write('BurikoCompiledScriptVer1.00\0', 0, 'ascii');
  scriptHdr.writeUInt32LE(0x34, 0x1c);
  const strBase = 0x50;
  // Push BGM001, _PlayBGM, Push speaker 千絵莉, Push text, op 0x140
  const codeBytes = Buffer.alloc(9 * 4);
  const absStrStart = scriptHdr.length + codeBytes.length;
  const writeOp = (idx, val) => codeBytes.writeUInt32LE(val >>> 0, idx * 4);
  writeOp(0, 3); writeOp(1, (absStrStart - strBase) + 0);
  writeOp(2, 3); writeOp(3, (absStrStart - strBase) + Buffer.from('BGM001\0').length);
  writeOp(4, 3); writeOp(5, (absStrStart - strBase) + Buffer.from('BGM001\0_PlayBGM\0').length);
  writeOp(6, 3); writeOp(7, (absStrStart - strBase) + Buffer.from('BGM001\0_PlayBGM\0千絵莉\0').length);
  writeOp(8, 0x140);
  const fullScript = Buffer.concat([scriptHdr, codeBytes, strTable]);
  const arc20Hdr = Buffer.alloc(16);
  arc20Hdr.write('BURIKO ARC20', 0, 'ascii');
  arc20Hdr.writeUInt32LE(1, 12);
  const arc20Entry = Buffer.alloc(0x80);
  arc20Entry.write('ac_00common', 0, 'ascii');
  arc20Entry.writeUInt32LE(0, 0x60);
  arc20Entry.writeUInt32LE(fullScript.length, 0x64);
  const arc20Out = await unpackBgi(new Blob([Buffer.concat([arc20Hdr, arc20Entry, fullScript])]));
  const bgiJson = JSON.parse(await arc20Out.get('bgi-script.json').text());
  assert.equal(bgiJson.nodes.length, 1);
  assert.equal(bgiJson.nodes[0].bgm, 'bgm001.ogg');
  assert.equal(bgiJson.nodes[0].speaker, '千絵莉');
  assert.equal(bgiJson.nodes[0].text, '测试对话台词。');
});

test('aggressively carves embedded PNG images and dialogue lines from unknown binary containers', async () => {
  const pngBytes = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8ffbf1e000584027f35714c2a0000000049454e44ae426082',
    'hex'
  );
  const noise = Buffer.alloc(48, 0xfe);
  const dialogueBlock = Buffer.from('澄「即便归档格式未知，特征雕刻也能找回我们的故事与画面。」\n车站的钟声在夜色里回荡。\0', 'utf8');
  const unknownArc = Buffer.concat([Buffer.from('UNKN_ARC_V99'), noise, pngBytes, noise, dialogueBlock, noise]);
  const carved = await carveArchiveEntries(new Blob([unknownArc]));
  assert.ok([...carved.keys()].some(k => k.endsWith('.png')));
  assert.ok(carved.has('carved-script.json'));

  const game = await importGame(new Map([['mystery.arc', new Blob([unknownArc])]]), { aggressive: true });
  assert.ok(game.graph.nodes.some(n => n.text.includes('特征雕刻也能找回我们的故事与画面')));
  assert.equal(Object.values(game.manifest.mediaCatalog).filter(m => m.roles.includes('bg')).length, 1);
});

test('unpackAutoFiles automatically extracts SQLite script.db in background without manual tool selection', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = await mkdtemp(path.join(tmpdir(), 'galgame-auto-test-'));
  try {
    const dbPath = path.join(dir, 'script.db');
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("CREATE TABLE opening__mess (Mess TEXT); INSERT INTO opening__mess VALUES ('后台自动解包第一句'), ('后台自动解包第二句')");
    } finally {
      db.close();
    }
    const dbBytes = await readFile(dbPath);
    const { bytes, log } = await unpackAutoFiles({
      title: 'AutoDbGame',
      saveToDisk: false,
      files: [{ path: 'script.db', base64: dbBytes.toString('base64') }]
    });
    const game = await unpackGameZip(bytes);
    assert.deepEqual(game.graph.nodes.map(n => n.text), ['后台自动解包第一句', '后台自动解包第二句']);
    assert.match(log.join('\n'), /已自动解析脚本数据库/);
  } finally {
    if (path.dirname(dir) === path.resolve(tmpdir()) && path.basename(dir).startsWith('galgame-auto-test-')) await rm(dir, { recursive: true, force: true });
  }
});

test('BGI binds preset scene commands to the next line and keeps the background through dialogue', () => {
  const ops = [
    'bg42DAY', 'mask016f', '_PresetBG', 'A', 0x140, 'B', 0x140,
    'bg42LIG', '_PresetBG', 'C', 0x140,
    'br_bg42LIG', '_DrawBS', 'D', 0x140,
    'ex_ev501b', '_PresetEV', 'E', 0x140,
    'bg31DAY', '_PresetBG', 'F', 0x140
  ];
  const header = Buffer.alloc(0x50);
  header.write('BurikoCompiledScriptVer1.00\0', 'ascii');
  header.writeUInt32LE(header.length - 0x1c, 0x1c);
  const code = Buffer.alloc(ops.reduce((size, op) => size + (typeof op === 'number' ? 4 : 8), 0));
  const strings = [];
  let at = 0;
  let offset = code.length;
  for (const op of ops) {
    if (typeof op === 'number') {
      at = code.writeUInt32LE(op, at);
    } else {
      const data = Buffer.from(op + '\0');
      at = code.writeUInt32LE(3, at);
      at = code.writeUInt32LE(offset, at);
      strings.push(data);
      offset += data.length;
    }
  }
  const nodes = extractBgiScriptNodes(Buffer.concat([header, code, ...strings]), 'scene-test');
  assert.deepEqual(nodes.map(node => node.bg), [
    'bg42DAY.png', 'bg42DAY.png', 'bg42LIG.png', 'br_bg42LIG.png', 'ex_ev501b.png', 'bg31DAY.png'
  ]);
});

test('BGI scripts suppress sprites on Event CG, clear one-shot voice cues across narration, and extract protagonist card', () => {
  // 1. Build a Ver1.00 script showing sprite chi01A_001 -> Print -> ev201a CG -> Print (sprite must be cleared!)
  const strs = [
    'chi01A_001', '_DrawBS', '千絵莉', '「站在咖啡店门前。」',
    'ev201a', '_DrawScene', '千絵莉', '「CG事件画面。」'
  ];
  const hdrSize = 0x50;
  const hdr = Buffer.alloc(hdrSize);
  hdr.write('BurikoCompiledScriptVer1.00\0', 0, 'ascii');
  hdr.writeUInt32LE(hdrSize - 0x1c, 0x1c);
  const strParts = [];
  let strOff = 0;
  const pushStr = s => {
    const b = Buffer.from(`${s}\0`, 'utf8');
    strParts.push(b);
    const off = strOff;
    strOff += b.length;
    return off;
  };
  const strOffsets = strs.map(pushStr);
  // Wait: compute exact code length (8 string pushes x8 bytes + 2 text ops x4 bytes = 72 bytes)
  const codeBuf = Buffer.alloc(72);
  let p = 0;
  const emitPushStr = idx => {
    codeBuf.writeUInt32LE(3, p);
    codeBuf.writeUInt32LE(codeBuf.length + strOffsets[idx], p + 4);
    p += 8;
  };
  const emit140 = () => {
    codeBuf.writeUInt32LE(0x140, p);
    p += 4;
  };
  emitPushStr(0); emitPushStr(1); emitPushStr(2); emitPushStr(3); emit140();
  emitPushStr(4); emitPushStr(5); emitPushStr(6); emitPushStr(7); emit140();
  const rawScript = Buffer.concat([hdr, codeBuf, ...strParts]);
  const extracted = extractBgiScriptNodes(rawScript, 'ac_00common');
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].sprites?.length, 1);
  assert.equal(extracted[1].bg, 'ev201a.png');
  assert.equal(extracted[1].sprites, undefined);

  // 2. Verify one-shot voice/sfx clear cleanly across non-audio narration nodes
  const game = validateGame({
    schema: 'galgame-game/1',
    title: '巧克甜恋',
    entryNodeId: 'n1',
    assets: {
      v1: 'media/audio/voice/v1.ogg',
      s1: 'media/audio/sfx/s1.ogg',
      b1: 'media/audio/bgm/b1.ogg'
    }
  }, {
    nodes: [
      { id: 'n1', chapter: 'c1', speaker: '千绘莉', text: '早上好！', voice: 'v1', sfx: 's1', bgm: 'b1', nextNodeId: 'n2' },
      { id: 'n2', chapter: 'c1', speaker: '柚希', text: '嗯，早上好。', nextNodeId: null }
    ]
  });
  let cursor = startReplay(game);
  assert.equal(cursor.stage.voice, 'v1');
  assert.equal(cursor.stage.sfx, 's1');
  assert.equal(cursor.stage.bgm, 'b1');
  cursor = advanceReplay(game, cursor);
  assert.equal(cursor.stage.voice, '');
  assert.equal(cursor.stage.sfx, '');
  assert.equal(cursor.stage.bgm, 'b1');

  // 3. Verify deriveGameLore extracts protagonist card & multi-entry subworlds when cast matches
  const castGame = validateGame({
    schema: 'galgame-game/1',
    title: '巧克甜恋',
    entryNodeId: 'n1',
    assets: {}
  }, {
    nodes: [
      { id: 'n1', chapter: '共通线', speaker: '千绘莉', text: '欢迎光临！', nextNodeId: 'n2' },
      { id: 'n2', chapter: '共通线', speaker: '美久栗', text: '柚希君♪', nextNodeId: 'n3' },
      { id: 'n3', chapter: '共通线', speaker: '莓华', text: '辛苦了。', nextNodeId: 'n4' },
      { id: 'n4', chapter: '共通线', speaker: '娜娜', text: '尝尝蛋糕！', nextNodeId: null }
    ]
  });
  const lore = deriveGameLore(castGame);
  assert.equal(lore.protagonist?.name, '城川柚希');
  assert.equal(lore.characters.length, 4);
  assert.ok(lore.characters.every(c => c.alternate_greetings.length >= 2 && c.mes_example.length > 50));
  assert.ok(lore.subworlds.every(sw => sw.entries.length === 0 && sw.boundCharacterIds.length === 1));
});

test('解包失败晚于取消或换窗时不重新打开错误弹窗', async () => {
  const { createPluginRuntime } = await import('../plugins/galgame-unpacker/client.js');
  const previous = globalThis.window;
  globalThis.window = { AndroidBridge:{} };
  try {
    const dialogs = [];
    const modal = { open:true };
    const runtime = createPluginRuntime({
      getModal:()=>modal, showModal:title=>dialogs.push(title), E:String, I:String, button:()=>'',
      runGameFileTask:(files, form, title, task)=>task({title:'测试',log(){}},[])
    });
    for (const mode of ['close','replace','normal']) {
      modal.open = true;
      const form = { id:'game-unpack-form', isConnected:true, elements:{
        files:{files:[new File(['bad'],'broken.zip')]}
      }};
      const reading = runtime.handleSubmit(form);
      if(mode==='close') modal.open=false;
      if(mode==='replace') form.isConnected=false;
      assert.equal(await reading,true);
      assert.equal(dialogs.length,mode==='normal'?1:0);
    }
  } finally {
    if(previous===undefined) delete globalThis.window;
    else globalThis.window=previous;
  }
});
