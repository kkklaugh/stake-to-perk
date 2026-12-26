// Proof-only integrated nofund deployment source. Both reviewed role pins MUST
// remain null until independent review and explicit test authorization.
// Signer pin needs no self deployment ID. Parent pin after signer deploy
// requires its actual immutable deployment ID and exact Vercel team claims.
export const reviewedBootstrapSignerPin=null;
export const reviewedBootstrapParentPin=Object.freeze({
 enabled:true,
 source:'dyad-native-proof-bootstrap-integrated-v1',
 ownerSlug:'uni-ser-vity',
 ownerId:'team_6rs1KeTK7oIfAiubUPSel9pp',
 signerProjectSlug:'dyad-native-wallet-preprod',
 signerDeploymentId:'dpl_Bn8tFYdjbrkgkXq4xv5XW6RjbXAb'
});
