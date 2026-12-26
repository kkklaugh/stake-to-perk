// Shared deterministic wire format. Secrets remain on the user's browser.
export const PASSKEY_RP_ID='dyad-native-wallet-preprod.vercel.app';
export const PASSKEY_ORIGIN='https://'+PASSKEY_RP_ID;
const HEX=/^[0-9a-f]+$/;
const textEncoder=new TextEncoder();
const expected=['version','subject','address','credentialId','rpId','prfSalt','hkdfSalt','iv','ciphertext'];
export const isExactObject=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
export const isHex=(x,n)=>typeof x==='string'&&x.length===n&&HEX.test(x);
export function isCanonicalB64(x,max=1024,min=1){
 if(typeof x!=='string'||x.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(x)||x.length%4===1)return false;
 try{
  const decoded=atob(x.replace(/-/g,'+').replace(/_/g,'/'));
  return decoded.length>=min&&decoded.length<=max&&btoa(decoded).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')===x;
 }catch{return false;}
}
export const isSubject=x=>isCanonicalB64(x,32,32);
export const isAddress=x=>typeof x==='string'&&/^00[0-9a-f]{112}$/.test(x);
export const isCredentialId=x=>isCanonicalB64(x,1024);
export function validatePasskeyEnvelope(x){
 if(!isExactObject(x,expected)||x.version!==2||!isSubject(x.subject)||!isAddress(x.address)||!isCredentialId(x.credentialId)||x.rpId!==PASSKEY_RP_ID||!isHex(x.prfSalt,64)||!isHex(x.hkdfSalt,64)||!isHex(x.iv,24)||!isHex(x.ciphertext,96))throw Error('invalid-passkey-envelope');
 return Object.fromEntries(expected.map(k=>[k,x[k]]));
}
const aadFields=x=>[2,x.subject,x.address,x.credentialId,x.rpId,x.prfSalt,x.hkdfSalt,x.iv];
export function passkeyEnvelopeAAD(x){
 // Ciphertext does not yet exist during encryption; accept only the exact
 // metadata fields or the full validated wire object.
 const ks=expected.filter(k=>k!=='ciphertext');
 if(isExactObject(x,ks))x=validatePasskeyEnvelope({...x,ciphertext:'0'.repeat(96)});
 else x=validatePasskeyEnvelope(x);
 return textEncoder.encode(JSON.stringify(aadFields(x)));
}
export async function passkeyEnvelopeDigest(x){
 x=validatePasskeyEnvelope(x);
 const digest=await globalThis.crypto.subtle.digest('SHA-256',textEncoder.encode(JSON.stringify([...aadFields(x),x.ciphertext])));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
function message(domain,{origin,subject,sessionId,address,credentialId,flowId,challenge,envelopeDigest}){
 if(origin!==PASSKEY_ORIGIN||!isSubject(subject)||!isSubject(sessionId)||!isAddress(address)||!isCredentialId(credentialId)||!isSubject(flowId)||!isSubject(challenge)||!isHex(envelopeDigest,64))throw Error('invalid-passkey-proof');
 return textEncoder.encode(JSON.stringify([domain,origin,subject,sessionId,address,credentialId,flowId,challenge,envelopeDigest]));
}
export const passkeyEnrollmentMessage=x=>message('Dyad native passkey enrollment v2',x);
export const passkeyRecoveryMessage=x=>message('Dyad native passkey recovery v2',x);
export const passkeyRevocationMessage=x=>{
 const prefix=JSON.parse(new TextDecoder().decode(message('Dyad native passkey revocation v2',x)));
 if(!isCredentialId(x.targetId)||x.targetId===x.credentialId||!isHex(x.stateVersion,64))throw Error('invalid-revocation-target');
 return textEncoder.encode(JSON.stringify([...prefix,x.targetId,x.stateVersion]));
};
