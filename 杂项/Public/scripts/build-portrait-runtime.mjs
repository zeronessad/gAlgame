// Optional vendor refresh. Normal builds use the checked-in, self-contained ES module.
// Pass a checkout of https://github.com/waifucave/Mochi2D and the path to esbuild 0.28.2.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const revision = 'c9076b1e1454332750061774a80dccf999231264';
if (!process.argv[2]) throw new Error('Provide the Mochi2D source directory at ' + revision);
const cwd = path.resolve(process.argv[2]);
const file = name => readFileSync(path.join(cwd, name), 'utf8').replaceAll('\r\n','\n');
const binary = process.argv[3] ? path.resolve(process.argv[3]) : 'esbuild';
if (createHash('sha256').update(file('package-lock.json')).digest('hex') !==
  'dc81bd6374e1d614fa3da068c8780fa9e61b1394b2d8f75533a144fbf8ddf94b' ||
  execFileSync(binary, ['--version'], {encoding:'utf8'}).trim() !== '0.28.2') throw new Error('Unexpected dependencies');
const entry = 'export {LiveModel} from "./src/lib/live-model.ts"; export {loadModelTextures} from "./src/render/model/load-textures.ts"; export {ModelRuntime} from "./src/runtime/model-runtime.ts"; export {MemoryFileSource} from "./src/core/io/file-source.ts";';
const compiled = execFileSync(binary, ['--bundle', '--minify', '--legal-comments=inline', '--platform=browser',
  '--target=chrome108', '--format=esm', '--loader=ts'], {input:entry, cwd, encoding:'utf8'});
// ModelRenderer.setMask leaves uMask on unit 1 after the previous draw.
// Chromium validates all active samplers even with uMaskMode=0. For unmasked
// draws point it at the existing colour sampler on unit 0. Masked draws
// continue binding their own mask on unit 1. Fail closed if the source changes.
const unmasked = 'e.u("uMaskMode").set1i(0),';
if (compiled.split(unmasked).length !== 2) throw Error('Review renderer mask binding before updating');
const bundle = compiled.replace(unmasked,unmasked+'e.u("uMask").set1i(0),');
if (/\b(?:fetch|eval|import|WebSocket)\s*\(|new Function\s*\(/.test(bundle)) throw new Error('Check runtime dependencies');
const notices = file('THIRD_PARTY_NOTICES.md');
const license = ['Mochi2D 0.24.1 · https://github.com/waifucave/Mochi2D/tree/' + revision,
  file('LICENSE'), notices.slice(notices.indexOf('## fflate'),notices.indexOf('## pngjs')),notices.slice(notices.indexOf('## musl'))].join('\n');
writeFileSync(new URL('../src/mochi2d-runtime.js',import.meta.url),
  '/*!\n' + license.replaceAll('*/','* /') + '\n*/\n' + bundle);
