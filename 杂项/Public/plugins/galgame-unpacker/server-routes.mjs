import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  deleteUnpackedZip, listDesktopTools, listUnpackedZips, renameUnpackedZip,
  resolveUnpackedZipPath, saveUnpackedZip, unpackAutoFiles, unpackDesktop
} from './desktop-unpack.mjs';

export async function handleUnpackApi(req, res, { pathname, urlObj, rawBody, body, json, maxBody, signal }) {
  const isRawZipSave = pathname === '/api/unpack/save-zip' && req.headers['content-type']?.includes('application/zip');
  if (pathname === '/api/unpack/save-zip' && isRawZipSave) {
    const bytes = await rawBody(req, maxBody);
    if (!bytes.length) throw new Error('游戏包内容为空');
    const title = urlObj.searchParams.get('title') || 'UnpackedGame';
    const savedPath = await saveUnpackedZip(title, bytes);
    return json(res, 200, { savedPath });
  }
  const payload = await body(req, maxBody);
  if (pathname === '/api/unpack/tools') return json(res, 200, { tools: await listDesktopTools() });
  if (pathname === '/api/unpack/local-list') return json(res, 200, { files: await listUnpackedZips() });
  if (pathname === '/api/unpack/local-read') {
    const target = resolveUnpackedZipPath(payload.name);
    const info = await stat(target);
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(info.size), 'Cache-Control': 'no-store' });
    createReadStream(target).pipe(res);
    return true;
  }
  if (pathname === '/api/unpack/local-rename') return json(res, 200, await renameUnpackedZip(payload.name, payload.nextName));
  if (pathname === '/api/unpack/local-delete') return json(res, 200, await deleteUnpackedZip(payload.name));
  if (pathname === '/api/unpack/save-zip') {
    const bytes = Buffer.from(String(payload.base64 || ''), 'base64');
    if (!bytes.length) throw new Error('游戏包内容为空');
    const savedPath = await saveUnpackedZip(payload.title || 'UnpackedGame', bytes);
    return json(res, 200, { savedPath });
  }
  if (pathname === '/api/unpack/auto') {
    const { bytes, log, savedPath } = await unpackAutoFiles(payload, signal);
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Cache-Control': 'no-store',
      'X-Import-Log': encodeURIComponent(JSON.stringify(log.slice(0, 12).map(line => line.slice(0, 95)))),
      'X-Saved-Zip-Path': encodeURIComponent(savedPath || '')
    });
    res.end(bytes);
    return true;
  }
  if (pathname === '/api/unpack/game') {
    const { bytes, log, reports, savedPath } = await unpackDesktop({ ...payload, saveToDisk: true }, signal);
    if (reports) return json(res, 200, { reports });
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Cache-Control': 'no-store',
      'X-Import-Log': encodeURIComponent(JSON.stringify(log.slice(0, 10).map(line => line.slice(0, 95)))),
      'X-Saved-Zip-Path': encodeURIComponent(savedPath || '')
    });
    res.end(bytes);
    return true;
  }
  return false;
}
