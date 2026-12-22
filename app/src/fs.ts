import { File } from 'expo-file-system';
export { Directory, File, Paths } from 'expo-file-system';

/** Copies a picked image into the vault. */
export function importFile(from: string, to: File) {
  new File(from).copySync(to);
}
/** What an <Image> needs to show a file. */
export const uriOf = (f: File) => f.uri;
