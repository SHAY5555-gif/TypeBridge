const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const PRIVACY_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>TypeBridge Privacy Policy</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #F7F5F1; color: #27232B; line-height: 1.65; }
    header { background: #211934; color: #FFFFFF; padding: 28px 20px; }
    header .wrap { max-width: 760px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 1.75rem; color: #BDA3FF; }
    main { max-width: 760px; margin: 24px auto; background: #FFFFFF; border-radius: 14px; padding: 28px 24px; box-shadow: 0 4px 18px rgba(33, 25, 52, 0.08); }
    h2 { color: #211934; margin-top: 24px; font-size: 1.15rem; border-bottom: 1px solid #ECE7DF; padding-bottom: 6px; }
    ul { padding-left: 20px; }
    li { margin-bottom: 8px; }
    a { color: #694AAC; }
    .meta { color: #D8D0E8; font-size: 0.92rem; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <h1>TypeBridge Privacy Policy</h1>
      <div class="meta">TypeBridge | app.typebridge, com.typebridge.mobile | December 16, 2026</div>
    </div>
  </header>
  <main>
    <p>TypeBridge handles voice dictation, text editing and delivery between your phone and computer.</p>
    <h2>Recording and providers</h2>
    <p>RECORD_AUDIO captures speech when you start dictation. Your phone can retain app-private audio for retry, and saves drafts and history locally on your device. Windows keeps its own local recordings on the computer. Paired-phone recordings stay off its disk and sync targets. Cloud dictation sends audio to the TypeBridge processing server. Configured speech providers process audio and a judge or rewrite provider can process text. If selected engines fail, other configured engines can receive the audio. Providers apply their own retention policies.</p>
    <p>With live dictation enabled and ElevenLabs selected as the only engine, audio goes to ElevenLabs as you speak. Stopping ends the stream. It cannot recall audio already sent. An optional Gemini check uses the transcript to detect unclear or mixed speech. A failed check or incomplete result can trigger transcription of the recording again. You can turn live dictation off.</p>
    <p>Android writing tools send the selection or current editable text and any instruction you enter to the configured processing service when you request an edit. Password fields are excluded. Fast Hebrew and Chinese translation uses Alibaba Cloud Qwen MT. Pinyin suggestions run on the device. On-device translation uses <a href="https://cloud.google.com/translate">Google Translate</a> through ML Kit. Google can receive language model requests, installation identifiers and diagnostics. On-device translation keeps the source text local and does not switch to an online translator on failure.</p>
    <p>When Android cannot connect to the primary TypeBridge Cloud address, it may try another HTTPS address for the same service before sending the request body. Manual server connections and the separate test app keep their own destination.</p>
    <p>Desktop Studio stores provider keys on your computer. Audio and text can go directly to the providers you configure there. Hosted processing starts off. If you enable it in Settings, the connected account or guest service can also process audio or text when a local provider is unavailable. You can turn it off before the next request. On Windows the separate edit-learning setting starts off. When the signed-in owner enables it, original and edited passages are sent to a model through Vercel AI Gateway to suggest dictionary entries.</p>
    <p>For long recordings sent through hosted processing, the desktop uploads audio to private Vercel Blob storage. The speech provider receives a time-limited read link. The service requests deletion after processing. Interrupted uploads become eligible for cleanup after six hours and are removed by a successful cleanup run. The provider applies its own retention policy. Upload links expire within three hours and provider read links within one hour. Deleting the stored object removes that copy. A previously issued upload link may still accept a write before its expiry.</p>
    <p>From Android 0.9.6, saving a manual server address sends dictation, editing requests and delivery to that server. Signing in to Google keeps this choice. The manual server receives readable audio and text over its connection. Pairing with the Windows QR code instead encrypts content to that computer through the relay. An unavailable selected server does not trigger a switch to hosted dictation.</p>
    <p>Android may submit the entire recording to the selected transcription route if its silence estimate would trim all encoded audio. This preserves the captured audio for transcription and retry. The selected desktop, manual server or Cloud path and its configured provider determine who receives it.</p>
    <p>On iPhone, if saving a draft or discarding pending audio fails, the app keeps the local recovery data available for another attempt.</p>
    <h2>Account and cloud storage</h2>
    <p>In browser Studio, unsaved typed draft edits stay in the open tab. A reload or close can discard them, and an edited draft can trigger a browser warning. Saving as a note or sending text is a separate user action. Google sign-in and optional Convex setup open the selected account or database authorization flow.</p>
    <p>A desktop MCP client that the user connects can request transcript text, notes, meetings, dictionary entries and aggregate statistics from the active local receiver. The local configuration includes the installation and data paths. The receiver authenticates locally. Transcript results omit the surrounding document and selected passage. The client may send the results to its own service according to its settings and retention policy. When automatic sync is enabled, TypeBridge can send saved notes to the configured personal database. For a synced meeting it sends the title, summary and transcript, limited to 9,500 characters combined. Turning sync off keeps new automatic writes local. Earlier copies remain in the database. For an unpaired remote viewer that lacks a verified session-specific insert operation, TypeBridge keeps the draft available for the user to copy and paste manually.</p>
    <p>Google sign-in provides an account ID, email, display name and picture. From version 0.9.8, TypeBridge Cloud does not store dictated transcript history in the hosted database for any user or guest; transcript history stays on your local device unless you explicitly configure your own personal sync target on desktop. The hosted service stores accounts, device keys, and short-lived pairing state. Delivery text is encrypted end-to-end on the sending device. Only ciphertext stays in isolated relay storage for one pickup (or up to 60 seconds) and is deleted immediately upon retrieval, and the hosted delivery status record is deleted immediately once completed.</p>
    <h2>Camera, keyboard and AccessibilityService</h2>
    <p>The camera reads pairing codes. Enable the optional keyboard or accessibility service in Android settings to dictate into editable fields. Accessibility inspects editable controls and can insert text. Scanning the private PC QR pins the computer key. Its relay forwards encrypted audio and text for that PC. Account mesh text delivery uses keys from the service directory. The cloud processing server and providers receive the contents they process. For fast paste between devices on the same account, an already issued ticket can stay valid for up to ten minutes after the sending device is revoked. New guest deliveries recheck the invitation.</p>
    <p>The optional shared demo workspace uses an access code and an installation identifier. Demo profiles, devices and provider settings are stored separately from regular accounts. Use test data in the demo workspace. Short demo text sent for translation or polishing is processed by Google Gemini. The daily request counter does not contain the text.</p>
    <p>Android checks the receiving editor locally to verify a cloud paste. It stores a hashed request identifier scoped to its destination, the outcome, and an expiry time in app-private storage to prevent duplicate insertion. It recognizes these receipts for ten minutes and removes expired entries when it handles another delivery. Clipboard contents and receiving editors can retain text separately.</p>
    <h2 id="account-deletion">Request deletion of your TypeBridge account</h2>
    <p>Use the privacy contact below to request deletion, including if you have uninstalled TypeBridge. Send the request from the email address you use with Google sign-in and ask to delete your TypeBridge account and its associated data. Support will verify control of that address before acting. Keep recordings, transcripts, credentials and identity documents out of the request.</p>
    <p>The request covers the hosted profile, saved provider keys, registered devices, active sessions, invitations, associated delivery records and any hosted transcript history. Support will confirm the outcome and explain any required retention. Your Google account is separate. You control drafts and recordings on your devices. Contact the operator of any separately configured sync destination about its copies.</p>
    <p>You can edit or clear local history, disconnect a guest and revoke access. Earlier versions could store transcripts and delivery text in the hosted database. Clearing a device does not delete previous hosted records or copies in a user-selected destination. Contact the service operator for hosted records and the owner of each connected destination for its copies.</p>
    <p>Privacy and deletion requests: PRIVACY_CONTACT_PLACEHOLDER</p>
  </main>
</body>
</html>
`;
const bytes = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), x => x.charCodeAt(0));
const enc = new TextEncoder();

function toBase64Url(input) {
  const arr = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

function randomUrlToken(byteCount = 32) {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return toBase64Url(new Uint8Array(digest));
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signState(payload, secret) {
  const body = toBase64Url(enc.encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifyState(token, secret) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  try {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('HMAC', key, fromBase64Url(sig), enc.encode(body));
    if (!valid) return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(body)));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAllowedRedirectOrigin(rawOrigin, env) {
  if (typeof rawOrigin !== 'string' || !rawOrigin) return false;
  let parsed;
  try { parsed = new URL(rawOrigin); } catch { return false; }
  if (parsed.origin !== rawOrigin || parsed.pathname !== '/' || parsed.search || parsed.hash) return false;
  if (rawOrigin === 'https://typebridge-cloud.vercel.app') return true;
  const extra = String(env?.ALLOWED_OAUTH_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (parsed.protocol === 'https:' && extra.includes(rawOrigin)) return true;
  if (parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1') {
    const port = Number(parsed.port);
    return Number.isInteger(port) && port >= 1024 && port <= 65535;
  }
  return false;
}

function validateOAuthStartParams(searchParams, env) {
  const redirectOrigin = searchParams.get('redirect_origin') || '';
  const portParam = searchParams.get('port');
  const state = searchParams.get('state') || '';
  const challenge = searchParams.get('challenge') || '';
  if (!/^[A-Za-z0-9_.-]{16,512}$/.test(state)) return null;
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return null;
  if (redirectOrigin) {
    if (!isAllowedRedirectOrigin(redirectOrigin, env)) return null;
    return { port: 0, origin: redirectOrigin, state, challenge };
  }
  const port = Number(portParam);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  return { port, origin: '', state, challenge };
}

function callbackRedirect(signed, callbackPath, state, params = {}) {
  const origin = signed.origin || `http://127.0.0.1:${signed.port}`;
  const dest = new URL(`${origin}${callbackPath}`);
  dest.searchParams.set('state', state);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v) !== '') dest.searchParams.set(k, String(v));
  }
  return Response.redirect(dest.toString(), 302);
}

async function storeOAuthTicket(env, payload, clientChallenge) {
  const ticketId = randomUrlToken(24);
  const expiresAt = Date.now() + 120_000;
  const stub = env.ROOMS.get(env.ROOMS.idFromName('oauth:' + ticketId));
  const res = await stub.fetch('http://ticket.internal/ticket', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload, clientChallenge, expiresAt }),
  });
  if (!res.ok) throw new Error('TICKET_STORE_FAILED');
  return ticketId;
}

