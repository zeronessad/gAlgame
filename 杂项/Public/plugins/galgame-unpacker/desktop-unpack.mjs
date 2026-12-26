import { rootOffset, garbro, unpacked } from '../../src/host-paths.js';
import { execFile } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { importGame, psbGuide, psbPath } from './unpacker.js';
import { inspectNoa, unpackNoa } from './noa.js';
import { GAME_MAX_BYTES, packGameZip, mediaType } from '../../src/story-graph.js';
import { isGameMedia } from '../../src/game-media.js';
import { hasBgiMagic, hasXp3Magic, inspectXp3 } from './game-archives.js';
import { maxEscudeScriptBytes, maxEscudeScriptLines, readEscudeScript } from './desktop-escude.mjs';

const runFile = promisify(execFile);
const pluginRoot = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(pluginRoot, '../..');
const archive = /\.(?:arc|int|ast|asb|dat|pak|rpa)$/i;
const resourceArchive = /\.(?:arc|int|ast|asb|dat|pak|rpa|bin|pfs|ypf|pac|npa|cpz|lpk|nsa|sar|ns2|paz|vfs|gxp)$/i;
const imageConversion = /\.(?:bmp|tiff?|tga|dds|tlg|psd|pvr|ktx2?)$/i;
const audioConversion = /\.(?:adx|wma|aiff?|aifc|m4a|aac)$/i;

export async function saveUnpackedZip(title, zipBytes) {
  const safeTitle = String(title || 'UnpackedGame')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 120) || 'UnpackedGame';
  const outDir = path.join(projectRoot, rootOffset, unpacked);
  await mkdir(outDir, { recursive: true });
  const targetPath = path.join(outDir, `${safeTitle}.zip`);
  await writeFile(targetPath, zipBytes);
  return targetPath;
}

export async function listUnpackedZips() {
  const outDir = path.join(projectRoot, rootOffset, unpacked);
  const entries = await readdir(outDir, { withFileTypes: true }).catch(() => []);
  const results = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.zip$/i.test(entry.name)) continue;
    const info = await stat(path.join(outDir, entry.name)).catch(() => null);
    if (info) results.push({ name: entry.name, size: info.size, mtime: info.mtime.toISOString() });
  }
  return results.sort((a, b) => b.mtime.localeCompare(a.mtime));
}

export function resolveUnpackedZipPath(rawName) {
  const name = path.basename(String(rawName || ''));
  if (!name || name !== rawName || !/\.zip$/i.test(name) || name.includes('..')) {
    throw new Error('无效的游戏包文件名');
  }
  const outDir = path.resolve(projectRoot, rootOffset, unpacked);
  const target = path.resolve(outDir, name);
  if (!target.startsWith(outDir + path.sep)) throw new Error('无效的游戏包路径');
  return target;
}

export async function readUnpackedZip(rawName) {
  return readFile(resolveUnpackedZipPath(rawName));
}

export async function renameUnpackedZip(rawName, nextTitle) {
  const source = resolveUnpackedZipPath(rawName);
  const safeBase = String(nextTitle || '')
    .trim()
    .replace(/\.zip$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 120);
  if (!safeBase) throw new Error('请输入有效的新游戏包名称');
  const nextName = `${safeBase}.zip`;
  const target = resolveUnpackedZipPath(nextName);
  if (source === target) return { name: nextName, path: target };
  const exists = await stat(target).then(() => true, () => false);
  if (exists) throw new Error(`已存在同名文件 ${nextName}`);
  await rename(source, target);
  return { name: nextName, path: target };
}

export async function deleteUnpackedZip(rawName) {
  const target = resolveUnpackedZipPath(rawName);
  await unlink(target);
  return { deleted: path.basename(target) };
}
const names = {
  archive: ['arc_unpacker'],
  resources: ['GARbro.Console'],
  images: ['Image.Convert'],
  scripts: ['VNTextPatch'],
  compiled: ['unrpyc', 'unrpyc.py'],
  convert: ['ffmpeg']
};

