// Optional presentation only; caller must supply an explicitly enabled,
// independently accepted preparation feature and real collateral error.
const copy={
 en:{title:'Prepare your wallet',description:'Create a separate 5 tADA collateral output in your own wallet.',collateral:'Collateral (stays yours)',change:'Available payment output',fee:'Network fee',review:'Review wallet preparation',slide:'Slide to approve preparation',pending:'Waiting for Preprod confirmation',retry:'Continue to a new subscription preview',failed:'Wallet preparation could not be verified.',cancel:'Close'},
 zh:{title:'準備錢包',description:'在自己的錢包建立一筆獨立 5 tADA 抵押。',collateral:'抵押（仍屬於你）',change:'一般付款輸出',fee:'網路手續費',review:'預覽錢包準備',slide:'滑動確認準備錢包',pending:'等待 Preprod 鏈上確認',retry:'重新預覽訂閱',failed:'無法確認錢包準備。',cancel:'關閉'}
};
const format=x=>{const n=BigInt(x),fraction=(n%1000000n).toString().padStart(6,'0').replace(/0+$/,'');return (n/1000000n).toString()+(fraction?'.'+fraction:'')+' tADA';};
export function walletPreparationView({terms,actionError,quote,state='idle',language='en'}){
 if(terms?.walletPreparationEnabled!==true||!['wallet-collateral','autopay-collateral'].includes(actionError))return null;
 const t=copy[language==='zh'?'zh':'en'];
 return {title:t.title,description:t.description,state,stateText:state==='pending'?t.pending:state==='failed'?t.failed:null,
   ...(quote?{rows:[[t.collateral,format(quote.collateralLovelace)],[t.change,format(quote.changeLovelace)],[t.fee,format(quote.feeLovelace)]]}:{}),
   primary:state==='confirmed'?t.retry:state==='review'?t.slide:state==='idle'?t.review:null,close:t.cancel};
}
