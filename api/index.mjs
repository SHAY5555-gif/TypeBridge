import { createCloudBackend, createConvexCloudStore, DEFAULT_CLOUD_URL } from '../server/cloud-backend.mjs';
import { DEFAULT_OAUTH_RELAY, OWNER_EMAIL } from '../server/auth.mjs';
import { createRecordingStore } from '../server/recording-store.mjs';

let cachedHandler = null;

export function createHostedCloudHandler(env) {
  const convexUrl = (env.CONVEX_URL || '').trim().replace(/\/+$/, '');
  const convexAdminKey = (env.CONVEX_ADMIN_KEY || '').trim();
  const store = convexUrl && convexAdminKey ? createConvexCloudStore({ convexUrl, convexAdminKey }) : null;
  const previewHost = env.VERCEL_ENV === 'preview' ? env.VERCEL_URL?.trim() : '';
  return createCloudBackend({
    store,
    keystoreSecret: env.CLOUD_KEYSTORE_SECRET,
    allowPublicWhenUnconfigured: true,
    deliveryRelaySecret: (env.TYPEBRIDGE_DELIVERY_SECRET || '').trim(),
    oauthRelayUrl: env.TYPEBRIDGE_OAUTH_RELAY_URL || DEFAULT_OAUTH_RELAY,
    publicOrigin: env.PUBLIC_CLOUD_ORIGIN || (previewHost ? `https://${previewHost}` : DEFAULT_CLOUD_URL),
    ownerEmail: env.OWNER_GOOGLE_EMAIL || OWNER_EMAIL,
    ownerEnv: env,
    getEditGatewayToken: req => req.headers['x-vercel-oidc-token'] || env.VERCEL_OIDC_TOKEN,
    enableHostedHistory: false,
    recordingStore: createRecordingStore({ token: env.BLOB_READ_WRITE_TOKEN }),
  });
}

export default async function handler(req, res) {
  cachedHandler ??= createHostedCloudHandler(process.env);
  return cachedHandler(req, res);
}
