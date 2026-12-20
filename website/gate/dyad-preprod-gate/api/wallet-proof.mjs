import {createPublicKey, timingSafeEqual, verify} from 'node:crypto';
import cbor from 'cbor';
import {blake2b} from '@noble/hashes/blake2b';

export function paymentCredential(address) {
  if (typeof address !== 'string' || !/^(?:(?:00|20)[0-9a-f]{112}|60[0-9a-f]{56})$/.test(address)) {
    throw new Error('unsupported-testnet-payment-address');
  }
  return address.slice(2, 58);
}

function decode(input) {
  const items = cbor.decodeAllSync(input, {preferMap:true, preventDuplicateKeys:true, max_depth:8});
  if (items.length !== 1) throw new Error('invalid-cbor');
  return items[0];
}
function hex(input, max) {
  if (typeof input !== 'string' || input.length > max * 2 || !/^(?:[a-f0-9]{2})+$/i.test(input)) throw new Error('invalid-hex');
  return Buffer.from(input,'hex');
}
function equal(a,b) {
  return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.length === b.length && timingSafeEqual(a,b);
}
function matchOptionalKid(a,b,expectedAddress) {
  if(a!==undefined && b===undefined)return equal(a,expectedAddress);
  return a === undefined ? b === undefined : equal(a,b);
}
export function verifyWalletProof(proof, address, message) {
  try {
    const payment = paymentCredential(address);
    let sign1 = decode(hex(proof.signature, 4096));
    if (sign1 instanceof cbor.Tagged && sign1.tag === 18) sign1 = sign1.value;
    const key = decode(hex(proof.key, 1024));
    if (!Array.isArray(sign1) || sign1.length !== 4 || !(key instanceof Map)) return false;
    const [header, unprotected, payload, signature] = sign1;
    if (!Buffer.isBuffer(header) || !(unprotected instanceof Map) || !equal(payload,message) || !Buffer.isBuffer(signature) || signature.length !== 64) return false;
    const protectedMap = decode(header);
    if (!(protectedMap instanceof Map) || protectedMap.get(1) !== -8 ||
        !equal(protectedMap.get('address'), Buffer.from(address,'hex')) ||
        !matchOptionalKid(protectedMap.get(4), key.get(2),Buffer.from(address,'hex'))) return false;
    if ([1,2,4,'address','hashed'].some(k=>k!=='hashed'&&unprotected.has(k)) ||
        protectedMap.has(2) || protectedMap.has('hashed') ||
        (unprotected.has('hashed') && unprotected.get('hashed') !== false)) return false;
    if (key.has(-4) || key.get(1) !== 1 || key.get(3) !== -8 || key.get(-1) !== 6) return false;
    const raw = key.get(-2);
    if (!Buffer.isBuffer(raw) || raw.length !== 32 || !equal(Buffer.from(blake2b(raw,{dkLen:28})), Buffer.from(payment,'hex'))) return false;
    const publicKey = createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
    return verify(null,cbor.encode(['Signature1',header,Buffer.alloc(0),message]),publicKey,signature);
  } catch { return false; }
}