const DISCLOSURE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TypeBridge Accessibility Disclosure Demo</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #f8f5f0; color: #211934; line-height: 1.65; }
  main { max-width: 760px; margin: 40px auto; padding: 32px 24px; background: #ffffff; border: 1px solid #e6dff0; border-radius: 18px; }
  h1 { margin: 0 0 8px; font-size: 26px; }
  h2 { margin-top: 24px; font-size: 18px; }
  .tag { display: inline-block; padding: 4px 12px; border-radius: 999px; background: #bda3ff33; color: #211934; font-size: 13px; font-weight: 600; margin-bottom: 12px; }
  .meta { color: #5b526d; font-size: 14px; margin: 0 0 20px; }
  video { width: 100%; max-width: 360px; display: block; margin: 20px auto; border-radius: 16px; border: 1px solid #d9d0df; background: #211934; }
  a { color: #5b3cc4; }
</style>
</head>
<body>
<main>
  <span class="tag">TypeBridge Android</span>
  <h1>Accessibility service disclosure and illustrated guide</h1>
  <p class="meta">Packages: <code>app.typebridge</code>, <code>com.typebridge.mobile</code> · Android version <code>0.10.10</code> · <a href="/accessibility-disclosure.mp4">Direct MP4 Video</a> · <a href="/privacy">Privacy Policy</a></p>
  <video controls playsinline preload="metadata" src="/accessibility-disclosure.mp4" aria-label="TypeBridge illustrated Android accessibility guide"></video>
  <h2>How the accessibility service works</h2>
  <ul>
    <li>The user opens <strong>TypeBridge</strong> settings and selects step <strong>3. Enable floating dictation button across keyboards (Accessibility)</strong>.</li>
    <li>Before navigating to Android Accessibility Settings, TypeBridge displays a prominent in-app disclosure in Hebrew and English explaining that <code>BridgeAccessibilityService</code> only detects an active non-password text field, displays the floating dictation button near it, and inserts the dictated text into that field.</li>
    <li>The disclosure explicitly confirms that TypeBridge does not read passwords, record keystrokes, or collect, store, or share screen content off-device via AccessibilityService.</li>
    <li>The user declines, opens the disclosure again, then accepts and enables the service in Android Settings.</li>
    <li>The floating dictation control inserts a sample phrase into a message draft.</li>
  </ul>
</main>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const verificationFile = env.GOOGLE_SITE_VERIFICATION_FILE;
    if (verificationFile && url.pathname === '/' + verificationFile &&
        /^google[0-9a-f]+\.html$/.test(verificationFile) && ['GET', 'HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : 'google-site-verification: ' + verificationFile, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    if (url.pathname === '/accessibility-disclosure' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(request.method === 'HEAD' ? null : DISCLOSURE_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300',
        },
      });
    }
    if (url.pathname === '/accessibility-disclosure.mp4' && (request.method === 'GET' || request.method === 'HEAD') && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    if (url.pathname === '/privacy' && (request.method === 'GET' || request.method === 'HEAD')) {
      return new Response(request.method === 'HEAD' ? null : PRIVACY_HTML.replace('PRIVACY_CONTACT_PLACEHOLDER',
        /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(env.PRIVACY_CONTACT_EMAIL || '')
          ? '<a href="mailto:' + env.PRIVACY_CONTACT_EMAIL + '?subject=TypeBridge%20privacy%20request">' + env.PRIVACY_CONTACT_EMAIL + '</a>'
          : 'Use the support contact on the app store listing.'), {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300',
        },
      });
    }
    if (url.pathname === '/health') {
      return json({
        ok: true,
        name: 'TypeBridge encrypted relay',
        service: 'typebridge-relay',
        version: '0.8.1',
        oauth: {
          google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.OAUTH_STATE_SECRET),
          convex: Boolean(env.CONVEX_OAUTH_CLIENT_ID && env.CONVEX_OAUTH_CLIENT_SECRET && env.OAUTH_STATE_SECRET),
        },
      });
    }

    if (url.pathname === '/oauth/google/start' && request.method === 'GET') {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.OAUTH_STATE_SECRET) {
        return json({ error: 'OAUTH_NOT_CONFIGURED' }, 503);
      }
      const params = validateOAuthStartParams(url.searchParams, env);
      if (!params) return json({ error: 'INVALID_OAUTH_REQUEST' }, 400);
      const idpVerifier = randomUrlToken(32);
      const idpChallenge = await sha256Base64Url(idpVerifier);
      const signedState = await signState({
        p: 'google',
        port: params.port,
        origin: params.origin,
        st: params.state,
        ch: params.challenge,
        v: idpVerifier,
        exp: Date.now() + 600_000,
      }, env.OAUTH_STATE_SECRET);
      const authUrl = new URL(env.OAUTH_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', `${url.origin}/oauth/google/callback`);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('prompt', 'select_account');
      authUrl.searchParams.set('code_challenge', idpChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', signedState);
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === '/oauth/google/callback' && request.method === 'GET') {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.OAUTH_STATE_SECRET) {
        return json({ error: 'OAUTH_NOT_CONFIGURED' }, 503);
      }
      const signed = await verifyState(url.searchParams.get('state') || '', env.OAUTH_STATE_SECRET);
      const hasTarget = signed && (signed.origin ? isAllowedRedirectOrigin(signed.origin, env) : Number.isInteger(signed.port));
      if (!signed || signed.p !== 'google' || !hasTarget) {
        return json({ error: 'INVALID_OAUTH_STATE' }, 400);
      }
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: oauthError });
      }
      const code = url.searchParams.get('code') || '';
      if (!code) {
        return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'missing_code' });
      }
      try {
        const tokenRes = await fetch(env.OAUTH_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: `${url.origin}/oauth/google/callback`,
            grant_type: 'authorization_code',
            code_verifier: signed.v,
          }),
        });
        if (!tokenRes.ok) {
          return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'token_exchange_failed' });
        }
        const tokenData = await tokenRes.json();
        if (!tokenData?.access_token) {
          return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'token_missing' });
        }
        const profileRes = await fetch(env.OAUTH_GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { authorization: `Bearer ${tokenData.access_token}` },
        });
        if (!profileRes.ok) {
          return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'userinfo_failed' });
        }
        const profile = await profileRes.json();
        if (!profile?.sub || !profile?.email || profile?.email_verified !== true) {
          return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'email_not_verified' });
        }
        const ticketId = await storeOAuthTicket(env, {
          provider: 'google',
          sub: String(profile.sub),
          email: String(profile.email).toLowerCase(),
          name: String(profile.name || profile.email),
          picture: String(profile.picture || ''),
          verifiedAt: new Date().toISOString(),
        }, signed.ch);
        return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { ticket: ticketId });
      } catch {
        return callbackRedirect(signed, '/api/auth/google/callback', signed.st, { error: 'oauth_internal_error' });
      }
    }

    if (url.pathname === '/oauth/convex/start' && request.method === 'GET') {
      if (!env.CONVEX_OAUTH_CLIENT_ID || !env.CONVEX_OAUTH_CLIENT_SECRET || !env.OAUTH_STATE_SECRET) {
        return json({ error: 'CONVEX_OAUTH_NOT_CONFIGURED' }, 503);
      }
      const params = validateOAuthStartParams(url.searchParams, env);
      if (!params) return json({ error: 'INVALID_OAUTH_REQUEST' }, 400);
      const idpVerifier = randomUrlToken(32);
      const idpChallenge = await sha256Base64Url(idpVerifier);
      const signedState = await signState({
        p: 'convex',
        port: params.port,
        origin: params.origin,
        st: params.state,
        ch: params.challenge,
        v: idpVerifier,
        exp: Date.now() + 600_000,
      }, env.OAUTH_STATE_SECRET);
      const authUrl = new URL(env.OAUTH_CONVEX_AUTH_URL || 'https://dashboard.convex.dev/oauth/authorize/team');
      authUrl.searchParams.set('client_id', env.CONVEX_OAUTH_CLIENT_ID);
      authUrl.searchParams.set('redirect_uri', `${url.origin}/oauth/convex/callback`);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('code_challenge', idpChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', signedState);
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === '/oauth/convex/callback' && request.method === 'GET') {
      if (!env.CONVEX_OAUTH_CLIENT_ID || !env.CONVEX_OAUTH_CLIENT_SECRET || !env.OAUTH_STATE_SECRET) {
        return json({ error: 'CONVEX_OAUTH_NOT_CONFIGURED' }, 503);
      }
      const signed = await verifyState(url.searchParams.get('state') || '', env.OAUTH_STATE_SECRET);
      const hasTarget = signed && (signed.origin ? isAllowedRedirectOrigin(signed.origin, env) : Number.isInteger(signed.port));
      if (!signed || signed.p !== 'convex' || !hasTarget) {
        return json({ error: 'INVALID_OAUTH_STATE' }, 400);
      }
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { error: oauthError });
      }
      const code = url.searchParams.get('code') || '';
      if (!code) {
        return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { error: 'missing_code' });
      }
      try {
        const tokenRes = await fetch(env.OAUTH_CONVEX_TOKEN_URL || 'https://api.convex.dev/oauth/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: env.CONVEX_OAUTH_CLIENT_ID,
            client_secret: env.CONVEX_OAUTH_CLIENT_SECRET,
            grant_type: 'authorization_code',
            redirect_uri: `${url.origin}/oauth/convex/callback`,
            code,
            code_verifier: signed.v,
          }),
        });
        if (!tokenRes.ok) {
          return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { error: 'token_exchange_failed' });
        }
        const tokenData = await tokenRes.json();
        if (!tokenData?.access_token) {
          return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { error: 'token_missing' });
        }
        const ticketId = await storeOAuthTicket(env, {
          provider: 'convex',
          accessToken: String(tokenData.access_token),
          tokenType: String(tokenData.token_type || 'Bearer'),
          issuedAt: new Date().toISOString(),
        }, signed.ch);
        return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { ticket: ticketId });
      } catch {
        return callbackRedirect(signed, '/api/auth/convex/callback', signed.st, { error: 'oauth_internal_error' });
      }
    }

    if (url.pathname === '/oauth/ticket/redeem' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'INVALID_JSON' }, 400); }
      const ticket = typeof body?.ticket === 'string' ? body.ticket : '';
      const verifier = typeof body?.verifier === 'string' ? body.verifier : '';
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(ticket) || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) {
        return json({ error: 'INVALID_TICKET' }, 400);
      }
      const stub = env.ROOMS.get(env.ROOMS.idFromName('oauth:' + ticket));
      return stub.fetch('http://ticket.internal/ticket/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ verifier }),
      });
    }

    const handoff = url.pathname.match(/^\/handoff\/([a-f0-9]{64})$/);
    if (handoff && (request.method === 'PUT' || request.method === 'POST')) {
      const deliverySecret = String(env.TYPEBRIDGE_DELIVERY_SECRET || '').trim();
      const suppliedAuth = String(request.headers.get('authorization') || '').trim();
      if (!deliverySecret || !constantTimeEqual(suppliedAuth, 'Bearer ' + deliverySecret)) {
        return json({ error: 'UNAUTHORIZED' }, 401);
      }
      const room = env.ROOMS.get(env.ROOMS.idFromName('handoff:' + handoff[1]));
      return room.fetch(new Request('https://handoff.internal/payload', {
        method: request.method,
        headers: { 'content-type': 'text/plain;charset=UTF-8' },
        body: request.method === 'PUT' ? await request.text() : undefined,
      }));
    }

    const match = url.pathname.match(/^\/room\/([a-f0-9]{64})\/(desktop|request)$/);
    if (!match) return json({ error: 'NOT_FOUND' }, 404);
    return env.ROOMS.get(env.ROOMS.idFromName(match[1])).fetch(request);
  },
};

