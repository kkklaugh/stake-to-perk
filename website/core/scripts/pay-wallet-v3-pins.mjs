// Public pins are intentionally absent until a separate, independently
// verified public Preprod keeper and compiled parameterized policy exist.
// Never accept a policy, script address or keeper solely from runtime env.
export const payWalletPreviewOrigin='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
export const payWalletPublicOrigin='https://stake-to-perk-preprod.vercel.app';
export const reviewedPreviewPayWalletPin=Object.freeze({
 keeperPayment:'3c3a9145f59b5b57d597ce1f680006335bded2d09f69b3d76c4ac380',
 policy:'442f43d96203395fbaa384afbfbea147434901db7ff9b75811d367b4',
 scriptAddress:'addr_test1wpzz7s7evgpnjha65wz2l0a759r5xjgpmdllnd6cz8fk0dq62t8l3'
});
export const reviewedPublicPayWalletPin=null;
export const payWalletTermFields=Object.freeze({scheme:'dyad-pay-wallet-v3',network:'preprod',periodMs:2592000000,
 maxMandates:6,maxNetworkFeeLovelace:'1000000',sharedFloorLovelace:'2000000',confirmationBlocks:6});
const hex56=v=>typeof v==='string'&&/^[0-9a-f]{56}$/.test(v);
// Verified existing public V2 keeper; neither V3 preview nor legacy/member-
// fee policy addresses may ever be substituted for a reviewed public V3 pin.
export const existingPublicV2KeeperPayment='e67612e3ad4afeaa7bac864cdf169e37fd0ccc7e43a76d84cf44725b';
const priorPolicies=new Set(['a5b0b29a507bb148450acf5be1f40cc14278dfe2d0cc0effc624a60b','427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c',
 'ee21cdcc7d09dc0198c0683282f8f41196a94168aa06da8162b02934','314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b']);
const priorAddresses=new Set(['addr_test1wzjmpv562pamzjz9pt84hc05pnq5y7xlutgvcrhlccj2vzc4r5tsq','addr_test1wpp8gdwfvlgyz85vuljkx2tkmxkmmkzpkkdhmn9dnapuxhqc40wrj',
 'addr_test1wrhzrnwv05yacqvccp5r9qhc7sged22pdz4qdk5pv2czjdq78ch3n','addr_test1wqc5mnfs2j0e0hjaj0g4e024jktagf0ucv2wl3qht6rwswcf9gmxx']);

export function validReviewedPublicPayWalletPin(pin){
 if(!pin||!hex56(pin.keeperPayment)||!hex56(pin.policy)||!/^addr_test1w[02-9ac-hj-np-z]{52}$/.test(pin.scriptAddress??'')||
    pin.keeperPayment===reviewedPreviewPayWalletPin.keeperPayment||pin.keeperPayment===existingPublicV2KeeperPayment||priorPolicies.has(pin.policy)||priorAddresses.has(pin.scriptAddress)||pin.policy===reviewedPreviewPayWalletPin.policy||
    pin.scriptAddress===reviewedPreviewPayWalletPin.scriptAddress||typeof pin.healthEndpoint!=='string')return false;
 try{const u=new URL(pin.healthEndpoint);return u.protocol==='https:'&&/^[a-z0-9-]+\.vercel\.app$/.test(u.hostname)&&
   !u.username&&!u.password&&!u.port&&u.pathname==='/api/health'&&!u.search&&!u.hash&&u.href===pin.healthEndpoint&&
   ![new URL(payWalletPublicOrigin).hostname,new URL(payWalletPreviewOrigin).hostname,'dyad-pay-keeper-preprod.vercel.app'].includes(u.hostname);}
 catch{return false;}
}
