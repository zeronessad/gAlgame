export const fontChoices = [
  ['serif', '思源宋体'],
  ['sans', 'Google Sans Flex'],
  ['loli', '萝莉体']
];

export const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2';
export const FONT_MAX_BYTES = 32 * 1024 * 1024;
export const CUSTOM_FONT_FAMILY = 'gAlgame Custom';
export const PRESET_FONT_FAMILY = 'gAlgame Loli';

export function normalizeFontChoice(value, hasCustomFont) {
  return fontChoices.some(([id]) => id === value) || (value === 'custom' && hasCustomFont) ? value : 'serif';
}

export function fontFormat(bytes) {
  if (bytes.byteLength < 4) return '';
  const signature = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  switch (signature) {
    case 0x00010000: case 0x74727565: return 'ttf';
    case 0x4f54544f: return 'otf';
    case 0x774f4646: return 'woff';
    case 0x774f4632: return 'woff2';
    default: return '';
  }
}

export async function loadCustomFace(blob) {
  if (!blob.size || blob.size > FONT_MAX_BYTES) throw new Error('请选择 32 MiB 以内的字体文件');
  const header = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (!fontFormat(header)) throw new Error('字体格式无效，请选择 TTF、OTF、WOFF 或 WOFF2 文件');
  try {
    const face = new FontFace(CUSTOM_FONT_FAMILY, await blob.arrayBuffer());
    return await face.load();
  } catch {
    throw new Error('无法加载此字体，文件可能已损坏或与当前设备不兼容');
  }
}
