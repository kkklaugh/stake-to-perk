const namespacePattern=/^[a-f0-9]{32}$/;
// Previous Preview deployments have the same original catalog path and may
// still accept manual Pay. New recurring authorizations must never share
// that mutable state. A fresh staging-only catalog namespace isolates all
// upgraded writers from legacy deployments.
export function evergreenAutopayScope(env){
 const preview=env.VERCEL_ENV==='preview',stage=preview&&env.VERCEL_GIT_COMMIT_REF==='staging';
 const ns=env.DYAD_AUTOPAY_CATALOG_NAMESPACE;
 const isolated=stage&&namespacePattern.test(ns??'');
 const enabled=env.DYAD_AUTOPAY_ENABLED==='1';
 const test=env.DYAD_AUTOPAY_TEST_PERIOD==='1';
 if((ns&&!isolated)||(enabled&&(!isolated||!test)))return {allowed:false,path:null,enabled:false};
 return {allowed:true,path:isolated?'dyad-evergreen-autopay-staging/'+ns+'/catalog-v1.json':'dyad-evergreen-preprod/catalog-v1.json',enabled:enabled&&isolated&&test};
}
