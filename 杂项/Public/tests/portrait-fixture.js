// Small self-contained PSB with a red and a blue square, and a transparent border.
// Shared by the Node parser, WebView2 and APK renderer tests. No game data.
function makePortraitSample(noa = false) {
  const width = 64, height = 24;
  const pixel = new Uint8Array(width * height * 4);
  for (let y = 1; y < height - 1; y++) for (let x = 2; x < width - 2; x++) {
    pixel.set(x < 32 ? [242,20,18,255] : [20,22,248,255], (y * width + x) * 4);
  }
  const icon = { red:{left:0,top:0,width:32,height}, blue:{left:32,top:0,width:32,height} };
  const sample = {
    spec:'common', metadata:{base:{chara:'test', motion:'idle'}},
    source:{sheet:{texture:{width,height,type:'RGBA8',pixel},icon}},
    object:{test:{motion:{idle:{fps:8,lastTime:4,loopTime:0,layer:[{frameList:[
      {time:0,type:2,content:{src:'src/sheet/red',coord:[0,0,0]}},
      {time:2,type:2,content:{src:'sheet',icon:'blue',coord:[12,0,0],opa:180}}
    ]}]}}}}
  };
  const u16 = n => [n & 255, n >> 8 & 255];
  const vec = values => [14,...u16(values.length),14,...Array.from(values,v=>u16(v || 0)).flat()];
  const ascii = s => [...new TextEncoder().encode(s)];
  const keys = new Map(), strings = [], offsets = [];
  function value(v) {
    if (v === pixel) return [25,0];
    if (typeof v === 'number') return [6,...u16(v)];
    if (typeof v === 'string') {
      offsets.push(strings.length);
      strings.push(...ascii(v),0);
      return [21,offsets.length - 1];
    }
    const fields = [], starts = [], data = [];
    for (const [name,item] of Object.entries(v)) {
      if (!Array.isArray(v)) {
        if (!keys.has(name)) keys.set(name,keys.size);
        fields.push(keys.get(name));
      }
      starts.push(data.length);
      data.push(...value(item));
    }
    return [...(Array.isArray(v)?[32]:[33,...vec(fields)]),...vec(starts),...data];
  }
  const tree = value(sample), parents = [], bases = [], ends = [];
  let row = 0;
  for (const key of keys.keys()) {
    let node = 0;
    for (const b of [...ascii(key),0]) {
      if (bases[node] === undefined) { bases[node] = row; row += 128; }
      const child = bases[node] + b;
      parents[child] = node;
      node = child;
    }
    ends.push(node);
  }
  const sections = [[12,vec(bases)],[0,vec(parents)],[0,vec(ends)],[36,tree],
    [16,vec(offsets)],[20,strings],[24,vec([0])],[28,vec([pixel.length])],[32,pixel]];
  const psb = new Uint8Array(40 + sections.reduce((sum,[,arr])=>sum+arr.length,0));
  const header = new DataView(psb.buffer);
  psb.set([80,83,66,0,2,0,0,0,40]);
  let p = 40;
  for (const [offset,arr] of sections) {
    if (offset) header.setUint32(offset,p,true);
    psb.set(arr,p); p+=arr.length;
  }
  if (!noa) return psb;
  const name = ascii('test.psb\0'), size = 44 + name.length;
  const file = new Uint8Array(80 + size + 16 + psb.length), v = new DataView(file.buffer);
  file.set(ascii('Entis\x1a'));
  file.set(ascii('ERISA-Archive file'),16);
  v.setUint32(8,0x02000400,true);
  v.setUint32(56,file.length-64,true);
  file.set(ascii('DirEntry'),64);
  v.setUint32(72,size,true);
  v.setUint32(80,1,true);
  v.setUint32(84,psb.length,true);
  v.setUint32(100,16+size,true);
  v.setUint32(120,name.length,true);
  file.set(name,124);
  file.set(ascii('filedata'),80+size);
  v.setUint32(88+size,psb.length,true);
  file.set(psb,96+size);
  return file;
}
globalThis.makePortraitSample = makePortraitSample;
