// Isolated Cardano Preprod acceptance only. Public/main origins remain denied.
export const nativePin=Object.freeze({
 signer:'https://dyad-native-wallet-preprod.vercel.app',
 parent:'https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app',
 project:'prj_hmy6aB9OSEPxGFx52cJes1zDKoQp',
 dbHost:'aws-2-us-east-1.pooler.supabase.com',dbPort:6543,dbCaSha256:'807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa',
 enabled:true
});

export function signerStageAllowed(env,pin=nativePin){
 return pin.enabled===true&&env.VERCEL_PROJECT_ID===pin.project&&env.VERCEL_ENV==='production'&&
  env.DYAD_NATIVE_SIGNER_ORIGIN===pin.signer&&env.DYAD_NATIVE_PARENT_ORIGIN===pin.parent&&
  pin.signer!==pin.parent&&env.DYAD_NATIVE_ENABLED==='1'&&!!env.DYAD_NATIVE_DB_URL&&!!env.DYAD_NATIVE_DB_CA&&
  !!env.DYAD_NATIVE_GOOGLE_CLIENT_ID&&!!env.DYAD_NATIVE_GOOGLE_CLIENT_SECRET&&/^[a-f0-9]{64}$/.test(env.DYAD_NATIVE_TERMS_SHARED_SECRET??'');
}
