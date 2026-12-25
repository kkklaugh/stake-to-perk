// Read-only classification of already verified pure tADA inputs. No transaction construction.
// The minimum is a lower bound only: actual fee, change and min-UTxO are evaluated by the unchanged builder.
export function classifyAutopayFunding(coins,{collateralLovelace,depositLovelace=null,collateralOnly=false}){
 if(depositLovelace!==null&&coins.reduce((a,b)=>a+b,0n)<depositLovelace+collateralLovelace)return 'autopay-funding-shortfall';
 const eligible=coins.filter(coin=>coin>=collateralLovelace);if(!eligible.length||(!collateralOnly&&coins.length<2))return 'autopay-collateral';
 const smallest=eligible.reduce((a,b)=>a<b?a:b);if(depositLovelace!==null&&coins.reduce((a,b)=>a+b,0n)-smallest<depositLovelace)return 'autopay-collateral';
 return null;
}