async function walk(root, { include = () => true, weigh = () => true, signal } = {}) {
  const files = new Map();
  const pending = [''];
  let size = 0;
  while (pending.length) {
    const dir = pending.pop();
    for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
      signal?.throwIfAborted();
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      const absolute = path.join(root, relative);
      if (entry.isDirectory()) pending.push(relative);
      else if (entry.isFile() && include(relative)) {
        if (weigh(relative)) size += (await stat(absolute)).size;
        if (files.size >= 30000 || size > GAME_MAX_BYTES) throw new Error('所选目录的文件数量或体积超过上限');
        files.set(relative, absolute);
      }
    }
  }
  return files;
}

async function resolveTool(key, configured) {
  if (!Object.hasOwn(names, key)) throw new Error('未知桌面工具类型');
  const accepts = value => names[key].some(n => [n.toLowerCase(), n.toLowerCase() + '.exe'].includes(path.basename(value).toLowerCase()));
  const directories = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute);
  if (process.platform === 'win32' && (key === 'resources' || key === 'images')) {
    directories.unshift(path.resolve(projectRoot, rootOffset, garbro));
  }
  const options = configured ? [configured] : directories.flatMap(dir => names[key].map(n => path.join(dir, n + (process.platform === 'win32' && !n.endsWith('.py') ? '.exe' : ''))));
  for (const candidate of options) {
    if (!path.isAbsolute(candidate) || !accepts(candidate)) continue;
    const info = await lstat(candidate).catch(() => null);
    if (info?.isFile()) return candidate;
  }
  return '';
}

export async function listDesktopTools() {
  const entries = await Promise.all(Object.keys(names).map(async key => [key, await resolveTool(key)]));
  return Object.fromEntries(entries);
}

const xp3Path = name => /\.xp3$/i.test(name);
const escudeScriptPath = name => /(?:^|\/)script(?:_sm|_text)?\.db$/i.test(name);

async function unpackEscudeScripts(source, payload, signal) {
  const paths = await walk(source, { include: name => isGameMedia(name) || escudeScriptPath(name), signal });
  const databases = [...paths].filter(([name]) => escudeScriptPath(name));
  if (!databases.length) throw new Error('目录中没有 script.db、script_sm.db 或 script_text.db');
  const priority = { 'script.db': 0, 'script_sm.db': 1, 'script_text.db': 2 };
  const log = ['正在读取导出的脚本文本。按章节和表中顺序回放'];
  const files = new Map();
  const chapters = new Map();
  let lineCount = 0;
  let textSize = 0;
  for (const [name, file] of databases.sort(([a], [b]) => priority[path.basename(a).toLowerCase()] - priority[path.basename(b).toLowerCase()] || a.localeCompare(b))) {
    signal?.throwIfAborted();
    const sections = await readEscudeScript(file);
    for (const [section, lines] of sections) {
      const folder = path.posix.dirname(name);
      const key = folder === '.' ? section : `${folder}/${section}`;
      if (chapters.has(key)) continue;
      lineCount += lines.length;
      textSize += lines.reduce((size, line) => size + Buffer.byteLength(line), 0);
      if (lineCount > maxEscudeScriptLines || textSize > maxEscudeScriptBytes) throw new Error('合并后的脚本文本超过可导入上限');
      chapters.set(key, lines);
    }
    log.push(`已读取 ${name} · ${sections.size} 个文本表`);
  }
  const nodes = [...chapters].flatMap(([chapter, lines]) => lines.map(text => ({ chapter, text })));
  if (!nodes.length) throw new Error('脚本数据库里没有可回放的文本');
  files.set('script.json', new Blob([JSON.stringify({ nodes })]));
  for (const [name, file] of paths) if (isGameMedia(name)) files.set(name, await openAsBlob(file, { type: mediaType(name) }));
  const game = await importGame(files, {
    engine: 'structured', title: String(payload.title || path.basename(source)).slice(0, 200), log: line => log.push(line)
  });
  signal?.throwIfAborted();
  return { bytes: await packGameZip(game), log };
}

