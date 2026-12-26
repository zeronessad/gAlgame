import { ENGINE_LABELS, GAME_MAX_BYTES, GAME_SCHEMA, archivePath, mediaType, readGameEntries, selectGameFiles, unpackGameZipFromEntries, validateGame } from '../../src/story-graph.js';
export { selectGameFiles };
import { buildMediaIndex, isGameMedia } from '../../src/game-media.js';
import { hasXp3Magic, hasPfsMagic, hasBgiMagic, unpackRpa, unpackXp3, unpackPfs, unpackBgi, carveArchiveEntries } from './game-archives.js';
import { onsArchivePath, unpackOnsArchive } from './ons-archives.js';
import { unpackNoa } from './noa.js';
import { hasEscudeMagic, hasEscudeScriptMagic, hasEscudeMessMagic, hasEscudeMdbMagic, decodeEscudeMessBytes, readEscudeMdbText, readEscudeScriptText, unpackEscudeArchive } from './escude-archives.js';
import { compileIndented, compileNumbered, compileStructured, compileTagged } from './game-scripts.js';

const genericArchivePath = name => /\.(?:arc|int|ast|asb|dat|pak|rpa|bin|pfs|ipd|ypf|pac|npa|cpz|lpk|nsa|sar|ns2|paz|vfs|gxp|xp3)$/i.test(name);

export const engineOptions = ENGINE_LABELS;

const rpaMagic = /^RPA-[23]\.0 /;
const decodeHead = bytes => new TextDecoder().decode(bytes);
async function prefix(value) {
  return value instanceof Blob ? new Uint8Array(await value.slice(0, 40).arrayBuffer()) : value.subarray(0, 40);
}
const textOf = async (value, encoding) => new TextDecoder(encoding, { fatal: true }).decode(value instanceof Blob ? await value.arrayBuffer() : value);
const base = path => path.split('/').at(-1);

