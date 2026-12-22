import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { ApiError } from '../modules/accounts/validation.js';

const EXTENSION_CONTENT_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  py: 'text/plain',
  ts: 'text/plain',
  js: 'text/plain',
  sql: 'text/plain',
};

export function normalizeStorageObjectKey(objectKey) {
  if (typeof objectKey !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid storage object key.');
  }
  const normalized = objectKey.trim().replace(/^\/+/, '');
  if (
    !normalized ||
    normalized.includes('\\') ||
    normalized.includes('\0') ||
    normalized.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  ) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid storage object key.');
  }
  return normalized;
}

export function inferStorageContentType(objectKey, explicitContentType = '') {
  if (explicitContentType && typeof explicitContentType === 'string') {
    return explicitContentType.split(';')[0].trim().toLowerCase();
  }
  const ext = path.posix.extname(objectKey).slice(1).toLowerCase();
  return EXTENSION_CONTENT_TYPES[ext] || 'application/octet-stream';
}

/**
 * Explicit unavailable storage adapter for hosted mode prior to cloud bucket wiring.
 * Prevents silent fallback to local disk.
 */
export function createUnavailableStorage(mode = 'supabase') {
  const unavailable = () =>
    new ApiError(
      503,
      'STORAGE_UNAVAILABLE',
      'Hosted file storage is not enabled yet. No files were written to local disk.',
    );
  return {
    mode,
    async put() {
      throw unavailable();
    },
    async get() {
      throw unavailable();
    },
    async remove() {
      throw unavailable();
    },
  };
}

/**
 * Hosted private Supabase Storage adapter using backend-only service credentials.
 */
export function createSupabaseStorage(config, clientOverride = null) {
  const bucket = String(config?.storageBucket || '').trim();
  if (!bucket) {
    throw new Error('SUPABASE_STORAGE_BUCKET is required for Supabase Storage.');
  }
  if (!clientOverride && (!config?.supabaseUrl || !config?.secret)) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required for Supabase Storage.');
  }

  const supabase = clientOverride || createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  return {
    mode: 'supabase',
    bucket,
    async put(objectKey, buffer, contentType = '') {
      const key = normalizeStorageObjectKey(objectKey);
      const resolvedType = inferStorageContentType(key, contentType);
      const { error } = await supabase.storage.from(bucket).upload(key, buffer, {
        contentType: resolvedType,
        upsert: false,
      });
      if (error) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Cloud file upload failed.');
      }
    },
    async get(objectKey) {
      const key = normalizeStorageObjectKey(objectKey);
      const { data, error } = await supabase.storage.from(bucket).download(key);
      if (error || !data) {
        const status = error?.statusCode ?? error?.status;
        if (status === 404 || status === '404') {
          throw new ApiError(404, 'NOT_FOUND', 'Stored file could not be found.');
        }
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Cloud file retrieval failed.');
      }
      const arrayBuf = await data.arrayBuffer();
      return Buffer.from(arrayBuf);
    },
    async remove(objectKey) {
      if (!objectKey) return;
      const key = normalizeStorageObjectKey(objectKey);
      const { error } = await supabase.storage.from(bucket).remove([key]);
      if (error) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Cloud file removal failed.');
      }
    },
  };
}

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
