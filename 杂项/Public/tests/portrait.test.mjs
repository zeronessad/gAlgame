import test from 'node:test';
import assert from 'node:assert/strict';
import './portrait-fixture.js';
import { readPsb } from '../src/psb-reader.js';
import { deflateSync } from 'node:zlib';
import { portraitFiles, readPortraitModel } from '../src/psb-import.js';
import { motionClips, compileMotion } from '../src/psb-motion.js';
import { sampleTimes } from '../src/psb-render.js';
import { decodePsd, decodeTga, decodePhotoshop } from '../src/portrait-raster.js';
import { livePortraitFiles, archiveLivePortrait, loadArchivedPortrait } from '../src/live-portrait.js';
import { createZip } from '../src/zip.js';
import { importStoryFiles } from '../src/story-import.js';

test('loose and archived PSB discover the same timeline without reading entire archive', async () => {
  for (const archive of [true,false]) {
    const file = new File([makePortraitSample(archive)], archive ? 'psb.noa' : 'test.psb');
    file.arrayBuffer = () => { throw Error('expected slices only'); };
    const {files} = await portraitFiles(file);
    const {offset,size} = files[0];
    const {root} = await readPsb(await file.slice(offset,offset+size).arrayBuffer());
    const clips = motionClips(root);
    assert.deepEqual(clips,[{chara:'test',name:'idle',base:true}]);
    const motion = compileMotion(root, clips[0]);
    assert.equal(motion.duration,4);
    const red = motion.at(0)[0], blue = motion.at(2)[0];
    assert.equal(red.texture,blue.texture);
    assert.deepEqual([red.left,red.x,blue.left,blue.x,blue.alpha],[0,0,32,12,180/255]);
  }
});

test('short motions retain their final key and parent duration can trim child clips',async()=>{
  const {root}=await readPsb(makePortraitSample());
  const clips=root.object.test.motion;
  clips.idle.lastTime=1;
  clips.idle.fps=60;
  const keys=clips.idle.layer[0].frameList;
  keys[1].time=1;
  const track=compileMotion(root,{chara:'test',name:'idle'});
  assert.equal(track.duration,2);
  assert.deepEqual(sampleTimes(track).map(t=>track.at(t)[0].left),[0,32]);
  clips.outer={lastTime:1,layer:[{frameList:[{time:0,type:2,content:{src:'motion/test/idle'}}]}]};
  const outer=compileMotion(root,{chara:'test',name:'outer'});
  assert.deepEqual(sampleTimes(outer),[0]);
  assert.equal(sampleTimes({fps:60,duration:6000}).length,180);
});

test('PSB rejects protected and missing model data, and supports cancellable directory reads', async () => {
  const bytes = makePortraitSample(true);
  bytes[bytes.length-makePortraitSample().length+6] = 1;
  const file = new File([bytes], 'psb.noa');
  await assert.rejects(portraitFiles(file), /加密标记/);
  await assert.rejects(portraitFiles(file, AbortSignal.abort()), {name:'AbortError'});
  assert.throws(()=>motionClips({source:{}}), /没有可用/);
});

test('PSB nested transforms, z ordering, tween opacity, flip, hidden layers and cycle guard', async () => {
  const {root} = await readPsb(makePortraitSample());
  const {motion} = root.object.test;
  const key = (time,content,type=2) => ({time,type,content});
  motion.test = {lastTime:4,layer:[
    {frameList:[key(0,{src:'motion/test/idle',coord:[4,2,1],zx:2,fx:1,opa:255},3),
      key(2,{src:'motion/test/idle',coord:[6,4,1],zx:2,fx:1,opa:1})]},
    {frameList:[key(0,{src:'src/sheet/blue',coord:[0,0,-2]})]},
    {visible:0,frameList:[key(0,{src:'src/sheet/red'})]}
  ]};
  const [front, child] = compileMotion(root,{chara:'test',name:'test'}).at(1);
  assert.equal(front.z,-2);
  assert.deepEqual([child.x,child.y,child.alpha,child.a],[5,3,128/255,-2]);
  assert.equal(compileMotion(root,{chara:'test',name:'test'}).at(2)[1].x, -18);
  motion.test.layer[0].frameList[0].content.src = 'motion/test/test';
  assert.throws(()=>compileMotion(root,{chara:'test',name:'test'}), /循环引用/);
});

