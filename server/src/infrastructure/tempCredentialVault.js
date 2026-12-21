import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApiError } from '../modules/accounts/validation.js';

const ALGO = 'aes-256-gcm';

function parseKeyString(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  try {
    const b64 = Buffer.from(trimmed, 'base64');
    if (b64.length === 32) return b64;
  } catch {
    /* fall through to sha256 derivation */
  }
  // Derive deterministic 32-byte key from arbitrary non-empty passphrase if provided
  return createHash('sha256').update(trimmed, 'utf8').digest();
}

let cachedDevKey = null;

function resolveEncryptionKey(env = process.env) {
  const configured = parseKeyString(env.TEMP_CREDENTIAL_ENCRYPTION_KEY);
  if (configured) return configured;

  if (env.NODE_ENV === 'production') {
    return null;
  }

  if (cachedDevKey) return cachedDevKey;

  if (env.NODE_ENV === 'test') {
    cachedDevKey = randomBytes(32);
    return cachedDevKey;
  }

  // Non-production local development: persist a random 32-byte key outside git in .local-dev/temp-cred.key
  try {
    const keyPath = path.resolve(process.cwd(), '.local-dev/temp-cred.key');
    if (fs.existsSync(keyPath)) {
      const existing = parseKeyString(fs.readFileSync(keyPath, 'utf8'));
      if (existing) {
        cachedDevKey = existing;
        return cachedDevKey;
      }
    }
    const generated = randomBytes(32);
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
    cachedDevKey = generated;
    return cachedDevKey;
  } catch {
    cachedDevKey = randomBytes(32);
    return cachedDevKey;
  }
}

export function createTempCredentialVault(env = process.env) {
  return {
    isConfigured() {
      return Boolean(resolveEncryptionKey(env));
    },

    encryptTempCredential(profileId, plaintext) {
      const key = resolveEncryptionKey(env);
      if (!key) {
        throw new ApiError(
          503,
          'CREDENTIAL_VAULT_UNAVAILABLE',
          'Temporary credential encryption key is not configured on the server.',
        );
      }
      const iv = randomBytes(12);
      const cipher = createCipheriv(ALGO, key, iv);
      cipher.setAAD(Buffer.from(String(profileId), 'utf8'));
      const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
      const authTag = cipher.getAuthTag();
      return {
        ciphertext: encrypted.toString('base64'),
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64'),
        keyVersion: 1,
      };
    },

    decryptTempCredential(profileId, record) {
      const key = resolveEncryptionKey(env);
      if (!key) {
        throw new ApiError(
          503,
          'CREDENTIAL_VAULT_UNAVAILABLE',
          'Temporary credential encryption key is not configured on the server.',
        );
      }
      try {
        const decipher = createDecipheriv(ALGO, key, Buffer.from(record.iv, 'base64'));
        decipher.setAAD(Buffer.from(String(profileId), 'utf8'));
        decipher.setAuthTag(Buffer.from(record.authTag, 'base64'));
        const decrypted = Buffer.concat([
          decipher.update(Buffer.from(record.ciphertext, 'base64')),
          decipher.final(),
        ]);
        return decrypted.toString('utf8');
      } catch {
        throw new ApiError(
          409,
          'TEMP_CREDENTIAL_UNAVAILABLE',
          'Temporary credential could not be decrypted. Issue a new temporary password via Reset Password.',
        );
      }
    },
  };
}
