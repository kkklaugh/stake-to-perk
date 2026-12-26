// Session-bound wallet proof for the signing journal. Never use Google bearer
// as payload; no raw secret, no transferable authority for a different body.
const kinds={
 'pay-wallet-v3':new Set(['open','topup','withdraw','mandate','cancel','close']),
 'wallet-preparation':new Set(['prepare']),
 'stake-to-perk':new Set(['join','exit','register','delegate'])
};
export function journalIntent(envelope){
 const kind=envelope?.kind,action=kind==='pay-wallet-v3'?envelope.intent?.action:kind==='wallet-preparation'?'prepare':envelope?.action;
 if(!kinds[kind]?.has(action))throw Error('unsupported-journal-action');
 return {kind,action};
}
export function reservationMessage({origin,sessionId,address,hash,kind,action,credentialId,verificationVersion}){
 if(typeof origin!=='string'||!origin.startsWith('https://')||!/^[a-zA-Z0-9_-]{20,128}$/.test(sessionId)||!/^00[0-9a-f]{112}$/.test(address)||!/^[0-9a-f]{64}$/.test(hash)||!kinds[kind]?.has(action))throw Error('invalid-journal-proof');
 if(credentialId!==undefined||verificationVersion!==undefined){if(typeof credentialId!=='string'||! /^[A-Za-z0-9_-]{2,1366}$/.test(credentialId)||typeof verificationVersion!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(verificationVersion))throw Error('invalid-passkey-journal-proof');return new TextEncoder().encode(JSON.stringify(['Dyad native signing reservation v2',origin,sessionId,address,hash,kind,action,credentialId,verificationVersion]));}
 return new TextEncoder().encode(JSON.stringify(['Dyad native signing reservation v1',origin,sessionId,address,hash,kind,action]));
}
export const messageHex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