export class Room {
  constructor(ctx) { this.ctx = ctx; this.pending = new Map(); this.requests = []; }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname === 'handoff.internal') {
      if (request.method === 'PUT') {
        const existing = await this.ctx.storage.get('handoff');
        if (existing && Number(existing.expiresAt || 0) > Date.now()) return json({ error: 'ALREADY_EXISTS' }, 409);
        const text = await request.text();
        if (!text || text.length > 3001500) return json({ error: 'INVALID_TEXT' }, 400);
        const expiresAt = Date.now() + 60000;
        await this.ctx.storage.put('handoff', { text, expiresAt });
        await this.ctx.storage.setAlarm(expiresAt);
        return json({ ok: true });
      }
      const payload = await this.ctx.storage.get('handoff');
      await this.ctx.storage.deleteAll();
      if (!payload || Number(payload.expiresAt || 0) <= Date.now()) return json({ error: 'EXPIRED' }, 410);
      return new Response(payload.text, { headers: { 'cache-control': 'no-store', 'content-type': 'text/plain;charset=UTF-8' } });
    }
    if (url.hostname === 'ticket.internal') {
      if (url.pathname === '/ticket' && request.method === 'PUT') {
        const record = await request.json();
        await this.ctx.storage.put('ticket', record);
        await this.ctx.storage.setAlarm(record.expiresAt);
        return json({ ok: true });
      }
      if (url.pathname === '/ticket/redeem' && request.method === 'POST') {
        const { verifier } = await request.json();
        const record = await this.ctx.storage.get('ticket');
        await this.ctx.storage.delete('ticket');
        if (!record) return json({ error: 'TICKET_NOT_FOUND' }, 404);
        if (Date.now() > Number(record.expiresAt || 0)) return json({ error: 'TICKET_EXPIRED' }, 410);
        const challenge = await sha256Base64Url(verifier || '');
        if (!constantTimeEqual(challenge, record.clientChallenge)) return json({ error: 'INVALID_VERIFIER' }, 403);
        return json({ ok: true, data: record.payload });
      }
      return json({ error: 'NOT_FOUND' }, 404);
    }
    if (url.pathname.endsWith('/desktop') && request.headers.get('Upgrade') === 'websocket') {
      const publicKey = url.searchParams.get('key') || '';
      if (publicKey.length > 500) return json({ error: 'INVALID_KEY' }, 400);
      let digest;
      try { digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(publicKey)))].map(x => x.toString(16).padStart(2, '0')).join(''); }
      catch { return json({ error: 'INVALID_KEY' }, 400); }
      if (digest !== url.pathname.split('/')[2]) return json({ error: 'INVALID_KEY' }, 400);
      const sockets = this.ctx.getWebSockets();
      for (const old of sockets) { const info = old.deserializeAttachment(); if (!info?.verified && Date.now() - info.at > 30000) old.close(1008, 'Expired'); }
      if (sockets.length > 4) return json({ error: 'BUSY' }, 429);
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      this.ctx.acceptWebSocket(server);
      const nonce = crypto.randomUUID();
      server.serializeAttachment({ publicKey, nonce, verified: false, at: Date.now() });
      server.send(JSON.stringify({ type: 'challenge', nonce }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method !== 'POST' || !url.pathname.endsWith('/request')) return json({ error: 'NOT_FOUND' }, 404);
    const desktop = this.ctx.getWebSockets().find(socket => socket.deserializeAttachment()?.verified);
    if (!desktop) return json({ error: 'DESKTOP_OFFLINE' }, 503);
    this.requests = this.requests.filter(at => Date.now() - at < 60000);
    if (this.requests.length >= 120 || this.pending.size >= 8) return json({ error: 'RELAY_BUSY' }, 429);
    this.requests.push(Date.now());
    if (Number(request.headers.get('content-length')) > 17000000) return json({ error: 'REQUEST_TOO_LARGE' }, 413);
    const reader = request.body?.getReader();
    if (!reader) return json({ error: 'INVALID_ENVELOPE' }, 400);
    const chunks = []; let size = 0;
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length;
      if (size > 17000000) { await reader.cancel(); return json({ error: 'REQUEST_TOO_LARGE' }, 413); } chunks.push(value); }
    const body = new Uint8Array(size); let at = 0; for (const chunk of chunks) { body.set(chunk, at); at += chunk.length; }
    let envelope;
    try { envelope = JSON.parse(new TextDecoder().decode(body)); } catch { return json({ error: 'INVALID_ENVELOPE' }, 400); }
    if (!/^[a-f0-9]{32}$/.test(envelope.id) || typeof envelope.key !== 'string' || typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') return json({ error: 'INVALID_ENVELOPE' }, 400);
    if (this.pending.has(envelope.id)) return json({ error: 'DUPLICATE_REQUEST' }, 409);
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(envelope.id); resolve(json({ error: 'DESKTOP_TIMEOUT' }, 504)); }, 68000);
      this.pending.set(envelope.id, { resolve, timer, desktop });
      try { desktop.send(JSON.stringify({ type: 'request', envelope })); }
      catch { clearTimeout(timer); this.pending.delete(envelope.id); resolve(json({ error: 'DESKTOP_OFFLINE' }, 503)); }
    });
  }
  async webSocketMessage(socket, message) {
    try {
      if (typeof message !== 'string' || message.length > 1500000) { socket.close(1009, 'Message too large'); return; }
      const packet = JSON.parse(message), info = socket.deserializeAttachment();
      if (!info.verified) {
        if (packet.type !== 'authenticate' || Date.now() - info.at > 30000) { socket.close(1008, 'Authentication required'); return; }
        const key = await crypto.subtle.importKey('spki', bytes(info.publicKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
        if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(packet.signature), new TextEncoder().encode(info.nonce))) { socket.close(1008, 'Authentication failed'); return; }
        for (const old of this.ctx.getWebSockets()) if (old !== socket && old.deserializeAttachment()?.verified) old.close(1000, 'Reconnected');
        socket.serializeAttachment({ ...info, verified: true }); socket.send(JSON.stringify({ type: 'ready' })); return;
      }
      if (packet.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', ts: typeof packet.ts === 'number' ? packet.ts : Date.now() }));
        return;
      }
      if (packet.type === 'response') {
        const pending = this.pending.get(packet.envelope?.id);
        if (pending && pending.desktop === socket) { clearTimeout(pending.timer); this.pending.delete(packet.envelope.id); pending.resolve(json(packet.envelope)); }
      }
    } catch { socket.close(1008, 'Invalid packet'); }
  }
  webSocketClose(socket, code = 1000) {
    // Complete the close handshake instead of leaving the client waiting for its timeout.
    try { socket.close([1005, 1006, 1015].includes(code) ? 1000 : code, 'Connection closed'); } catch { }
    for (const [id, pending] of this.pending) if (pending.desktop === socket) {
      clearTimeout(pending.timer); this.pending.delete(id); pending.resolve(json({ error: 'DESKTOP_OFFLINE' }, 503));
    }
  }
  webSocketError(socket) { this.webSocketClose(socket); }
}