async function unpackLocalXp3(source, payload, signal) {
  const preview = payload.preview === true;
  const paths = await walk(source, {
    include: name => xp3Path(name) || (!preview && (isGameMedia(name) || /\.ks$/i.test(name))),
    weigh: name => !xp3Path(name),
    signal
  });
  if (preview) {
    const reports = [];
    for (const [name, file] of paths) {
      signal?.throwIfAborted();
      try { reports.push({ name, ...await inspectXp3(await openAsBlob(file)) }); }
      catch (error) { reports.push({ name, error: error.message }); }
    }
    return { reports };
  }
  const files = new Map();
  const log = [];
  for (const [name, file] of paths) {
    signal?.throwIfAborted();
    files.set(name, await openAsBlob(file, { type: mediaType(name) }));
  }
  const game = await importGame(files, {
    engine: 'kag', encoding: payload.encoding, root: payload.root,
    title: String(payload.title || path.basename(source)).slice(0, 200),
    log: line => log.push(line)
  });
  signal?.throwIfAborted();
  return { bytes: await packGameZip(game), log };
}

// openAsBlob can truncate file sizes to 32 bits on some Node versions.
async function withLocalNoa(file, signal, operation) {
  const handle = await open(file, 'r');
  try {
    return await operation({
      size: (await handle.stat()).size,
      async read(offset, length) {
        const buffer = Buffer.alloc(length);
        let done = 0;
        while (done < length) {
          signal?.throwIfAborted();
          const { bytesRead } = await handle.read(buffer, done, length - done, offset + done);
          if (!bytesRead) throw new Error('NOA 文件读取不完整');
          done += bytesRead;
        }
        return buffer;
      }
    });
  } finally {
    await handle.close();
  }
}

async function unpackLocalNoa(source, payload, signal) {
  const paths = await walk(source, {
    include: name => /\.(?:noa|psb)$/i.test(name),
    weigh: () => false, signal
  });
  if (!paths.size) throw new Error('目录中没有 NOA 归档');
  if (payload.preview === true) {
    const reports = [];
    for (const [name, file] of paths) {
      signal?.throwIfAborted();
      if (psbPath(name)) {
        reports.push({ name, message: psbGuide });
        continue;
      }
      try {
        const entries = await withLocalNoa(file, signal, inspectNoa);
        reports.push({ name, count: entries.length, psbCount: entries.filter(e => psbPath(e.path)).length });
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        reports.push({ name, error: error.message });
      }
    }
    return { reports };
  }
  const log = [];
  const game = await importGame(paths, {
    root: payload.root, encoding: payload.encoding,
    title: String(payload.title || path.basename(source)).slice(0, 200),
    readNoa: (file, options) => withLocalNoa(file, signal, reader => unpackNoa(reader, options)),
    log: line => log.push(line)
  });
  signal?.throwIfAborted();
  return { bytes: await packGameZip(game), log };
}