test('TGA reads bottom-up BGRA, mirrored RLE and rejects a truncated packet',()=>{
  const buf = Buffer.alloc(18);
  buf[2]=2;buf[12]=1;buf[14]=2;buf[16]=32;buf[17]=8;
  const {pixels} = decodeTga(Buffer.concat([buf,Buffer.from([1,2,3,4,5,6,7,8])]));
  assert.deepEqual([...pixels],[7,6,5,8,3,2,1,4]);
  buf[2]=10;buf[12]=2;buf[14]=1;buf[17]=56;
  const encoded = Buffer.concat([buf,Buffer.from([129,4,3,2,1])]);
  assert.deepEqual([...decodeTga(encoded).pixels],[2,3,4,1,2,3,4,1]);
  assert.throws(()=>decodeTga(encoded.subarray(0,encoded.length-1)),/不完整/);
});

test('PSD reads composite RGB with transparency and validates each PackBits row',()=>{
  const header = Buffer.alloc(46);
  header.write('8BPS');header.writeUInt16BE(1,4);header.writeUInt16BE(4,12);
  header.writeUInt32BE(1,14);header.writeUInt32BE(2,18);header.writeUInt16BE(8,22);header.writeUInt16BE(3,24);
  header.writeUInt32BE(6,34);header.writeUInt32BE(2,38);header.writeInt16BE(-1,42);
  const raw=Buffer.concat([header,Buffer.from([10,255,20,127,30,127,255,128])]);
  assert.deepEqual([...decodePsd(raw).pixels],[10,20,30,255,255,0,0,128]);
  header.writeUInt16BE(1,44);
  const rle=Buffer.concat([header,Buffer.from([0,2,0,2,0,2,0,2,255,5,255,8,255,50,255,255])]);
  assert.deepEqual([...decodePsd(rle).pixels],[5,8,50,255,5,8,50,255]);
  rle[54]=253;
  assert.throws(()=>decodePsd(rle),/不完整/);
});

const moc=new Uint8Array(64);moc.set([77,79,67,51,4]);
const localModel = refs => new File([JSON.stringify({Version:3,FileReferences:{Moc:'sample.moc3',Textures:['x/t.png'],...refs}})],'sample.model3.json');
const files=[new File([moc],'sample.moc3'),new File(['test'],'t.png')];

test('Live2D file selection resolves flat texture names, detects missing/unsafe references',async()=>{
  const first = async refs => (await livePortraitFiles([localModel(refs),...files])).files[0].load();
  const result = await first({Motions:{Idle:[{File:'absent.motion3.json'}]}});
  assert.equal(result.missing,1);
  assert.equal(result.clips.at(-1).name,'自然待机');
  assert.ok(result.live.data.has('t.png'));
  await assert.rejects(first({Textures:['https://invalid.local/t.png']}),/包内文件/);
  await assert.rejects(first({Moc:'../sample.moc3'}),/超出/);
  await assert.rejects(first({Textures:['x/not-here.png']}),/not-here/);
  await assert.rejects(livePortraitFiles([files[0]]),/贴图/);
});

test('Live2D ZIP detection is opt-in, preserves root-relative references and ignores unrelated files',async()=>{
  const zip=new File([await createZip({
    'demo/sample.model3.json':await localModel({}).text(),
    'demo/sample.moc3':moc, 'demo/x/t.png':new Uint8Array([1,2]),'other.js':'untrusted'
  })],'model.zip');
  assert.equal((await importStoryFiles([zip],{detectPortrait:true})).type,'portrait');
  const {live} = await (await livePortraitFiles([zip])).files[0].load();
  assert.equal(live.data.size,3);
  const refs=JSON.parse(new TextDecoder().decode(live.data.get(live.path))).FileReferences;
  assert.equal(refs.Moc,'demo/sample.moc3');
  assert.equal(refs.Textures[0],'demo/x/t.png');
  assert.ok(!live.path.includes('/'));
});

