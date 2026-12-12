const byId = id => document.getElementById(id);
const status = byId('status');
const utf8 = new TextEncoder();
const decode = value => Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), ch => ch.charCodeAt(0));
const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
let session = null, objectUrl = null, timer = null, currentReading = null;

function hide() {
  byId('pair').hidden = true;
  byId('qr').removeAttribute('src');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
}

async function refresh(active) {
  if (active !== session) return;
  try {
    const res = await fetch('/state', { headers: { authorization: 'Bearer '+active.readCode }, cache:'no-store', signal:AbortSignal.timeout(25000) });
    if (res.status === 401) throw Error('Access code not recognized.');
    if (!res.ok) throw Error('The review computer is offline. This page will retry.');
    const [iv, sealed] = (await res.text()).split('.');
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)}, active.key, decode(sealed));
    const body = JSON.parse(new TextDecoder().decode(plain));
    if (active !== session) return;
    if (!Number.isFinite(body.expiresAt) || body.expiresAt <= Date.now()) throw Error('Waiting for a fresh pairing code.');
    if (currentReading !== body.expiresAt || !objectUrl) {
      hide(); objectUrl = URL.createObjectURL(new Blob([decode(body.png)],{type:'image/png'}));
      byId('qr').src = objectUrl; currentReading = body.expiresAt;
    }
    byId('pair').hidden = false;
    const received = Number(body.receivedAt);
    byId('received').textContent = received > 0 ? 'Last confirmed insertion on the review computer: '+new Date(received*1000).toLocaleTimeString() : 'Waiting for the first desktop insertion.';
    status.textContent = 'Review computer online.';
  } catch (err) {
    if (active !== session) return;
    hide(); status.textContent = ['Access code not recognized.','The review computer is offline. This page will retry.','Waiting for a fresh pairing code.'].includes(err.message)?err.message:'Could not verify the computer response.';
  }
  if (active === session) timer = setTimeout(()=>refresh(active), 5000);
}

document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault(); clearTimeout(timer); session=null; hide();
  const field=byId('code'), code=field.value.trim(); field.value='';
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {status.textContent='Access code not recognized.';return;}
  status.textContent = 'Connecting to the review computer...';
  const readCode=base64url(await crypto.subtle.digest('SHA-256',utf8.encode('TypeBridge review read '+code)));
  const key=await crypto.subtle.importKey('raw',decode(code),'AES-GCM',false,['decrypt']);
  session={key,readCode}; refresh(session);
});
