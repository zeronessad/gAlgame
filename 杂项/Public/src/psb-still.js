// Static PSB imageList / PIMG layout. References:
// https://github.com/UlyssesWu/FreeMote/blob/master/FreeMote.Psb/Textures/TextureCombiner.cs
// https://github.com/UlyssesWu/FreeMote/blob/master/FreeMote.Psb/Types/PimgType.cs
// Share PSB texture decoding and the fixed-coordinate compositor with motion clips.
const check = (ok, why) => { if (!ok) throw Error('PSB 立绘：' + why); };
const list = value => Array.isArray(value) ? value : [];
const hasBytes = value => value instanceof Uint8Array;
const position = n => Number.isFinite(n) ? n : 0;
const opacity = value => Math.min(1, Math.max(0, Number.isFinite(value) ? value / 255 : 1));

function pimgRows(root) {
  const layers = list(root?.layers);
  check(layers.length <= 8192, '图层数量过多。');
  const blobs = new Map();
  for (const [path, bytes] of Object.entries(root || {})) {
    if (!hasBytes(bytes)) continue;
    const match = /^(\d+)(?:\.(\w+))?$/.exec(path);
    if (match) blobs.set(match[1], {bytes, type:match[2]?.toLowerCase()});
  }
  return layers.map((entry, index) => {
    const id = String(entry?.layer_id ?? index);
    return {id, index, entry, file:blobs.get(id)};
  });
}

export function stillClips(root) {
  const clips = [];
  const images = list(root?.imageList);
  check(images.length <= 4096, '图片数量过多。');
  for (let i=0; i<images.length; i++) {
    const item = images[i];
    if (!list(item?.texture).length) continue;
    clips.push({chara:'立绘', name:String(item.label || '图像 ' + (i+1)), base:!clips.length, still:'image', index:i});
  }
  if (!clips.length && list(root?.layers).length) {
    const sources = pimgRows(root).filter(row=>row.file);
    if (sources.length > 1) clips.push({chara:'图层', name:'可见图层合成', base:true, still:'merged'});
    for (const {entry,index,id} of sources) {
      clips.push({chara:'图层', name:String(entry?.name || id), base:!clips.length, still:'layer', index});
    }
  }
  return clips;
}

function plane(texture, part, alpha = 1) {
  check(texture && !texture.pal, '缺少可读图块或使用了未支持的调色板。');
  const width = texture.width ?? texture.truncated_width ?? part.width;
  const height = texture.height ?? texture.truncated_height ?? part.height;
  const image = hasBytes(texture) ? {pixel:texture,width,height}
    : (width === texture.width && height === texture.height ? texture : {...texture,width,height});
  return {texture:image, left:0, top:0, w:part.width ?? width, h:part.height ?? height, ox:0, oy:0,
    x:position(part.left), y:position(part.top), a:1, b:0, c:0, d:1, resolution:1, alpha};
}

export function compileStill(root, clip) {
  const draw = [];
  let area = root;
  if (clip.still === 'image') {
    area = root.imageList?.[clip.index];
    const parts = list(area?.texture);
    check(parts.length > 0 && parts.length <= 8192, '图像为空或分块过多。');
    for (const tile of parts) draw.push(plane(tile?.image ?? tile, tile));
  } else {
    const rows = pimgRows(root);
    const groups = new Map(rows.map(row => [row.id, row.entry]));
    for (const {index,entry,file} of rows) {
      if (!file || (clip.still === 'layer' && index !== clip.index)) continue;
      let alpha = 1;
      if (clip.still === 'merged') {
        let parent = entry;
        for (let level=0; parent; level++) {
          check(level < 64, '图层组嵌套过深或循环引用。');
          if (parent.visible != null && !parent.visible) { alpha = 0; break; }
          alpha *= opacity(parent.opacity);
          if (parent.group_layer_id == null || Number(parent.group_layer_id) < 0) break;
          parent = groups.get(String(parent.group_layer_id));
        }
        if (!alpha) continue;
      }
      check(file.type !== 'tlg', '未支持 TLG 图层，请改用 PNG 合成图。');
      draw.push(plane(file.bytes, entry, alpha));
    }
  }
  check(draw.length, '没有可见图层，请单独选择图层。');
  const bounds = area.width > 0 && area.height > 0 ? {left:0,top:0,right:area.width,bottom:area.height} : null;
  return {duration:1,fps:1,bounds,at:()=>draw};
}
