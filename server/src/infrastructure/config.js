import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const production = nodeEnv === 'production';
  const hostedMode = production || env.HOSTED_MODE === 'true' || env.HOSTED_MODE === '1';
  const authMode = env.AUTH_MODE || (hostedMode ? 'supabase' : 'local');
  const storageMode = env.STORAGE_MODE || (hostedMode ? 'supabase' : 'local');
  const port = Number(env.PORT || 5000);
  const webOrigin = (env.WEB_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  const trustProxyRaw = String(env.TRUST_PROXY || '').trim().toLowerCase();
  const trustProxy = trustProxyRaw === 'true'
    ? 1
    : (/^\d+$/.test(trustProxyRaw) && Number(trustProxyRaw) > 0 ? Number(trustProxyRaw) : false);

  const databaseUrl = env.DATABASE_URL || '';
  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const publishable = env.SUPABASE_PUBLISHABLE_KEY || '';
  const secret = env.SUPABASE_SECRET_KEY || '';
  const storageBucket = (env.SUPABASE_STORAGE_BUCKET || 'projexa-files').trim() || 'projexa-files';

  const sslMode = (env.DATABASE_SSL || (hostedMode ? 'require' : 'disable')).toLowerCase();
  const rejectUnauthorized = env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' && env.DATABASE_SSL_REJECT_UNAUTHORIZED !== '0';
  const caPath = (env.DATABASE_SSL_CA_PATH || '').trim();
  const caInline = (env.DATABASE_SSL_CA || '').trim();
  let databaseSsl = false;
  if (sslMode !== 'disable' && sslMode !== 'false' && sslMode !== '0') {
    databaseSsl = { rejectUnauthorized };
    if (caInline) {
      databaseSsl.ca = caInline.replace(/\\n/g, '\n');
    } else if (caPath) {
      const resolvedCaPath = path.resolve(process.cwd(), caPath);
      if (!fs.existsSync(resolvedCaPath)) {
        throw new Error(`DATABASE_SSL_CA_PATH file not found: ${resolvedCaPath}`);
      }
      const caPem = fs.readFileSync(resolvedCaPath, 'utf8').trim();
      if (!caPem) {
        throw new Error(`DATABASE_SSL_CA_PATH file is empty: ${resolvedCaPath}`);
      }
      databaseSsl.ca = caPem;
    }
  }

  if (hostedMode) {
    for (const [key, value] of [
      ['DATABASE_URL', databaseUrl],
      ['SUPABASE_URL', supabaseUrl],
      ['SUPABASE_PUBLISHABLE_KEY', publishable],
      ['SUPABASE_SECRET_KEY', secret],
    ]) {
      if (!value) throw new Error(`Missing required hosted/production environment variable: ${key}`);
    }
  }

  return {
    nodeEnv,
    production,
    hostedMode,
    authMode,
    storageMode,
    port,
    host: env.API_HOST || '127.0.0.1',
    webOrigin,
    trustProxy,
    cookieName: production ? '__Host-projexa_session' : 'projexa_session',
    databaseUrl,
    databaseSsl,
    supabaseUrl,
    publishable,
    secret,
    storageBucket,
    localDataDir: env.LOCAL_DATA_DIR || '.local-dev/pgdata',
  };
}
