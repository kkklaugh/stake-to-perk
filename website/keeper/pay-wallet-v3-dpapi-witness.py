"""Restricted Windows Preprod V3 witness helper; no private key export/network."""
import ctypes as c, ctypes.wintypes as w, pathlib, sys, os, re, json, hashlib, time
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
PAYMENT='3c3a9145f59b5b57d597ce1f680006335bded2d09f69b3d76c4ac380'
POLICY='442f43d96203395fbaa384afbfbea147434901db7ff9b75811d367b4'
ORIGIN='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app'
ENTROPY=b'Dyad V3 independent disposable Preprod keeper only 20261226'
class BLOB(c.Structure):
    _fields_=[('cbData',w.DWORD),('pbData',c.POINTER(c.c_ubyte))]
def blob(data):
    buf=(c.c_ubyte*len(data)).from_buffer_copy(data)
    return BLOB(len(data),c.cast(buf,c.POINTER(c.c_ubyte))),buf
def unlock():
    # Only the fixed test-only folder in the real current user's local appdata.
    # Caller has separately verified owner/SYSTEM-only ACL; refuse redirects.
    local=pathlib.Path(os.environ['LOCALAPPDATA']);profile=pathlib.Path(os.environ['USERPROFILE'])
    expected=profile/'AppData'/'Local'
    if not local.is_absolute() or not profile.is_absolute() or os.path.normcase(str(local.resolve(strict=True)))!=os.path.normcase(str(expected.resolve(strict=True))):raise ValueError()
    folder=local/'DyadV3PreprodDisposable-20261226'; keyfile=folder/'v3-keeper.dpapi'
    if folder.is_symlink() or keyfile.is_symlink() or not keyfile.is_file() or os.path.normcase(str(keyfile.resolve(strict=True)))!=os.path.normcase(str(keyfile.absolute())):raise ValueError()
    data=keyfile.read_bytes()
    if not 32<len(data)<4096:raise ValueError()
    src,hold=blob(data);ent,eh=blob(ENTROPY);out=BLOB()
    crypt=c.WinDLL('crypt32',use_last_error=True);kernel=c.WinDLL('kernel32',use_last_error=True)
    crypt.CryptUnprotectData.argtypes=[c.POINTER(BLOB),c.c_void_p,c.POINTER(BLOB),c.c_void_p,c.c_void_p,w.DWORD,c.POINTER(BLOB)]
    crypt.CryptUnprotectData.restype=w.BOOL;kernel.LocalFree.argtypes=[c.c_void_p];kernel.LocalFree.restype=c.c_void_p
    if not crypt.CryptUnprotectData(c.byref(src),None,c.byref(ent),None,None,1,c.byref(out)):raise ValueError()
    try:
        if out.cbData!=32:raise ValueError()
        raw=bytearray(c.string_at(out.pbData,out.cbData))
        try:return Ed25519PrivateKey.from_private_bytes(bytes(raw))
        finally:raw[:]=b'\x00'*len(raw)
    finally:c.memset(out.pbData,0,out.cbData);kernel.LocalFree(c.cast(out.pbData,c.c_void_p));c.memset(hold,0,len(hold))
def hexn(x,n):return isinstance(x,str) and len(x)==n and re.fullmatch(r'[0-9a-f]+',x)
def main():
    if sys.platform!='win32' or len(sys.argv)!=1 or os.environ.get('DYAD_V3_KEEPER_EXPLICIT_ISOLATED_TEST')!='1':raise ValueError()
    raw=sys.stdin.buffer.read(4097)
    if len(raw)>4096:raise ValueError()
    q=json.loads(raw)
    if set(q)!=set(['network','origin','policy','keeperPayment','deployment','walletId','openTxHash','shop','nonce','hash','until']):raise ValueError()
    if q['network']!='preprod' or q['origin']!=ORIGIN or q['policy']!=POLICY or q['keeperPayment']!=PAYMENT:raise ValueError()
    for field,n in [('deployment',40),('walletId',64),('openTxHash',64),('shop',32),('hash',64)]:
        if not hexn(q[field],n):raise ValueError()
    if not isinstance(q['nonce'],str) or not re.fullmatch(r'(0|[1-9][0-9]{0,15})',q['nonce']) or int(q['nonce'])>=9007199254740991:raise ValueError()
    for field,env in [('deployment','DEPLOYMENT_SHA'),('walletId','WALLET_ID'),('openTxHash','OPEN_TX'),('shop','SHOP'),('nonce','NONCE'),('hash','EXACT_HASH')]:
        if q[field]!=os.environ.get('DYAD_V3_KEEPER_'+env):raise ValueError()
    now=int(time.time()*1000)
    if type(q['until']) is not int or not now+10000<q['until']<=now+3600000 or str(q['until'])!=os.environ.get('DYAD_V3_KEEPER_UNTIL_MS'):raise ValueError()
    key=unlock();pub=key.public_key().public_bytes(serialization.Encoding.Raw,serialization.PublicFormat.Raw)
    if hashlib.blake2b(pub,digest_size=28).hexdigest()!=PAYMENT:raise ValueError()
    body=bytes.fromhex(q['hash']);sig=key.sign(body);key.public_key().verify(sig,body)
    sys.stdout.write('a10081825820'+pub.hex()+'5840'+sig.hex())
if __name__=='__main__':
    try:main()
    except Exception:sys.stderr.write('v3-dpapi-witness-unavailable\n');sys.exit(1)
