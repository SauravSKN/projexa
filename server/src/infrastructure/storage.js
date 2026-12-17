import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Local private file storage adapter for non-production development and tests.
 */
export function createLocalStorage(rootDir) {
  const baseDir = path.resolve(rootDir);

  function safePath(objectKey) {
    const resolved = path.resolve(baseDir, objectKey);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new Error('Invalid storage object key.');
    }
    return resolved;
  }

  return {
    mode: 'local',
    async put(objectKey, buffer) {
      const target = safePath(objectKey);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, buffer);
    },
    async get(objectKey) {
      const target = safePath(objectKey);
      return fs.readFile(target);
    },
    async remove(objectKey) {
      if (!objectKey) return;
      const target = safePath(objectKey);
      await fs.rm(target, { force: true });
    },
  };
}