test('Photoshop PSB is identified by signature and reads 64-bit sections, four-byte RLE lengths and ZIP predictor',async()=>{
  const header = Buffer.alloc(46);
  header.write('8BPS');header.writeUInt16BE(2,4);header.writeUInt16BE(3,12);
  header.writeUInt32BE(1,14);header.writeUInt32BE(2,18);
  header.writeUInt16BE(8,22);header.writeUInt16BE(3,24);
  const expected=[255,0,7,255,0,254,7,255];
  const data=Buffer.from([255,0,0,254,7,7]);
  const rle=Buffer.from([0,0,0,3,0,0,0,3,0,0,0,2,1,255,0,1,0,254,255,7]);
  for (const [method,bytes] of [data,rle,deflateSync(data),deflateSync(Buffer.from([255,1,0,254,7,0]))].entries()) {
    header.writeUInt16BE(method,42);
    const contents=Buffer.concat([header.subarray(0,44),bytes]);
    const file=new File([contents],'large.psb');
    const {files}=await portraitFiles(file);
    assert.ok(files[0].photoshop);
    const root=await readPortraitModel(await file.arrayBuffer(),files[0]);
    const track=compileMotion(root,motionClips(root)[0]);
    assert.deepEqual([...track.at(0)[0].texture.pixel],expected);
    assert.deepEqual(track.bounds,{left:0,top:0,right:2,bottom:1});
  }
  header[34]=1;
  await assert.rejects(decodePhotoshop(header),/不完整/);
});

test('static imageList keeps transparent margins and tile offsets, PIMG honors group visibility',()=>{
  const image={pixel:Uint8Array.of(218,21,20,255),width:1,height:1};
  const tiles={imageList:[{width:12,height:13,label:'静帧',texture:[{left:4,top:7,image},{left:5,top:8,image}]}]};
  const [choice]=motionClips(tiles);
  assert.equal(choice.name,'静帧');
  const track=compileMotion(tiles,choice);
  assert.deepEqual(track.at(0).map(p=>[p.x,p.y]),[[4,7],[5,8]]);
  assert.deepEqual(track.bounds,{left:0,top:0,right:12,bottom:13});
  const still={width:40,height:50,layers:[
    {layer_id:9,visible:0},{layer_id:1,group_layer_id:9,width:1,height:1},
    {layer_id:2,opacity:192,width:1,height:1,left:5,top:3}
  ],'1.raw':image.pixel,'2.raw':image.pixel};
  const choices=motionClips(still);
  assert.equal(choices.length,3);
  const merged=compileMotion(still,choices[0]).at(0);
  assert.equal(merged.length,1);
  assert.deepEqual([merged[0].x,merged[0].y,merged[0].alpha],[5,3,192/255]);
  assert.equal(compileMotion(still,choices[1]).at(0).length,1);
  still.layers[0]={layer_id:9,group_layer_id:9,visible:1};
  assert.throws(()=>compileMotion(still,choices[0]),/循环引用/);
});

test('single-model tracking archives discover loose toggles and survive a local round trip',async()=>{
  const entries={'demo/sample.model3.json':await localModel({}).text(),
    'demo/sample.moc3':moc, 'demo/x/t.png':new Uint8Array([1,2]),
    'demo/expressions/Happy.exp3.json':'{}','demo/act/Bow.motion3.json':'{}',
    'demo/drop.txt':'ignore me', 'outside/other.exp3.json':'{}'};
  const load=async data=>(await livePortraitFiles([new File([await createZip(data)],'role.zip')])).files[0].load();
  const sample=await load(entries);
  assert.deepEqual(sample.clips.map(c=>c.name),['Bow','Happy','自然待机']);
  assert.equal(sample.live.data.has('outside/other.exp3.json'),false);
  const archive=await archiveLivePortrait(sample.live);
  const unpack=await loadArchivedPortrait(archive);
  assert.deepEqual(unpack.clips,sample.clips);
  assert.deepEqual(unpack.live.data,sample.live.data);
  await assert.rejects(loadArchivedPortrait(archive,AbortSignal.abort()),{name:'AbortError'});
  const multi=await load({...entries,'other/another.moc3':moc});
  assert.equal(multi.clips.length,1);
});

test('bare moc3 plus atlases can be assigned, but one set of textures cannot be guessed for two actors',async()=>{
  const raw=await livePortraitFiles([...files,new File(['{}'],'Angry.exp3.json')]);
  assert.ok(raw.hint.includes('清单'));
  const sample=await raw.files[0].load();
  assert.deepEqual(sample.clips.map(c=>c.name),['自然待机','Angry']);
  assert.deepEqual((await loadArchivedPortrait(await archiveLivePortrait(sample.live))).clips,sample.clips);
  await assert.rejects(livePortraitFiles([...files,new File([moc],'other.moc3')]),/一起选择/);
});
