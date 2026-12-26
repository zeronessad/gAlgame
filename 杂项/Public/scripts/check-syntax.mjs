#!/usr/bin/env node
// Parse and link without executing the application, tests or packaging scripts.
// A syntax-only check misses absent modules and stale named imports.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

if (!vm.SourceTextModule) {
  if (process.execArgv.includes('--experimental-vm-modules')) throw new Error('请使用支持 VM 模块的 Node.js 22 或更高版本');
  const child = spawnSync(process.execPath, ['--no-warnings', '--experimental-vm-modules', fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOTS = ['src', 'plugins', 'scripts', 'tests'];
const ROOT_FILES = ['../../PC端/src/server.mjs', '../../PC端/src/service-core.mjs', '../../PC端/src/service-paths.mjs', '../../PC端/src/mcp-server.mjs', '../../PC端/src/local-config.mjs', '../../手机端/mobile/scripts/build-apk.mjs'];
// Vendored Windows tooling under bin/ is not our source.
const SKIP_DIRS = new Set(['node_modules', 'bin', '.git', '.agents']);
const EXT = /\.(?:js|mjs)$/i;

function walk(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), out);
    } else if (entry.isFile() && EXT.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const targets = [];
for (const entry of ROOT_FILES) if (EXT.test(entry)) targets.push(path.join(ROOT, entry));
for (const dir of ROOTS) walk(path.join(ROOT, dir), targets);

const modules = new Map();
const failures = [];
for (const file of targets) {
  try {
    const identifier = pathToFileURL(file).href;
    modules.set(identifier, new vm.SourceTextModule(readFileSync(file, 'utf8'), { identifier }));
  } catch (error) {
    failures.push([path.relative(ROOT, file), error.message]);
  }
}

async function resolve(specifier, from) {
  if (isBuiltin(specifier)) {
    if (!modules.has(specifier)) {
      const names = Object.keys(await import(specifier));
      modules.set(specifier, new vm.SyntheticModule(names, () => {}, { identifier: specifier }));
    }
    return modules.get(specifier);
  }
  const target = modules.get(new URL(specifier, from.identifier).href);
  if (!target) throw new Error(path.relative(ROOT, fileURLToPath(from.identifier)) + ' 找不到模块 ' + specifier);
  return target;
}
if (!failures.length) {
  for (const mod of [...modules.values()]) {
    if (mod.status !== 'unlinked') continue;
    try { await mod.link(resolve); }
    catch (error) {
      failures.push([path.relative(ROOT, fileURLToPath(mod.identifier)), error.message]);
      break;
    }
  }
}

if (failures.length) {
  for (const [file, message] of failures) console.error(file, message);
  process.exit(1);
}
console.log(`语法和静态模块依赖检查通过，共 ${targets.length} 个文件`);
