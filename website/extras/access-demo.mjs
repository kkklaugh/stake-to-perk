const locale=document.querySelector('#locale');
const card=document.querySelector('.gate-card');
const change=document.querySelector('#change-status');
const labels=[...document.querySelectorAll('[data-zh]')].map(node=>[node,node.textContent]);
const sections=[...document.querySelectorAll('[data-gate-state]')];
let state='locked', zh=false;
function syncLanguage(){
 let language=navigator.language?.startsWith('zh')?'zh':'en';
 try{language=localStorage.getItem('dyad-language')??language;}catch{}
 applyLanguage(language==='zh');
}
function applyLanguage(chinese){
 zh=chinese;document.documentElement.lang=zh?'zh-Hant':'en';
 document.title=zh?'會員門禁示範 · Dyad':'Membership access demo · Dyad';
 locale.textContent=zh?'EN':'中文';
 locale.lang=zh?'en':'zh-Hant';
 locale.setAttribute('aria-label',zh?'Switch to English':'切換中文');
 for(const [node,english] of labels)node.textContent=zh?node.dataset.zh:english;
}
locale.addEventListener('click',()=>{
 applyLanguage(!zh);
 try{localStorage.setItem('dyad-language',zh?'zh':'en');}catch{}
});
window.addEventListener('storage',e=>{if(e.key==='dyad-language')syncLanguage();});
change.addEventListener('click',()=>{
 state=state==='open'?'revoked':'open';
 card.toggleAttribute('data-open',state==='open');
 for(const node of sections)node.hidden=node.dataset.gateState!==state;
 document.querySelector('#join-label').hidden=state==='open';
 document.querySelector('#exit-label').hidden=state!=='open';
});
syncLanguage();
