import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

export function localConfig(root) {
  const path = join(root, 'config.json');
  let queue = Promise.resolve();
  async function read() {
    let raw;
    try { raw = await readFile(path, 'utf8'); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      raw = '{"version":1}';
    }
    const config = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (config?.version !== 1) throw Error('config.json 版本无效');
    return { config, revision: createHash('sha256').update(raw).digest('hex') };
  }
  async function apply({ action, revision, config }) {
    const current = await read();
    if (action === 'read') return current;
    if (action !== 'save' || config?.version !== 1) throw Error('配置格式无效');
    if (revision !== current.revision) throw Error('config.json 已更改，请刷新后再保存');
    const tmp = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { flag:'wx', mode:0o600 });
      await rename(tmp, path);
    } finally { await unlink(tmp).catch(()=>{}); }
    return { revision: (await read()).revision };
  }
  return request => {
    const result = queue.then(() => apply(request));
    queue = result.catch(()=>{});
    return result;
  };
}
