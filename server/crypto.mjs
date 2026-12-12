import { createCipheriv, createDecipheriv, createHash, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, constants } from 'node:crypto';

export const b64 = value => Buffer.from(value).toString('base64url');
export const unb64 = value => Buffer.from(value, 'base64url');
export function newIdentity() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  return { privateKey, publicKey: b64(publicKey), room: createHash('sha256').update(publicKey).digest('hex') };
}
function seal(key, id, direction, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`TypeBridge/1/${id}/${direction}`));
  const content = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return { id, iv: b64(iv), data: b64(content) };
}
function open(key, envelope, direction) {
  if (!/^[a-f0-9]{32}$/.test(envelope.id) || typeof envelope.data !== 'string' || envelope.data.length > 17000000) throw new Error('INVALID_ENVELOPE');
  const data = unb64(envelope.data);
  const decipher = createDecipheriv('aes-256-gcm', key, unb64(envelope.iv));
  decipher.setAAD(Buffer.from(`TypeBridge/1/${envelope.id}/${direction}`));
  decipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString('utf8'));
}
export function sealRequest(publicKey, request) {
  const key = randomBytes(32), id = randomBytes(16).toString('hex');
  return { key, envelope: { ...seal(key, id, 'request', request), key: b64(publicEncrypt({
    key: unb64(publicKey), type: 'spki', format: 'der', oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING,
  }, key)) } };
}
export function openRequest(privateKey, envelope) {
  const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING }, unb64(envelope.key));
  if (key.length !== 32) throw new Error('INVALID_KEY');
  return { key, request: open(key, envelope, 'request') };
}
export const sealResponse = (key, id, response) => seal(key, id, 'response', response);
export const openResponse = (key, envelope) => open(key, envelope, 'response');
