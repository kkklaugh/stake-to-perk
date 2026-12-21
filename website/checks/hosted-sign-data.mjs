import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdirSync,mkdtempSync,copyFileSync,writeFileSync,symlinkSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';

// Test the built adapter with deterministic provider behavior and real Cardano
// address parsing / CIP-8 Ed25519 verification, without opening a hosted wallet.
const root=resolve(new URL('..',import.meta.url).pathname);
const require=createRequire(join(root,'google-src/package.json'));
const {Cardano}=require('@cardano-sdk/core');
const {blake2b}=require('@noble/hashes/blake2b');
const cbor=require('cbor');
mkdirSync(join(root,'.work'),{recursive:true});
const dir=mkdtempSync(join(root,'.work/hosted-sign-data-'));
const originalFetch=globalThis.fetch;
try {
  copyFileSync(join(root,'public/google/google-wallet.mjs'),join(dir,'google-wallet.mjs'));
  copyFileSync(join(root,'gate/dyad-preprod-gate/api/wallet-proof.mjs'),join(dir,'wallet-proof.mjs'));
  symlinkSync(join(root,'google-src/node_modules'),join(dir,'node_modules'),'dir');
  writeFileSync(join(dir,'utxos-browser.mjs'),"export {Cardano,Serialization} from '@cardano-sdk/core'; export const Web3Wallet={};");
  globalThis.fetch=async()=>Response.json({network:'preprod',projectId:'fixture-project'});
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const pub=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const payment=Buffer.from(blake2b(pub,{dkLen:28})).toString('hex');
  const address='00'+payment+'1'+'b'.repeat(55);
  const bech32=Cardano.Address.fromBytes(address).toBech32();
  assert.throws(()=>Cardano.Address.fromBech32(address),/Unknown letter: "b"|Invalid|bech32/i);
  const message=Buffer.from('Dyad Preprod synthetic merchant registration proof');
  let presented,calls=0,current=bech32;
  const wallet={networkId:0,cardano:{getNetworkId:async()=>0,getChangeAddress:async()=>current,
    async signData(addressBech32,payload){
      presented=addressBech32;calls++;
      const raw=Cardano.Address.fromBech32(addressBech32).toBytes();
      assert.equal(raw,address);assert.equal(payload,message.toString('hex'));
      const header=cbor.encode(new Map([[1,-8],['address',Buffer.from(raw,'hex')]]));
      const signature=sign(null,cbor.encode(['Signature1',header,Buffer.alloc(0),message]),privateKey);
      return {signature:cbor.encode([header,new Map([['hashed',false]]),message,signature]).toString('hex'),
        key:cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,pub]])).toString('hex')};
    }
  }};
  const adapter=await import(pathToFileURL(join(dir,'google-wallet.mjs')).href);
  const {verifyWalletProof}=await import(pathToFileURL(join(dir,'wallet-proof.mjs')).href);
  assert(await adapter.prepareHostedWallet());
  const api=await adapter.adapt(wallet);
  assert.equal(await api.getChangeAddress(),address);
  const proof=await api.signData(address,message.toString('hex'));
  assert.equal(presented,bech32);assert.equal(calls,1);assert(verifyWalletProof(proof,address,message));
  assert.equal(verifyWalletProof(proof,address,Buffer.from('other')),false);
  await assert.rejects(api.signData('00'+'44'.repeat(56),message.toString('hex')),/wallet-address/);
  current=Cardano.Address.fromBytes('00'+'88'.repeat(56)).toBech32();
  await assert.rejects(api.signData(address,message.toString('hex')),/wallet-changed/);
  assert.equal(calls,1);
  console.log('Hosted UTXOS signing fixture: old hex rejects, Bech32 exact address and payload succeed, server proof and account mismatch validated.');
} finally {
  globalThis.fetch=originalFetch;
  rmSync(dir,{recursive:true,force:true});
}
