const dialog=document.querySelector('#confirmModal');
const buttons=[...document.querySelectorAll('[data-proof]')];
const names={publish:'方案建立已確認',join:'訂閱加入已確認'};
let busy=false;
for(const button of buttons)button.addEventListener('click',async()=>{
 if(busy||dialog.open)return;
 const action=button.dataset.proof;
 const status=document.querySelector('[data-status="'+action+'"]');
 busy=true;buttons.forEach(x=>x.disabled=true);status.textContent='正在查詢 Preprod…';
 try{
  const res=await fetch('/api/preprod-proof/'+action,{signal:AbortSignal.timeout(12000)});
  const x=await res.json();
  if(!res.ok||x.network!=='preprod'||x.action!==action||x.status!=='included'||
      !/^[a-f0-9]{64}$/.test(x.hash)||!Number.isSafeInteger(x.block)||x.block<1)throw Error();
  const block=new Intl.NumberFormat('en-US').format(x.block);
  status.textContent='先前交易已確認 · 區塊 #'+block;
  document.querySelector('#confirmTitle').textContent=names[action];
  document.querySelector('#confirmBody').textContent='這筆先前的測試交易位於區塊 #'+block+'。本次只查驗，沒有送出新交易。';
  document.querySelector('#confirmReceipt').href='https://preprod.cardanoscan.io/transaction/'+x.hash;
  dialog.showModal();
 }catch{status.textContent='目前無法確認這筆交易，請稍後再試。';}
 finally{busy=false;buttons.forEach(x=>x.disabled=false);}
});
document.querySelector("#confirmClose").addEventListener("click",()=>dialog.close());
