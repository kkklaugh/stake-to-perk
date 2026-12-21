import {getVercelOidcToken} from '@vercel/oidc';
import {verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';
import {privateStore} from './shared-directory.mjs';
import {checkEvergreenState,createEvergreen,emptyEvergreen} from './evergreen-core.mjs';
import {evergreenChain} from './evergreen-chain.mjs';

const unavailable = () => Response.json({code:'directory-unavailable'},{status:503,headers:{'cache-control':'no-store'}});
const disabledStore = {read:unavailableStore,write:unavailableStore};
function unavailableStore(){throw Error('directory-store');}

export async function evergreen(req) {
  const env=process.env;
  const preview=env.VERCEL_ENV==='preview';
  const live=env.VERCEL_ENV==='production';
  const url = new URL(req.url);
  if (!preview && (!live || url.origin!=='https://stake-to-perk-preprod.vercel.app')) return unavailable();
  const key=preview?env.DYAD_EVERGREEN_PREVIEW_SECRET:env.DYAD_EVERGREEN_SECRET;
  const id=preview?env.DYAD_EVERGREEN_PREVIEW_STORE_ID:env.DYAD_EVERGREEN_STORE_ID;
  if (!/^[a-f0-9]{64}$/.test(key??'') || env.BLOB_READ_WRITE_TOKEN) return unavailable();
  const deny = [env.DYAD_CATALOG_STORE_ID,env.BLOB_STORE_ID,env.DYAD_GATE_PUBLIC_STORE_ID,env.DYAD_GATE_PREVIEW_STORE_ID,
    preview?env.DYAD_EVERGREEN_STORE_ID:env.DYAD_EVERGREEN_PREVIEW_STORE_ID];
  try {
    const oidc = /^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(id??'') &&
      !deny.some(x=>x && x.replace(/^store_/,'')===id.replace(/^store_/,'')) && await getVercelOidcToken();
    const blob = oidc && privateStore(id,oidc,{path:'dyad-evergreen-preprod/catalog-v1.json',initial:emptyEvergreen,validate:checkEvergreenState});
    // Require the isolated catalog to be initialized. All application writes then use If-Match.
    const store = blob ? {
      async read() { const record=await blob.read(); return record.version===null ? unavailableStore() : record; },
      write:blob.write
    } : disabledStore;
    return createEvergreen({store,secret:Buffer.from(key,'hex'),verifyProof:verifyWalletProof,chain:evergreenChain()})(req);
  } catch { return unavailable(); }
}
