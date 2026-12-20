import 'dotenv/config';

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const production = nodeEnv === 'production';
  const port = Number(env.PORT || 5000);
  const webOrigin = (env.WEB_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  const trustProxy = env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1';

  const databaseUrl = env.DATABASE_URL || '';
  const supabaseUrl = env.SUPABASE_URL || '';
  const publishable = env.SUPABASE_PUBLISHABLE_KEY || '';
  const secret = env.SUPABASE_SECRET_KEY || '';

  if (production) {
    for (const [key, value] of [
      ['DATABASE_URL', databaseUrl],
      ['SUPABASE_URL', supabaseUrl],
      ['SUPABASE_PUBLISHABLE_KEY', publishable],
      ['SUPABASE_SECRET_KEY', secret],
    ]) {
      if (!value) throw new Error(`Missing required production environment variable: ${key}`);
    }
  }

  return {
    nodeEnv,
    production,
    port,
    host: env.API_HOST || '127.0.0.1',
    webOrigin,
    trustProxy,
    cookieName: production ? '__Host-projexa_session' : 'projexa_session',
    databaseUrl,
    supabaseUrl,
    publishable,
    secret,
    localDataDir: env.LOCAL_DATA_DIR || '.local-dev/pgdata',
  };
}
