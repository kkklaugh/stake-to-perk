import {bech32} from '@scure/base';

export function displayWalletAddress(hex) {
  if (!/^[0-7]0(?:[0-9a-f]{2}){28,63}$/.test(hex)) return hex;
  const bytes = Uint8Array.from(hex.match(/../g),byte=>Number.parseInt(byte,16));
  return bech32.encode('addr_test',bech32.toWords(bytes),160);
}