export async function unpackDesktop(payload, signal, execute = runFile) {
  if (payload.authorized !== true) throw new Error('请确认你有权处理这些文件并授权运行本机工具');
  if (typeof payload.source !== 'string' || !path.isAbsolute(payload.source) || /^[\\/]{2}/.test(payload.source)) throw new Error('请指定本机游戏目录的绝对路径');
  const source = await realpath(payload.source);
  if (!(await stat(source)).isDirectory()) throw new Error('请指定游戏目录');
  if (payload.tool === 'xp3') return unpackLocalXp3(source, payload, signal);
  if (payload.tool === 'noa') return unpackLocalNoa(source, payload, signal);
  if (payload.tool === 'escude-db') return unpackEscudeScripts(source, payload, signal);
  const key = payload.tool;
  const tool = await resolveTool(key, payload.toolPath);
  if (!tool) throw new Error('找不到指定的本机工具');
  const scriptTool = payload.scriptTool || '';
  if (scriptTool && (!['archive', 'resources'].includes(key) || !['scripts', 'compiled'].includes(scriptTool))) throw new Error('无法组合所选桌面工具');
  const second = scriptTool ? await resolveTool(scriptTool, payload.scriptToolPath) : '';
  if (scriptTool && !second) throw new Error('找不到后续脚本工具');
  const imagePath = payload.imageConverterPath || (key === 'resources' ? path.join(path.dirname(tool), 'Image.Convert.exe') : '');
  const imageConverter = key === 'images' ? tool : (imagePath ? await resolveTool('images', imagePath) : '')
    || (key === 'resources' && !payload.imageConverterPath && await resolveTool('images'));
  if (payload.imageConverterPath && !imageConverter) throw new Error('找不到指定的图像转换工具');
  const archiveType = key === 'resources' ? resourceArchive : archive;
  const staging = await mkdtemp(path.join(tmpdir(), 'galgame-unpack-'));
  const input = path.join(staging, 'input');
  const output = path.join(staging, 'output');
  const log = [];
  const run = async (file, args, cwd = staging) => {
    signal?.throwIfAborted();
    try { await execute(file, args, { cwd, windowsHide: true, shell: false, signal, maxBuffer: 1024 * 1024 }); }
    catch (error) {
      if (error.name === 'AbortError') throw error;
      throw new Error(`桌面工具未完成处理（${Number.isInteger(error.code) ? '退出码 ' + error.code : '无法运行'}）`);
    }
  };
  const copy = async (file, target) => {
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(file, target);
  };
  const runScripts = async (kind, file, sourceDir, destination) => {
    if (kind === 'scripts') return run(file, ['extractlocal', sourceDir, destination]);
    const command = file.toLowerCase().endsWith('.py') ? (process.platform === 'win32' ? 'python.exe' : 'python3') : file;
    return run(command, [...(command === file ? [] : [file]), '-p', '1', sourceDir]);
  };
  try {
    await mkdir(input);
    await mkdir(output);
    const inputs = await walk(source, {
      include: name => isGameMedia(name) || /\.(?:json|rpyc?|ks|ast|asb|spt|scr|txt|tjs|ybn|scn|bin|dat|bmp|tiff?|tga|dds|tlg|adx|wma|aiff?|aifc|aac)$/i.test(name) || archiveType.test(name),
      signal
    });
    for (const [name, file] of inputs) {
      signal?.throwIfAborted();
      await copy(file, path.join(input, name));
    }

    // CLI switches follow the published tools' documentation. No shell or user-supplied flags.
    if (key === 'scripts' || key === 'compiled') {
      await runScripts(key, tool, input, output);
    } else if (key !== 'convert' && key !== 'images') {
      const candidates = await walk(input, { include: name => archiveType.test(name), signal });
      const entries = [];
      for (const [name, file] of candidates) {
        const header = new Uint8Array(await (await openAsBlob(file)).slice(0, 11).arrayBuffer());
        if (hasXp3Magic(header) || (header[0] === 77 && header[1] === 90)) {
          log.push(`跳过 ${name} · XP3 请使用内置解包，亦不执行游戏程序`);
          continue;
        }
        entries.push(name);
      }
      if (!entries.length) throw new Error('目录中没有可由此工具处理的归档');
      for (const [i, name] of entries.entries()) {
        const folder = path.join(output, String(i));
        await mkdir(folder);
        const file = path.join(input, name);
        if (key === 'archive') await run(tool, [file, `--out=${folder}`], folder);
        else {
          await run(tool, ['-x', file], folder);
          if (!(await walk(folder, { signal })).size) log.push(`未提取到文件 ${name}`);
        }
      }
    }
    const textOutput = path.join(staging, 'text');
    await mkdir(textOutput);
    if (second) await runScripts(scriptTool, second, output, textOutput);
    log.push('本机工具处理完成，正在索引脚本和素材');
    const extracted = await walk(output, { signal });
    const paths = new Map([...(await walk(input, { signal })), ...extracted, ...(await walk(textOutput, { signal }))]);
    const converter = key === 'convert' ? tool : await resolveTool('convert', payload.converterPath);
    if (payload.converterPath && !converter) throw new Error('找不到指定的音画转换工具');
    const files = new Map();
    const convertedPaths = new Map();
    const rawPaths = new Set();
    const convertedDir = path.join(staging, 'converted');
    if (imageConverter || converter) await mkdir(convertedDir);
    const convertImage = async (location, folder) => {
      await run(imageConverter, ['-t', 'png', location], folder);
      return path.join(folder, path.parse(location).name + '.png');
    };
    let conversionIndex = 0;
    for (const [name, location] of paths) {
      signal?.throwIfAborted();
      const isImage = imageConversion.test(name);
      const useImageTool = isImage && imageConverter;
      if (useImageTool || (converter && (isImage || audioConversion.test(name)))) {
        const ext = isImage ? 'png' : 'wav';
        const folder = path.join(convertedDir, String(conversionIndex++));
        await mkdir(folder);
        try {
          let target;
          if (useImageTool) {
            try {
              const candidate = await convertImage(location, folder);
              if (!(await stat(candidate)).size) throw new Error('转换输出为空');
              target = candidate;
            } catch (error) {
              if (error.name === 'AbortError' || !converter) throw error;
            }
          }
          if (!target) {
            target = path.join(folder, `result.${ext}`);
            await run(converter, ['-nostdin', '-y', '-i', location, target]);
          }
          const converted = name.replace(/\.[^.]+$/, '.' + ext);
          let outputName = converted;
          while (paths.has(outputName) || files.has(outputName)) outputName = `converted/${outputName}`;
          files.set(outputName, await openAsBlob(target, { type: mediaType(outputName) }));
          convertedPaths.set(name, outputName);
          continue;
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          if (log.length < 15) log.push(`素材转换失败 ${path.basename(name)}`);
        }
      }
      if (isGameMedia(name) || /\.(?:json|rpy|ks)$/i.test(name) || /(?:^|\/)0\.txt$/i.test(name)) {
        files.set(name, await openAsBlob(location, { type: mediaType(name) }));
      }
    }
    const game = await importGame(files, { engine: payload.engine, encoding: payload.encoding, root: payload.root, convertedPaths, rawPaths, title: String(payload.title || path.basename(source)).slice(0, 200), log: line => log.push(line) });
    const bytes = await packGameZip(game);
    const savedPath = payload.saveToDisk ? await saveUnpackedZip(game.manifest.title, bytes) : '';
    return { bytes, log, ...(savedPath ? { savedPath } : {}) };
  } finally {
    const target = path.resolve(staging);
    if (path.dirname(target) === path.resolve(tmpdir()) && path.basename(target).startsWith('galgame-unpack-')) await rm(target, { recursive: true, force: true });
  }
}