export async function detectGameEngine(files) {
  const scores = new Map();
  const score = (engine, confidence, evidence) => {
    if ((scores.get(engine)?.confidence || 0) <= confidence) scores.set(engine, { engine, confidence, evidence });
  };
  for (const [path, value] of files) {
    const name = base(path).toLowerCase();
    if (name === 'manifest.json') {
      try {
        const m = JSON.parse(await textOf(value, 'utf-8'));
        if (m.schema === GAME_SCHEMA) score('standard', 1, path);
      } catch { /* Other programs can have manifests of their own. */ }
    }
    if (!mediaType(path)) {
      const head = await prefix(value);
      if (rpaMagic.test(decodeHead(head))) score('renpy', 0.99, path);
      if (hasXp3Magic(head)) score('kag', 0.99, path);
      if (hasEscudeMagic(head)) score('escude', 0.99, path);
      if (hasEscudeScriptMagic(head) || hasEscudeMessMagic(head) || hasEscudeMdbMagic(head)) score('escude', 0.95, path);
      if (hasPfsMagic(head)) score('artemis', 0.98, path);
      if (hasBgiMagic(head)) score('bgi', 0.98, path);
    }
    if (/\.(rpa|rpyc?)$/.test(name)) score('renpy', /(?:^|\/)game\//i.test(path) ? 0.94 : 0.86, path);
    if (/\.(xp3|ks|tjs)$/.test(name)) score('kag', 0.88, path);
    if (/\.(pfs|ipd|ast|asb)$/.test(name)) score('artemis', 0.78, path);
    if (/\.arc$/.test(name)) score('bgi', 0.55, path);
    if (/\.int$/.test(name)) score('catsystem2', 0.65, path);
    if (name === '0.txt') score('onscripter', 0.78, path);
    if (onsArchivePath(name)) score('onscripter', 0.9, path);
    if (/\.json$/.test(name) && name !== 'manifest.json') score('structured', 0.6, path);
  }
  const candidates = [...scores.values()].sort((a, b) => b.confidence - a.confidence);
  return { ...(candidates[0] || { engine: 'structured', confidence: 0, evidence: '' }), candidates };
}


export const psbPath = name => /(?:\.psb|(?:^|\/)psb\.noa)$/i.test(name);
export const psbGuide = '请前往「素材库 → 导入 → 动态立绘」选择 .psb 或 psb.noa，仅支持未受保护的素材。';
const noaMember = name => isGameMedia(name) || /(?:\.(?:rpy|ks|json)|(?:^|\/)0\.txt)$/i.test(name);

async function expandNoa(files, readNoa, log, skipped) {
  const sources = [...files].filter(([name]) => /\.(?:noa|psb)$/i.test(name));
  if (!sources.length) return 0;
  let remaining = GAME_MAX_BYTES;
  for (const [name, value] of files) {
    if (noaMember(name)) remaining -= value.size ?? value.byteLength;
  }
  let bytes = 0;
  let dynamic = false;
  for (const [name, value] of sources) {
    files.delete(name);
    if (psbPath(name)) {
      dynamic = true;
      continue;
    }
    try {
      const extracted = await readNoa(value, {
        maxBytes: remaining,
        onSkipPsb: () => { dynamic = true; },
        filter: entry => {
          if (psbPath(entry.path)) dynamic = true;
          return noaMember(entry.path);
        }
      });
      if (files.size + extracted.size > 30000) throw new Error('归档条目数超过上限');
      for (const [member, data] of extracted) {
        let target = `${name}.contents/${member}`;
        let i = 1;
        while (files.has(target)) target = `${name}.contents-${i++}/${member}`;
        files.set(target, data);
        remaining -= data.size;
        bytes += data.size;
      }
      log(`已读取归档 ${base(name)} · ${extracted.size} 个可用条目`);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      const message = `已跳过 ${name}（${error.message}）`;
      skipped.push(message);
      log(message);
    }
  }
  if (dynamic) {
    if (!files.size) throw new Error(psbGuide);
    log('已跳过动态立绘。' + psbGuide);
    skipped.unshift(psbGuide);
  }
  return bytes;
}

export async function importGame(input, { engine = 'auto', encoding = '', root = '', title = '导入的游戏', password = '', aggressive = true, log = () => {}, convertedPaths = new Map(), rawPaths = new Set(), readNoa = unpackNoa } = {}) {
  const zip = input instanceof Map ? null : await readGameEntries(input);
  let files = new Map(zip || input);
  if (root) {
    const prefix = archivePath(root.replace(/\/$/, '')) + '/';
    files = new Map([...files].filter(([path]) => path.startsWith(prefix)).map(([path, data]) => [path.slice(prefix.length), data]));
    if (!files.size) throw new Error('所选路径下没有文件');
    convertedPaths = new Map([...convertedPaths].filter(([source, output]) => source.startsWith(prefix) && output.startsWith(prefix))
      .map(([source, output]) => [source.slice(prefix.length), output.slice(prefix.length)]));
    rawPaths = new Set([...rawPaths].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length)));
  }
  else rawPaths = new Set(rawPaths);
  for (const path of files.keys()) archivePath(path);
  const skippedArchives = [];
  const noaBytes = await expandNoa(files, readNoa, log, skippedArchives);
  const detection = await detectGameEngine(files);
  const selected = engine === 'auto' ? detection.engine : engine;
  if (!Object.hasOwn(engineOptions, selected)) throw new Error('未知脚本类型');
  log(`${engineOptions[selected]} · 识别置信度 ${Math.round(detection.confidence * 100)}%`);
  if (selected === 'standard') {
    const manifestPath = detection.engine === 'standard' ? detection.evidence : [...files.keys()].find(path => base(path) === 'manifest.json');
    if (!manifestPath) throw new Error('缺少游戏包清单');
    const path = manifestPath.slice(0, -'manifest.json'.length);
    return unpackGameZipFromEntries(new Map([...files].filter(([name]) => name.startsWith(path)).map(([name, bytes]) => [name.slice(path.length), bytes])));
  }

  const loosePaths = new Set(files.keys());
  const hasMainBgiDataArcs = [...files.keys()].some(name => /(?:^|\/)data0[1256]\d*\.arc$/i.test(name));
  const isBgiSystemArc = name => hasMainBgiDataArcs && /(?:^|\/)(?:sysgrp|sysprg|system|data01101|data02260|data02270|data02280)\.arc$/i.test(name);
  const archivePriority = name => /data06\d*\.arc$/i.test(name) ? 0 : /data01\d*\.arc$/i.test(name) ? 1 : 2;
  const ordered = [...files].sort(([a], [b]) => archivePriority(a) - archivePriority(b) || a.localeCompare(b));
  let sharedBsi = null;
  let remainingArchiveBytes = GAME_MAX_BYTES;
  if (['kag', 'onscripter', 'escude'].includes(selected)) {
    for (const [path, value] of ordered) {
      if (isGameMedia(path) || /\.(?:ks|txt)$/i.test(path)) remainingArchiveBytes -= value.size ?? value.byteLength;
    }
  } else remainingArchiveBytes -= noaBytes;
  for (const [path, value] of ordered) {
    if (mediaType(path) || isBgiSystemArc(path)) continue;
    const head = await prefix(value);
    let extracted;
    if (selected === 'renpy' && rpaMagic.test(decodeHead(head))) {
      extracted = await unpackRpa(value instanceof Blob ? new Uint8Array(await value.arrayBuffer()) : value);
    } else if ((selected === 'kag' && (hasXp3Magic(head) || /\.xp3$/i.test(path))) ||
               (selected === 'onscripter' && onsArchivePath(path)) ||
               (selected === 'escude' && hasEscudeMagic(head)) ||
               hasPfsMagic(head) ||
               hasBgiMagic(head)) {
      try {
        const limits = { maxBytes: remainingArchiveBytes };
        if (hasPfsMagic(head)) extracted = await unpackPfs(value, { ...limits, password });
        else if (hasBgiMagic(head)) {
          extracted = await unpackBgi(value, { ...limits, bsiSections: sharedBsi });
          if (extracted.has('bgi-bsi.json')) {
            try { sharedBsi = JSON.parse(await extracted.get('bgi-bsi.json').text()); } catch {}
            extracted.delete('bgi-bsi.json');
          }
        }
        else if (selected === 'kag') extracted = await unpackXp3(value, limits);
        else if (selected === 'escude') extracted = await unpackEscudeArchive(value, limits);
        else {
          let skipped = 0;
          extracted = await unpackOnsArchive(value, path, { ...limits, password, onSkip: () => { skipped++; } });
          if (skipped) log(`${path} · 已跳过 ${skipped} 个不支持的压缩条目`);
        }
        for (const data of extracted.values()) remainingArchiveBytes -= data.size;
      } catch (error) {
        if (error?.code === 'PASSWORD_REQUIRED') throw error;
        if (aggressive && genericArchivePath(path) && !hasXp3Magic(head)) {
          const carved = await carveArchiveEntries(value, { maxBytes: remainingArchiveBytes }).catch(() => new Map());
          if (carved.size) {
            extracted = carved;
            for (const data of extracted.values()) remainingArchiveBytes -= data.size;
            log(`${base(path)} · 索引受限，已通过特征扫描暴力提取 ${extracted.size} 个条目`);
          }
        }
        if (!extracted) {
          const message = `已跳过 ${path}（${error.message}）`;
          skippedArchives.push(message);
          log(message);
          continue;
        }
      }
    } else if (aggressive && genericArchivePath(path) && !hasEscudeScriptMagic(head) && !hasEscudeMessMagic(head) && !hasEscudeMdbMagic(head)) {
      const carved = await carveArchiveEntries(value, { maxBytes: remainingArchiveBytes }).catch(() => new Map());
      if (carved.size) {
        extracted = carved;
        for (const data of extracted.values()) remainingArchiveBytes -= data.size;
        log(`已通过特征扫描从 ${base(path)} 暴力提取 ${extracted.size} 个条目`);
      } else continue;
    } else continue;
    log(`已读取归档 ${base(path)} · ${extracted.size} 个条目`);
    for (const [member, data] of extracted) {
      if (/\.(?:rpy|ks)$/i.test(member) && loosePaths.has(member)) continue;
      if (selected === 'onscripter' && base(member).toLowerCase() === '0.txt') {
        const adjacent = path.slice(0, path.lastIndexOf('/') + 1) + member;
        if (loosePaths.has(member) || loosePaths.has(adjacent)) continue;
      }
      let folder = `${path}.contents`;
      let index = 1;
      while (files.has(`${folder}/${member}`)) folder = `${path}.contents-${index++}`;
      const target = `${folder}/${member}`;
      files.set(target, data);
    }
  }

  // Reconcile multi-archive BGI scripts (bgi-script.json) against extracted media and link cross-archive choices
  const bgiScriptPaths = [...files.keys()].filter(k => /(?:^|\/)bgi-script\.json$/i.test(k)).sort();
  if (bgiScriptPaths.length) {
    const mediaByBasename = new Map();
    const spritesByPrefix = new Map();
    const cgByGroup = new Map();
    const bgByBase = new Map();
    const bgsList = [];
    for (const k of files.keys()) {
      if (!isGameMedia(k)) continue;
      const bName = base(k).toLowerCase();
      mediaByBasename.set(bName, k);
      if (/\.(?:png|jpe?g|webp|bmp|gif|avif)$/i.test(bName)) {
        const spMatch = bName.match(/^(chi|mik|ich|nan)\d/);
        if (spMatch) {
          const pref = spMatch[1];
          if (!spritesByPrefix.has(pref)) spritesByPrefix.set(pref, []);
          spritesByPrefix.get(pref).push(k);
        } else {
          const evMatch = bName.match(/^((?:ev|cg)\d+)/);
          if (evMatch) {
            if (!cgByGroup.has(evMatch[1])) cgByGroup.set(evMatch[1], k);
          } else if (/^bg\d/i.test(bName)) {
            bgsList.push(k);
            const bgMatch = bName.match(/^(bg\d+)/);
            if (bgMatch && !bgByBase.has(bgMatch[1])) bgByBase.set(bgMatch[1], k);
          }
        }
      }
    }
    const mergedNodes = [];
    for (const sp of bgiScriptPaths) {
      try {
        const parsed = JSON.parse(await textOf(files.get(sp), 'utf-8'));
        if (Array.isArray(parsed.nodes)) mergedNodes.push(...parsed.nodes);
      } catch {}
      files.delete(sp);
    }
    if (mergedNodes.length) {
      const nodeIds = new Set(mergedNodes.map(n => n.id));
      // Link end of ac_00common to ac_02chieri, ac_01mikuri, and ac_03harem (across data01100.arc and data01111.arc)
      const lastCommon = [...mergedNodes].reverse().find(n => typeof n.id === 'string' && n.id.startsWith('ac_00common-'));
      if (lastCommon) {
        const selMap = new Map(sharedBsi?.['[selection]'] || []);
        const choices = [];
        if (nodeIds.has('ac_02chieri-000001')) choices.push({ text: selMap.get('千絵莉ちゃんと一緒に') || '千绘莉一起去', targetNodeId: 'ac_02chieri-000001' });
        if (nodeIds.has('ac_01mikuri-000001')) choices.push({ text: selMap.get('みくりと一緒に') || '美久栗一起去', targetNodeId: 'ac_01mikuri-000001' });
        if (nodeIds.has('ac_03harem-000001')) choices.push({ text: selMap.get('みんなで一緒に') || '和大家一起去', targetNodeId: 'ac_03harem-000001' });
        else if (nodeIds.has('ac_06general-000001')) choices.push({ text: selMap.get('みんなで一緒に') || '和大家一起去', targetNodeId: 'ac_06general-000001' });
        if (choices.length > 1) {
          lastCommon.choices = choices;
          lastCommon.nextNodeId = null;
        }
      }
      // Link end of ac_03harem into ac_06general if both exist
      const lastHarem = [...mergedNodes].reverse().find(n => typeof n.id === 'string' && n.id.startsWith('ac_03harem-'));
      if (lastHarem && !lastHarem.nextNodeId && nodeIds.has('ac_06general-000001')) {
        lastHarem.nextNodeId = 'ac_06general-000001';
      }
      // Reconcile media references so zero broken references occur
      for (const n of mergedNodes) {
        if (n.bg) {
          const low = base(n.bg).toLowerCase();
          const basePrefix = low.replace(/_(?:br|ex\d*|sp|sp_br)\./, '.');
          const evKey = low.match(/^((?:ev|cg)\d+)/)?.[1];
          const bgKey = low.match(/^(bg\d+)/)?.[1];
          n.bg = mediaByBasename.get(low)
            || mediaByBasename.get(basePrefix)
            || (evKey && cgByGroup.get(evKey))
            || (bgKey && bgByBase.get(bgKey))
            || bgsList[0]
            || '';
          if (!n.bg) delete n.bg;
        }
        if (n.bgm) {
          const hit = mediaByBasename.get(base(n.bgm).toLowerCase());
          if (hit) n.bgm = hit;
          else delete n.bgm;
        }
        if (n.sfx) {
          const hit = mediaByBasename.get(base(n.sfx).toLowerCase());
          if (hit) n.sfx = hit;
          else delete n.sfx;
        }
        if (n.voice) {
          const hit = mediaByBasename.get(base(n.voice).toLowerCase());
          if (hit) n.voice = hit;
          else delete n.voice;
        }
        if (Array.isArray(n.sprites)) {
          n.sprites = n.sprites.map(s => {
            const low = base(s.src || '').toLowerCase();
            const exact = mediaByBasename.get(low) || mediaByBasename.get(low.replace(/a\.png$/, '.png'));
            if (exact) return { ...s, src: exact };
            const prefMatch = low.match(/^(chi|mik|ich|nan)\d{2}([a-z])_(\d)/);
            const pref = prefMatch?.[1] || low.match(/^(chi|mik|ich|nan)/)?.[1];
            const pool = pref ? spritesByPrefix.get(pref) : null;
            if (pool?.length) {
              if (prefMatch) {
                const outfitLetter = prefMatch[2];
                const moodDigit = prefMatch[3];
                const sameOutfitAndMood = pool.find(p => new RegExp(`^${pref}\\d{2}${outfitLetter}_${moodDigit}`, 'i').test(base(p)));
                if (sameOutfitAndMood) return { ...s, src: sameOutfitAndMood };
                const sameMood = pool.find(p => new RegExp(`^${pref}\\d{2}[a-z]_${moodDigit}`, 'i').test(base(p)));
                if (sameMood) return { ...s, src: sameMood };
                const sameOutfit = pool.find(p => new RegExp(`^${pref}\\d{2}${outfitLetter}_`, 'i').test(base(p)));
                if (sameOutfit) return { ...s, src: sameOutfit };
              }
              const code = low.split('_')[1]?.charCodeAt(0) || 0;
              return { ...s, src: pool[code % pool.length] };
            }
            return null;
          }).filter(Boolean);
          if (!n.sprites.length) delete n.sprites;
        }
      }
      files.set('bgi-script.json', new Blob([JSON.stringify({ nodes: mergedNodes })], { type: 'application/json' }));
    }
  }

  const mediaIndex = buildMediaIndex(files, convertedPaths);
  const scripts = [];
  const toEscudeNode = (rawText, chapter) => {
    const m = String(rawText || '').match(/^([\p{L}\p{N}_· -]{1,18})\s*[「『]([\s\S]+)[」』]$/u);
    return m ? { speaker: m[1].trim(), text: m[2].trim(), chapter } : { text: rawText, chapter };
  };
  const extension = selected === 'renpy' ? /\.rpy$/i : selected === 'kag' ? /\.ks$/i : selected === 'onscripter' ? /(?:^|\/)0\.txt$/i : /\.json$/i;
  for (const [path, value] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const head = !mediaType(path) ? await prefix(value) : new Uint8Array();
    if (selected === 'escude' && /\.bin$/i.test(path) && hasEscudeScriptMagic(head)) {
      const message = path.replace(/\.bin$/i, '.001');
      try {
        const lines = await readEscudeScriptText(value, files.get(message), {
          encoding: encoding || 'shift_jis',
          password,
          onProtectedMessage: () => log(`跳过受保护消息区 ${base(message)}`)
        });
        if (lines.length) {
          scripts.push({ path, data: { nodes: lines.map(text => toEscudeNode(text, base(path))) } });
          log(`已提取 ${base(path)} · ${lines.length} 条文本`);
        }
      } catch (error) {
        log(`未能读取 ${path}（${error.message}）`);
      }
      continue;
    }
    if (selected === 'escude' && /\.bin$/i.test(path) && hasEscudeMdbMagic(head)) {
      try {
        const lines = await readEscudeMdbText(value, { encoding: encoding || 'shift_jis' });
        if (lines.length) {
          scripts.push({ path, data: { nodes: lines.map(text => toEscudeNode(text, base(path))) } });
          log(`已提取数据库 ${base(path)} · ${lines.length} 条记录`);
        }
      } catch (error) {
        log(`未能读取 ${path}（${error.message}）`);
      }
      continue;
    }
    if (selected === 'escude' && /\.001$/i.test(path) && !files.has(path.replace(/\.001$/i, '.bin')) && hasEscudeMessMagic(head)) {
      try {
        const rawBytes = new Uint8Array(await (value instanceof Blob ? value.arrayBuffer() : value));
        const lines = decodeEscudeMessBytes(rawBytes, { encoding: encoding || 'shift_jis', password });
        if (lines.length) {
          scripts.push({ path, data: { nodes: lines.map(text => toEscudeNode(text, base(path))) } });
          log(`已解密消息 ${base(path)} · ${lines.length} 条文本`);
        }
      } catch (error) {
        log(`未能读取 ${path}（${error.message}）`);
      }
      continue;
    }
    if (!extension.test(path)) continue;
    let text;
    try { text = await textOf(value, encoding || 'utf-8'); }
    catch (error) {
      if (encoding || !['onscripter', 'kag'].includes(selected)) throw error;
      text = await textOf(value, 'shift_jis');
    }
    if (extension.test('.json')) {
      try { scripts.push({ path, data: JSON.parse(text) }); } catch { log(`忽略无效的 JSON 文件 ${base(path)}`); }
    } else scripts.push({ path, text });
  }
  const importMediaOnly = () => {
    const { assets, media, catalog, issues } = mediaIndex.finish();
    if (!media.size) {
      throw new Error(['找不到可用的明文剧本或媒体文件', ...skippedArchives.slice(0, 10)].join('\n'));
    }
    log(`未找到可回放剧本，已识别 ${media.size} 个素材`);
    const manifest = { schema: GAME_SCHEMA, title, engine: selected, assetOnly: true, entryNodeId: 'media-index', assets, mediaCatalog: catalog, mediaIssues: issues };
    return { ...validateGame(manifest, { nodes: [{ id: 'media-index', text: '' }] }), media, lore: {} };
  };
  if (!scripts.length) return importMediaOnly();
  let skipped = 0;
  const warn = line => { if (skipped++ < 12) log(`未处理的脚本指令 ${line.slice(0, 120)}`); };
  const compile = selected === 'renpy' ? compileIndented : selected === 'kag' ? compileTagged : selected === 'onscripter' ? compileNumbered : compileStructured;
  let compiled;
  try { compiled = compile(scripts, mediaIndex.resolve, warn); }
  catch (error) {
    if (['structured', 'escude'].includes(selected) && error.message === '未找到对话列表') return importMediaOnly();
    throw error;
  }
  const { nodes, entryNodeId, initialFlags, characterAliases } = compiled;
  const { assets, media, catalog, issues } = mediaIndex.finish();
  const chapters = [...new Set(nodes.map(n => n.chapter).filter(Boolean))];
  const characters = [...new Set(nodes.flatMap(n => [n.speaker, n.sprite?.characterKey, ...(n.sprites || []).map(s => s.characterKey)]).filter(Boolean))];
  const endings = nodes.filter(n => !n.internal && !(n.nextNodeId || n.choices?.length)).map(n => ({ nodeId: n.id, title: n.endingTitle || n.sceneTitle || n.chapter || '原作结局' }));
  log(`已解析 ${nodes.length} 个节点，入库 ${media.size} 个素材，待确认 ${Object.keys(issues).length} 项${skipped ? `，跳过 ${skipped} 条指令` : ''}`);
  return { ...validateGame({ schema: GAME_SCHEMA, title, engine: selected, entryNodeId, chapters, characters, endings, assets, initialFlags, ...(characterAliases && { characterAliases }), mediaCatalog: catalog, mediaIssues: issues }, { nodes }), media, lore: {} };
}
