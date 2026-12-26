// Linear BC1 / BC2 / BC3 blocks, also used by PSB and DDS.
// https://learn.microsoft.com/windows/win32/direct3d10/d3d10-graphics-programming-guide-resources-block-compression
const check = (ok, why) => { if (!ok) throw Error(why); };
export function read565(value, out, offset) {
  const red = value >>> 11, green = value >>> 5 & 63, blue = value & 31;
  out[offset] = (red << 3) | (red >>> 2);
  out[offset+1] = (green << 2) | (green >>> 4);
  out[offset+2] = (blue << 3) | (blue >>> 2);
  out[offset+3] = 255;
}

export function decodeBc(data, width, height, mode) {
  const stride = mode === 1 ? 8 : 16;
  check([1,2,3].includes(mode) && Number.isInteger(width) && Number.isInteger(height)
    && width>0 && height>0 && width*height<=16777216
    && data.length === Math.ceil(width/4)*Math.ceil(height/4)*stride, 'PSB / DDS 纹理块大小不符');
  const src = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out = new Uint8ClampedArray(width * height * 4);
  // Integer interpolation truncates fractional bytes before copying to RGBA.
  const table = new Uint8Array(16), alpha = new Uint8Array(8);
  let start = 0;
  for (let y=0; y<height; y+=4) for (let x=0; x<width; x+=4, start+=stride) {
    const color = start + stride - 8;
    const lo=src.getUint16(color,true), hi=src.getUint16(color+2,true);
    read565(lo,table,0); read565(hi,table,4);
    const three = mode === 1 && lo <= hi;
    for (let c=0; c<4; c++) {
      const a=table[c], b=table[4+c];
      table[8+c] = three ? (a+b) >>> 1 : (2*a+b)/3;
      table[12+c] = three ? 0 : (a+2*b)/3;
    }
    if (mode===3) {
      alpha[0] = data[start]; alpha[1] = data[start+1];
      const steps = alpha[0]>alpha[1] ? 7 : 5;
      alpha[6]=0;alpha[7]=255;
      for (let i=1; i<steps; i++) alpha[i+1]=((steps-i)*alpha[0]+i*alpha[1])/steps;
    }
    const indices = src.getUint32(color+4,true);
    for (let j=0; j<4 && y+j<height; j++) for (let i=0; i<4 && x+i<width; i++) {
      const idx = j*4+i;
      const from = ((indices >>> (idx*2)) & 3) * 4;
      const dest = ((y+j)*width + x+i)*4;
      out[dest]=table[from];out[dest+1]=table[from+1];out[dest+2]=table[from+2];
      if (mode===1) out[dest+3]=table[from+3];
      else if (mode===2) out[dest+3]=((data[start+(idx>>>1)] >>> ((idx&1)*4)) & 15)*17;
      else {
        const pos = start+2+((idx*3)>>>3);
        out[dest+3]=alpha[(src.getUint16(pos,true) >>> ((idx*3)&7)) & 7];
      }
    }
  }
  return out;
}

// DDS_HEADER and DDS_HEADER_DXT10. Import the top 2D mip only.
export function decodeDds(data) {
  const view = new DataView(data.buffer,data.byteOffset,data.byteLength);
  const word = offset => view.getUint32(offset,true);
  check(data.length>=128 && word(0)===0x20534444 && word(4)===124 && word(76)===32, 'DDS 文件头无效');
  const width=word(16), height=word(12);
  check(width && height && width<=8192 && height<=8192 && width*height<=16777216, 'DDS 图片尺寸过大');
  check(!(word(112)&0x20fe00) && word(24)<=1, '请使用普通二维 DDS 图片');
  let offset=128, mode=0, bpp=4, bgra=false, opaque=false;
  if (word(80)&4) {
    const code=String.fromCharCode(...data.subarray(84,88));
    if (code==='DX10') {
      check(data.length>=148 && word(132)===3 && !(word(136)&4) && word(140)===1 && (word(144)&7)!==2,
        '请使用非预乘的单张二维 DDS 贴图');
      offset=148;
      const format=word(128);
      if ([71,72,74,75,77,78].includes(format)) mode=1+Math.floor((format-71)/3);
      else {
        check([28,29,87,88,91,93].includes(format),'暂不支持此 DXGI 格式');
        bgra=format>=87;opaque=format===88 || format===93;
      }
    } else {
      mode = {DXT1:1, DXT3:2, DXT5:3}[code];
      check(mode, '仅支持 DXT1、DXT3、DXT5 或 RGB 的 DDS 文件');
    }
  } else {
    bpp=word(88)/8;
    bgra=word(92)===0xff0000;opaque=!word(104);
    check((word(80)&64) && [3,4].includes(bpp) && word(96)===0xff00
      && (bgra ? word(100)===255 : word(92)===255 && word(100)===0xff0000)
      && (opaque || bpp===4 && word(104)===0xff000000), '不支持的 DDS RGB 通道布局');
  }
  if (mode) {
    const bytes=Math.ceil(width/4)*Math.ceil(height/4)*(mode===1?8:16);
    return {width,height,pixels:decodeBc(data.subarray(offset,offset+bytes),width,height,mode)};
  }
  const pitch = (word(8)&8) ? word(20) : width*bpp;
  check(pitch>=width*bpp && offset+pitch*height<=data.length, 'DDS 像素数据不完整');
  const pixels = new Uint8ClampedArray(width*height*4);
  for (let y=0; y<height; y++) {
    for (let x=0, i=offset+pitch*y, j=y*width*4; x<width; x++, i+=bpp, j+=4) {
      pixels[j]=data[i+(bgra?2:0)]; pixels[j+1]=data[i+1];
      pixels[j+2]=data[i+(bgra?0:2)]; pixels[j+3]=opaque?255:data[i+3];
    }
  }
  return {width,height,pixels};
}
