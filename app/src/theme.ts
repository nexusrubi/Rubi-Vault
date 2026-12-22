/** Monochrome: black surfaces, white text, greys for everything else. */
export const C = {
  bg: '#000000',
  bg2: '#000000',
  card: '#0b0b0b',
  cardHi: '#161616',
  line: '#1f1f1f',
  text: '#ececec',
  dim: '#a3a3a3',
  faint: '#7d7d7d',
  ruby: '#ffffff', // accent is plain white
  rubyDeep: '#d4d4d4',
  rubySoft: '#1c1c1c',
  violet: '#bdbdbd',
  link: '#ffffff',
  code: '#111111',
};

/** Folders are told apart by shade, not hue. */
const SHADES = ['#f2f2f2', '#d6d6d6', '#bababa', '#9e9e9e', '#828282'];
export function folderColor(folder: string) {
  const top = folder.split('/')[0];
  let h = 0;
  for (const ch of top) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return SHADES[Math.abs(h) % SHADES.length];
}

export const FOLDER_ICON: Record<string, string> = {};
