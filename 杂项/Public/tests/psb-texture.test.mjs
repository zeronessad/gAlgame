import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeDds } from '../src/portrait-texture.js';
import { decodePsbPixels, decodePsbTexture } from '../src/psb-texture.js';

const a = [50, 10, 20, 255], b = [13, 45, 67, 0], c = [100, 110, 120, 128];
const texture = (width, bytes, fields) => ({
  width, height: 1, type: 'RGBA8', pixel: Uint8Array.from(bytes), ...fields
});

test('platform byte order and explicit BGRA preserve alpha and original bytes', () => {
  const atlas = texture(2, [...a, ...c]);
  const expected = [20, 10, 50, 255, 120, 110, 100, 128];
  for (const spec of ['win', 'KrKr']) assert.deepEqual([...decodePsbPixels(atlas, spec)], expected);
  for (const spec of ['common', 'ems']) assert.deepEqual([...decodePsbPixels(atlas, spec)], [...a, ...c]);
  assert.deepEqual([...decodePsbPixels({ ...atlas, type: 'BGRA8' }, 'common')], expected);
  assert.deepEqual([...atlas.pixel], [...a, ...c]);
});

test('RL literals and repeated pixels span rows with no row padding', () => {
  const icon = texture(3, [1, ...a, ...b, 128, ...c, 0, ...b], { compress: 'RL', height: 2 });
  assert.deepEqual([...decodePsbPixels(icon, 'common')], [...a, ...b, ...c, ...c, ...c, ...b]);
  const max = texture(258, [255, ...a, 127, ...Array(128).fill(c).flat()], { compress: 'rl' });
  assert.deepEqual([...decodePsbPixels(max)], [...Array(130).fill(a), ...Array(128).fill(c)].flat());
});

test('rejects oversized images, unknown formats, invalid lengths and truncated RL packets', () => {
  for (const fields of [{ width: -1 }, { height: 1.1 }, { width: 8193 }, { width: 8192, height: 8192 },
    { type: 'RGBA8_SW' }, { type: 'DXT5' }, { compress: 'LZ' }, { width: 2 }, { pixel: null }]) {
    assert.throws(() => decodePsbPixels(texture(1, a, fields)), /PSB/);
  }
  for (const bytes of [[128, 0], [129, ...a], [1, ...a], [0, ...a], [128, ...a, 0, ...a]]) {
    assert.throws(() => decodePsbPixels(texture(3, bytes, { compress: 'RL' })), /RL/);
  }
});

test('raw data reaches the bitmap API even when its first pixel resembles JPEG', async t => {
  const first = [255, 216, 255, 255];
  t.after(() => { delete globalThis.ImageData; delete globalThis.createImageBitmap; });
  globalThis.ImageData = class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  };
  globalThis.createImageBitmap = image => image;
  const image = await decodePsbTexture(texture(1, first), 'common');
  assert.deepEqual([...image.data], first);
  assert.equal(image.width, 1);
});

test('encoded headers are bounded before handing bytes to a mocked browser decoder', async t => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
    0, 0, 0, 2, 0, 0, 0, 3, ...Array(9).fill(0)]);
  const jpeg = Uint8Array.from([255, 216, 255, 224, 0, 3, 1, 255, 194, 0, 8, 8, 0, 3, 0, 2, 1]);
  const seen = [];
  t.after(() => { delete globalThis.createImageBitmap; });
  globalThis.createImageBitmap = blob => {
    seen.push(blob.type);
    return { width: 2, height: 3 };
  };
  for (const data of [png, jpeg]) {
    await assert.rejects(decodePsbTexture(data, 'win', { maxPixels: 5 }), /尺寸/);
    await assert.rejects(decodePsbTexture(data.subarray(0, 9)), /头无效/);
    assert.equal((await decodePsbTexture({ pixel: data })).height, 3);
  }
  assert.deepEqual(seen, ['image/png', 'image/jpeg']);
});

test('linear PSB 8/16-bit textures retain grayscale, alpha and platform channel order',()=>{
  const read=(type,pixel,spec='common')=>[...decodePsbPixels(texture(1,pixel,{type}),spec)];
  assert.deepEqual(read('A8',[231]),[255,255,255,231]);
  assert.deepEqual(read('L8',[76]),[76,76,76,255]);
  assert.deepEqual(read('GA8',[12,120]),[12,12,12,120]);
  assert.deepEqual(read('A8L8',[56,201]),[56,56,56,201]);
  assert.deepEqual(read('RGBA5650',[0,248]),[255,0,0,255]);
  assert.deepEqual(read('RGBA4444',[0x34,0x12]),[17,34,51,68]);
  assert.deepEqual(read('RGBA4444',[0x23,0x41],'win'),[17,34,51,68]);
  assert.deepEqual([...decodePsbPixels(texture(3,[128,14,120],{type:'A8L8',compress:'RL'}))],
    Array(3).fill([14,14,14,120]).flat());
});

test('DDS / PSB block compression handles punch-through and interpolated alpha on partial blocks',()=>{
  const colors=[0,248,31,0,228,0,0,0];
  const decode=(type,payload)=>[...decodePsbPixels(texture(4,payload,{type}))];
  assert.deepEqual(decode('DXT1',colors),[255,0,0,255,0,0,255,255,170,0,85,255,85,0,170,255]);
  assert.deepEqual(decode('BC1',[31,0,0,248,228,0,0,0]).slice(12),[0,0,0,0]);
  const alpha=p=>p.filter((_,i)=>i%4===3);
  assert.deepEqual(alpha(decode('DXT3',[0xf0,0x47,0,0,0,0,0,0,...colors])),[0,255,119,68]);
  assert.deepEqual(alpha(decode('DXT5',[0,255,0x88,0x0f,0,0,0,0,...colors])),[0,255,0,255]);
  assert.deepEqual(alpha(decode('BC3',[255,0,0x88,0x06,0,0,0,0,...colors])),[255,0,218,182]);
  assert.throws(()=>decode('DXT3',colors),/大小/);
});

test('DDS legacy RGB, DXT and DX10 data validate dimensions, pitch and array layout',()=>{
  const header=Buffer.alloc(128);
  header.write('DDS ');header.writeUInt32LE(124,4);header.writeUInt32LE(1,12);header.writeUInt32LE(2,16);
  header.writeUInt32LE(32,76);header.writeUInt32LE(4,80);header.write('DXT1',84);
  const colors=Buffer.from([0,248,31,0,228,0,0,0]);
  const redBlue=[255,0,0,255,0,0,255,255];
  assert.deepEqual([...decodeDds(Buffer.concat([header,colors])).pixels],redBlue);
  header.write('DX10',84);
  const dx=Buffer.alloc(20);
  dx[0]=71;dx[4]=3;dx[12]=1;
  assert.deepEqual([...decodeDds(Buffer.concat([header,dx,colors])).pixels],redBlue);
  dx[12]=2;
  assert.throws(()=>decodeDds(Buffer.concat([header,dx,colors])),/二维/);
  header[80]=64; header[88]=24; header[94]=255; header[97]=255; header[100]=255;
  const data=Buffer.concat([header,Buffer.from([0,0,255,255,0,0])]);
  assert.deepEqual([...decodeDds(data).pixels],redBlue);
  data[8]=8;data[20]=16;
  assert.throws(()=>decodeDds(data),/不完整/);
});
