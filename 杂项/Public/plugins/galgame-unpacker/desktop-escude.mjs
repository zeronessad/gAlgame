import { copyFile, mkdtemp, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const maxDatabaseBytes = 64 * 1024 * 1024;
export const maxEscudeScriptBytes = 16 * 1024 * 1024;
export const maxEscudeScriptLines = 30000;
const maxLineLength = 65536;
const quoteName = name => '"' + name.replaceAll('"', '""') + '"';

// Consume the public editor's exported tables without loading the game's script bytecode.
export async function readEscudeScript(source) {
  if ((await stat(source)).size > maxDatabaseBytes) throw new Error('脚本数据库超过 64 MiB');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch { throw new Error('导入脚本数据库需要包含内置 SQLite 的 Node.js 版本'); }
  const temp = await mkdtemp(path.join(tmpdir(), 'galgame-escude-'));
  const work = path.join(temp, 'source.db');
  let database;
  try {
    await copyFile(source, work);
    database = new DatabaseSync(work, { readOnly: true, allowExtension: false });
    database.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON');
    const tables = database.prepare(`
      SELECT name FROM pragma_table_list
      WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*'
      ORDER BY name COLLATE BINARY LIMIT 5001
    `).all();
    if (tables.length > 5000) throw new Error('脚本数据库包含过多数据表');
    const format = path.basename(source).toLowerCase();
    const sections = new Map();
    let count = 0;
    let bytes = 0;
    for (const { name } of tables) {
      const suffix = format === 'script.db' ? /__(mess|text)$/.exec(name) : null;
      if (format === 'script.db' && !suffix) continue;
      const section = suffix ? name.slice(0, -suffix[0].length) : name;
      if (sections.has(section)) continue;
      const column = suffix?.[1] === 'mess' ? 'Mess' : format === 'script_sm.db' ? 'DataString' : 'Text';
      const columns = database.prepare('SELECT name FROM pragma_table_info(?)').all(name);
      if (!columns.some(item => item.name === column)) continue;
      const lines = [];
      const query = database.prepare(`
        SELECT substr(${quoteName(column)}, 1, ?) AS text FROM ${quoteName(name)}
        WHERE typeof(${quoteName(column)}) = 'text' ORDER BY rowid
      `);
      for (const { text } of query.iterate(maxLineLength + 1)) {
        if (!text.trim()) continue;
        bytes += Buffer.byteLength(text);
        if (++count > maxEscudeScriptLines || bytes > maxEscudeScriptBytes || text.length > maxLineLength) {
          throw new Error('脚本数据库文本超过可导入上限');
        }
        lines.push(text);
      }
      if (lines.length) sections.set(section, lines);
    }
    return sections;
  } finally {
    database?.close();
    await rm(work, { force: true });
    await rmdir(temp);
  }
}
