// CIP-30 session manager. It never signs during connect or preview.
export function discoverWallets(cardano = {}) {
  return Object.entries(cardano).filter(([, w]) => typeof w?.enable === "function")
    .map(([id, w]) => ({ id, name: typeof w.name === "string" ? w.name : id }));
}
function validateAddress(address) {
  return typeof address === "string" && /^[0-9a-f]{58,}$/i.test(address) &&
    address.length % 2 === 0 && (parseInt(address.slice(0, 2), 16) & 15) === 0;
}
export function paymentKeyFromHex(address) {
  if (!validateAddress(address) || ![0, 2, 4, 6].includes(parseInt(address[0], 16))) return null;
  return address.slice(2, 58).toLowerCase();
}
function refusal(error) { return error?.code === -3 || error?.code === 4001 || error?.code === 2; }

export class WalletSession {
  #version = 0;
  current = null;

  disconnect() { this.#version++; this.current = null; }

  async connect(cardano, id) {
    this.disconnect();
    const version = this.#version;
    try {
      if (!cardano?.[id]?.enable) return { state: "missing" };
      const api = await cardano[id].enable();
      if (version !== this.#version) return { state: "cancelled" };
      const networkId = await api.getNetworkId();
      if (networkId !== 0) return { state: "wrong-network" };
      const address = await api.getChangeAddress();
      if (!validateAddress(address)) return { state: "wrong-network" };
      const utxos = (await api.getUtxos()) ?? [];
      if (version !== this.#version) return { state: "cancelled" };
      if (!Array.isArray(utxos)) throw new Error("Invalid wallet response.");
      this.current = { api, id, address: address.toLowerCase(), networkId, empty: utxos.length === 0 };
      return { state: utxos.length ? "connected" : "empty", address: this.current.address };
    } catch (error) {
      if (version !== this.#version) return { state: "cancelled" };
      return { state: id==='dyad-native'&&error?.message==='wallet-chain-unavailable' ? 'chain-unavailable' : refusal(error) ? "denied" : "error" };
    }
  }

  async snapshot({allowEmpty = false, identityOnly = false} = {}) {
    const active = this.current, version = this.#version;
    if (!active) throw new Error("Connect a testnet wallet first.");
    const networkId = await active.api.getNetworkId();
    const address = (await active.api.getChangeAddress()).toLowerCase();
    if (version !== this.#version || networkId !== 0 || address !== active.address) {
      if (version === this.#version) this.disconnect();
      throw new Error("Wallet account/network changed. Reconnect before proceeding.");
    }
    if (identityOnly) return { networkId, changeAddress: address };
    const utxos = (await active.api.getUtxos()) ?? [];
    if (!Array.isArray(utxos) || (!allowEmpty && !utxos.length)) throw new Error("No test UTxOs. Fund your Preprod wallet first.");
    return { networkId, changeAddress: address, utxos };
  }

  async sign(tx, options) {
    const active = this.current;
    await this.snapshot(options);
    if (this.current !== active) throw new Error("Wallet changed. Reconnect.");
    // Explicit second user action only, CIP-30 returns a witness set.
    return active.id==='dyad-native'?active.api.signTx(tx,true,options):active.api.signTx(tx,true);
  }
}

// CIP-30 Value encodes coin as an unsigned integer, alone or first in [coin, multiasset].
// Read only the wallet's coin field locally. Never add a separate output to this figure.
export function walletCoinValue(raw){
 if(typeof raw!=='string'||raw.length>2000000||raw.length%2||!/^[a-f0-9]+$/i.test(raw))return null;
 const tuple=raw.startsWith('82')||raw.startsWith('9f');
 const offset=tuple?2:0, head=parseInt(raw.slice(offset,offset+2),16);
 if(!(head>=0&&head<=27))return null;
 const size=head<24?0:2**(head-24), end=offset+2+size*2;
 if(tuple?!(parseInt(raw[end],16)===10||parseInt(raw[end],16)===11)||raw.length<end+2:raw.length!==end)return null;
 return size?BigInt('0x'+raw.slice(offset+2,end)).toString():String(head);
}
