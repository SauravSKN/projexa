import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../server/src/infrastructure/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.resolve(rootDir, process.env.PROJEXA_ENV_FILE || '.env.hosted');

const ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
];
const FILE_SIZE_LIMIT_BYTES = 10 * 1024 * 1024;

function fail(message) {
  console.error(`[setup:hosted-storage] FAIL: ${message}`);
  process.exit(1);
}

async function main() {
  if (!fs.existsSync(envPath)) {
    fail(`Hosted environment file not found at ${envPath}`);
  }

  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));
  const hostedEnv = { ...process.env, ...parsed };

  if (hostedEnv.HOSTED_MODE !== 'true' && hostedEnv.NODE_ENV !== 'production') {
    fail('HOSTED_MODE=true (or NODE_ENV=production) is required; refusing local fallback.');
  }

  const config = loadConfig(hostedEnv);
  if (config.storageMode !== 'supabase') {
    fail(`STORAGE_MODE must be "supabase" (received "${config.storageMode}").`);
  }

  const bucketName = config.storageBucket;
  const supaHost = new URL(config.supabaseUrl).hostname;
  console.log(`[setup:hosted-storage] Target: supabase=${supaHost}, bucket=${bucketName}`);

  const adminClient = createClient(config.supabaseUrl, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data: buckets, error: listError } = await adminClient.storage.listBuckets();
  if (listError) {
    fail(`Unable to list Supabase Storage buckets (${listError.message}).`);
  }

  const existing = (buckets || []).find((b) => b.name === bucketName || b.id === bucketName);
  const bucketOptions = {
    public: false,
    fileSizeLimit: FILE_SIZE_LIMIT_BYTES,
    allowedMimeTypes: ALLOWED_MIME_TYPES,
  };

  if (!existing) {
    const { error: createError } = await adminClient.storage.createBucket(bucketName, bucketOptions);
    if (createError) {
      fail(`Failed to create private bucket "${bucketName}": ${createError.message}`);
    }
    console.log(`[setup:hosted-storage] OK: Created private bucket "${bucketName}" (limit=10 MiB, public=false).`);
  } else {
    const { error: updateError } = await adminClient.storage.updateBucket(bucketName, bucketOptions);
    if (updateError) {
      fail(`Failed to update bucket "${bucketName}" settings: ${updateError.message}`);
    }
    console.log(`[setup:hosted-storage] OK: Verified existing private bucket "${bucketName}" (limit=10 MiB, public=false).`);
  }

  const { data: verified, error: getError } = await adminClient.storage.getBucket(bucketName);
  if (getError || !verified) {
    fail(`Could not verify bucket "${bucketName}" after setup.`);
  }
  if (verified.public !== false) {
    fail(`Security violation: bucket "${bucketName}" is marked public!`);
  }

  // Verify anonymous client cannot list objects in private bucket
  const anonClient = createClient(config.supabaseUrl, config.publishable, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: anonList, error: anonError } = await anonClient.storage.from(bucketName).list('');
  const anonBlocked = Boolean(anonError) || (Array.isArray(anonList) && anonList.length === 0);
  const publicUrl = `${config.supabaseUrl}/storage/v1/object/public/${bucketName}/nonexistent-probe.txt`;
  const pubProbe = await fetch(publicUrl, { signal: AbortSignal.timeout(8_000) });
  console.log(
    `[setup:hosted-storage] Security check: public=${verified.public}, anon_list_blocked=${anonBlocked}, public_object_probe_http=${pubProbe.status}`,
  );
  if (pubProbe.status === 200) {
    fail('Private bucket responded HTTP 200 on public object URL!');
  }
}

main().catch((err) => {
  fail(err?.message || 'Unexpected storage setup error.');
});
