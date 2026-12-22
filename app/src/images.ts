import { Image } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Picker from 'expo-image-picker';
import { ensureAttachments, imageFile, today } from './vault';
import { importFile, uriOf } from './fs';

// Pictures live in Attachments/ and a note shows one with ![[name.jpg]], the way Obsidian does.
export const IMAGE = /!\[\[([^\]|]+\.(?:jpe?g|png|gif|webp|heic|bmp))(?:\|[^\]]*)?\]\]/gi;
const MAX_SIDE = 2048;

export const imagesIn = (text: string) => [...text.matchAll(IMAGE)].map((m) => m[1].trim());

/** Null when the picture is not on this phone. */
export function imageUri(name: string) {
  const f = imageFile(name.split('/').pop()!);
  return f.exists ? uriOf(f) : null;
}

const sizes = new Map<string, number>();
/** Width divided by height. */
export async function imageRatio(uri: string) {
  const known = sizes.get(uri);
  if (known) return known;
  const ratio = await new Promise<number>((done, fail) => Image.getSize(uri, (w, h) => done(w / h || 1), fail));
  sizes.set(uri, ratio);
  return ratio;
}

/** Makes the picture a reasonable size and a JPEG, which also drops the place it was taken. GIFs stay as they are. */
async function store(a: Picker.ImagePickerAsset, n: number) {
  const gif = a.mimeType === 'image/gif';
  let uri = a.uri;
  if (!gif) {
    const work = ImageManipulator.manipulate(a.uri);
    if (Math.max(a.width, a.height) > MAX_SIDE) work.resize(a.width >= a.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
    uri = (await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.82 })).uri;
  }
  const { date } = today();
  const time = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
  let name = '';
  for (let i = n; !name || imageFile(name).exists; i++) name = `photo-${date}-${time}-${i}.${gif ? 'gif' : 'jpg'}`;
  ensureAttachments();
  importFile(uri, imageFile(name));
  return name;
}

/** Lets the user pick or take pictures and copies them into the vault. Returns their names. */
export async function addImages(from: 'library' | 'camera') {
  if (from === 'camera' && !(await Picker.requestCameraPermissionsAsync()).granted)
    throw new Error('RubiVault may not use the camera. You can allow it in your phone settings.');
  const picked =
    from === 'camera'
      ? await Picker.launchCameraAsync({ mediaTypes: ['images'] })
      : await Picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 10, orderedSelection: true });
  const names: string[] = [];
  for (const a of picked.assets ?? []) names.push(await store(a, names.length + 1));
  return names;
}

export const embed = (names: string[]) => names.map((n) => `![[${n}]]`).join('\n');