function sanitizeUploadPath(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length || parts.some(part => part === '.' || part === '..' || /^[a-zA-Z]:/.test(part))) {
    throw new Error('上传文件路径无效');
  }
  return parts.join('/');
}

export async function unpackAutoFiles(payload, signal, execute = runFile) {
  const uploaded = Array.isArray(payload?.files) ? payload.files : [];
  if (!uploaded.length) throw new Error('请先选择要解包的文件');
  if (uploaded.every(item => psbPath(item.path || item.name))) throw new Error(psbGuide);
  if (uploaded.some(item => /\.(?:noa|psb)$/i.test(item.path || item.name))) {
    throw new Error('请在解包器中直接选择 NOA 文件，使用本地分段读取。' + psbGuide);
  }
  const staging = await mkdtemp(path.join(tmpdir(), 'galgame-unpack-'));
  const input = path.join(staging, 'input');
  const output = path.join(staging, 'output');
  const log = [];
  const runQuiet = async (file, args, cwd = staging) => {
    signal?.throwIfAborted();
    await execute(file, args, { cwd, windowsHide: true, shell: false, signal, maxBuffer: 1024 * 1024 });
  };
  try {
    await mkdir(input, { recursive: true });
    await mkdir(output, { recursive: true });
    let totalUploadedBytes = 0;
    for (const item of uploaded) {
      signal?.throwIfAborted();
      const rel = sanitizeUploadPath(item.path || item.name);
      const buf = Buffer.from(String(item.base64 || ''), 'base64');
      totalUploadedBytes += buf.length;
      if (totalUploadedBytes > GAME_MAX_BYTES) throw new Error('所选文件体积超过处理上限');
      const target = path.join(input, rel);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buf);
    }

    const inputPaths = await walk(input, { signal });
    const files = new Map();
    const convertedPaths = new Map();
    const rawPaths = new Set();

    // 1. Automatic SQLite script.db / script_sm.db / script_text.db extraction
    const databases = [...inputPaths].filter(([name]) => escudeScriptPath(name));
    let hasStructuredDb = false;
    if (databases.length) {
      const priority = { 'script.db': 0, 'script_sm.db': 1, 'script_text.db': 2 };
      const chapters = new Map();
      let lineCount = 0;
      let textSize = 0;
      for (const [name, file] of databases.sort(([a], [b]) => (priority[path.basename(a).toLowerCase()] ?? 9) - (priority[path.basename(b).toLowerCase()] ?? 9) || a.localeCompare(b))) {
        signal?.throwIfAborted();
        const sections = await readEscudeScript(file);
        for (const [section, lines] of sections) {
          const folder = path.posix.dirname(name);
          const key = folder === '.' ? section : `${folder}/${section}`;
          if (chapters.has(key)) continue;
          lineCount += lines.length;
          textSize += lines.reduce((size, line) => size + Buffer.byteLength(line), 0);
          if (lineCount > maxEscudeScriptLines || textSize > maxEscudeScriptBytes) throw new Error('合并后的脚本文本超过可导入上限');
          chapters.set(key, lines);
        }
        log.push(`已自动解析脚本数据库 ${name} · ${sections.size} 个文本表`);
      }
      const nodes = [...chapters].flatMap(([chapter, lines]) => lines.map(text => ({ chapter, text })));
      if (nodes.length) {
        files.set('script.json', new Blob([JSON.stringify({ nodes })], { type: 'application/json' }));
        hasStructuredDb = true;
      }
    }

    // 2. Automatic complex archive extraction via built-in GARbro.Console (when available & no password override needed)
    const garbroTool = await resolveTool('resources');
    const imageConverter = (garbroTool ? await resolveTool('images', path.join(path.dirname(garbroTool), 'Image.Convert.exe')) : '') || await resolveTool('images');
    const converter = await resolveTool('convert');
    const extractedArchives = new Set();
    const garbroCandidateRe = /\.(?:arc|int|ast|asb|dat|pak|pfs|ypf|pac|npa|cpz|lpk|paz|vfs|gxp)$/i;

    if (garbroTool && !payload.password) {
      let archiveIdx = 0;
      for (const [name, file] of inputPaths) {
        if (!garbroCandidateRe.test(name)) continue;
        const header = new Uint8Array(await (await openAsBlob(file)).slice(0, 16).arrayBuffer());
        if (hasXp3Magic(header) || hasBgiMagic(header) || (header[0] === 77 && header[1] === 90)) continue;
        const folder = path.join(output, String(archiveIdx++));
        await mkdir(folder, { recursive: true });
        try {
          await runQuiet(garbroTool, ['-x', file], folder);
          const extractedFiles = await walk(folder, { signal });
          const hasUsefulFiles = [...extractedFiles.keys()].some(
            n => isGameMedia(n) || imageConversion.test(n) || audioConversion.test(n) || /\.(?:json|rpy|ks|txt|001|bin)$/i.test(n)
          );
          if (hasUsefulFiles) {
            extractedArchives.add(name);
            log.push(`已后台解包归档 ${name}（提取 ${extractedFiles.size} 个文件）`);
          } else {
            await rm(folder, { recursive: true, force: true });
          }
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          await rm(folder, { recursive: true, force: true }).catch(() => {});
        }
      }
    }

    const extracted = await walk(output, { signal });
    const combinedPaths = new Map();
    for (const [name, loc] of inputPaths) {
      if (extractedArchives.has(name) || escudeScriptPath(name)) continue;
      combinedPaths.set(name, loc);
    }
    for (const [name, loc] of extracted) {
      combinedPaths.set(name, loc);
    }

    // 3. Automatic special image / audio conversion
    const convertedDir = path.join(staging, 'converted');
    if (imageConverter || converter) await mkdir(convertedDir, { recursive: true });
    let conversionIndex = 0;
    for (const [name, location] of combinedPaths) {
      signal?.throwIfAborted();
      const isImage = imageConversion.test(name);
      const useImageTool = isImage && imageConverter;
      if (useImageTool || (converter && (isImage || audioConversion.test(name)))) {
        const ext = isImage ? 'png' : 'wav';
        const folder = path.join(convertedDir, String(conversionIndex++));
        await mkdir(folder, { recursive: true });
        try {
          let target;
          if (useImageTool) {
            try {
              await runQuiet(imageConverter, ['-t', 'png', location], folder);
              const candidate = path.join(folder, path.parse(location).name + '.png');
              if ((await stat(candidate)).size > 0) target = candidate;
            } catch (error) {
              if (error.name === 'AbortError') throw error;
            }
          }
          if (!target && converter) {
            target = path.join(folder, `result.${ext}`);
            await runQuiet(converter, ['-nostdin', '-y', '-i', location, target]);
          }
          if (target) {
            const converted = name.replace(/\.[^.]+$/, '.' + ext);
            let outputName = converted;
            while (combinedPaths.has(outputName) || files.has(outputName)) outputName = `converted/${outputName}`;
            files.set(outputName, await openAsBlob(target, { type: mediaType(outputName) }));
            convertedPaths.set(name, outputName);
            continue;
          }
        } catch (error) {
          if (error.name === 'AbortError') throw error;
        }
      }
      if (isGameMedia(name) || /\.(?:json|rpy|ks|txt|001|bin)$/i.test(name) || inputPaths.get(name) === location) {
        files.set(name, await openAsBlob(location, { type: mediaType(name) }));
      }
    }

    const title = String(payload.title || path.basename(uploaded[0].path || uploaded[0].name || 'UnpackedGame').replace(/\.[^.]+$/, '')).slice(0, 200);
    const game = await importGame(files, {
      engine: payload.engine && payload.engine !== 'auto' ? payload.engine : (hasStructuredDb ? 'structured' : 'auto'),
      encoding: payload.encoding,
      password: payload.password || '',
      aggressive: true,
      convertedPaths,
      rawPaths,
      title,
      log: line => log.push(line)
    });
    signal?.throwIfAborted();
    const bytes = await packGameZip(game);
    const savedPath = payload.saveToDisk === false ? '' : await saveUnpackedZip(game.manifest.title, bytes);
    return { bytes, log, savedPath };
  } finally {
    const target = path.resolve(staging);
    if (path.dirname(target) === path.resolve(tmpdir()) && path.basename(target).startsWith('galgame-unpack-')) await rm(target, { recursive: true, force: true });
  }
}
