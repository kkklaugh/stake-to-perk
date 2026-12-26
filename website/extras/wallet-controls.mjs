import {discoverWallets,walletCoinValue} from '/wallet.mjs';
import {displayWalletAddress} from '/wallet-address.mjs';

export function walletControls({session,connect,disconnect,recheck,t,hosted,legacyHosted=null}) {
  const get = id=>document.getElementById(id);
  const widget = get('wallet-widget');
  const trigger = get('wallet-toggle');
  const popover = get('wallet-popover');
  const chooser = get('wallet-chooser');
  const choices = get('wallet-choices');
  const copyStatus = get('wallet-copy-status');
  const hostedButton=get('wallet-google');
  const nativeSwitch=get('wallet-google-switch'),legacyButton=get('wallet-utxos-legacy'),legacyNote=get('wallet-utxos-note');
  let transactionOnly=false,legacyState='idle';
  let hostedState='idle';
  let open = false;
  let pinned = false;
  let current;
  let balance;
  let address;
  let state = 'noWallet';
  let selected = '';
  let copyResult;
  let language;

  function name(id) {
    if(id===hosted?.id) return t(hosted.native?'nativeSameTabLabel':'googleName');
    if(id===legacyHosted?.id)return t('nativeLegacyName');
    return discoverWallets(window.cardano).find(wallet=>wallet.id===id)?.name || id;
  }
  function number(value) {
    const coin = BigInt(value);
    const locale = document.documentElement.lang;
    const whole = new Intl.NumberFormat(locale).format(coin / 1000000n);
    const decimals = (coin % 1000000n).toString().padStart(6,'0').replace(/0+$/,'');
    const point = new Intl.NumberFormat(locale).formatToParts(1.1).find(part=>part.type==='decimal')?.value || '.';
    return whole+(decimals ? point+decimals : '')+' tADA';
  }
  function paintBalance() {
    get('wallet-balance').textContent = balance?.coin != null ? number(balance.coin)
      : t(balance?.busy ? 'checking' : 'balanceUnavailable');
  }
  let popoverMotion;
  function show(next,pin=false) {
    const wasOpen=open;
    open = Boolean(next && current);
    pinned = open && pin;
    trigger.setAttribute('aria-expanded',String(open || chooser.open));
    // When changing wallets, hide the previous account immediately. Cosmetic
    // transitions must never keep stale identity data visible or interactive.
    if(!current){
      popoverMotion?.cancel();popoverMotion=null;popover.hidden=true;popover.inert=true;
      return;
    }
    if(wasOpen!==open){
      const wasHidden=popover.hidden;
      const style=wasHidden?null:((s)=>({opacity:s.opacity,transform:s.transform}))(getComputedStyle(popover));
      const previous=popoverMotion;popoverMotion=null;previous?.cancel();
      popover.inert=!open;
      if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof popover.animate!=='function'){
        popover.hidden=!open;
      }else{
        popover.hidden=false;
        const motion=popover.animate([
          {opacity:wasHidden?0:Number(style.opacity),transform:wasHidden?'translateY(-7px) scale(.985)':style.transform},
          {opacity:open?1:0,transform:open?'translateY(0) scale(1)':'translateY(-7px) scale(.985)'}
        ],{duration:open?235:190,easing:'cubic-bezier(.2,.75,.25,1)',fill:'both'});
        popoverMotion=motion;motion.onfinish=()=>{if(popoverMotion!==motion)return;popoverMotion=null;popover.hidden=!open;motion.cancel();};
      }
    }else if(!popoverMotion){popover.hidden=!open;popover.inert=!open;}
    if (open) void readBalance();
  }

  async function readBalance() {
    const active = current;
    if (!active || balance?.busy || (balance && Date.now()-balance.checkedAt < 30000)) return;
    const pending = balance = {busy:true};
    paintBalance();
    let timer;
    try {
      const coin = await Promise.race([
        (async()=>{
          if (!await recheck(active)) return null;
          return walletCoinValue(await active.api.getBalance());
        })(),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),8000);})
      ]);
      if (balance !== pending || current !== active || (coin !== null && !await recheck(active))) return;
      pending.coin = coin;
    } catch {
      pending.coin = null;
    } finally {
      clearTimeout(timer);
      pending.busy=false;
      pending.checkedAt=Date.now();
      if (balance===pending && current===active) paintBalance();
    }
  }

  function paintChoices() {
    const providers=discoverWallets(window.cardano).filter(wallet=>(!hosted?.native||wallet.id!==hosted.id)&&wallet.id!==legacyHosted?.id);
    choices.replaceChildren(...providers.map(wallet=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='wallet-choice';
      const icon=document.createElement('span');
      icon.className='wallet-icon';
      icon.setAttribute('aria-hidden','true');
      icon.textContent=wallet.name.slice(0,2).toUpperCase();
      const label=document.createElement('span');
      const sameName=providers.filter(item=>item.name===wallet.name).length>1;
      label.textContent=sameName ? wallet.name+' · '+wallet.id : wallet.name;
      const installed=document.createElement('span');
      installed.className='wallet-choice-meta';
      installed.textContent=t('installed');
      button.append(icon,label,installed);
      button.onclick=()=>{
        selected=wallet.name;
        void connect(wallet.id);
      };
      return button;
    }));
    if (!providers.length) {
      const empty=document.createElement('p');
      empty.className='wallet-no-extension';
      empty.textContent=t('missing');
      choices.append(empty);
    }
  }
  function paintHosted() {
    if (!hostedButton || !hosted) return;
    const native=hosted.native===true,transactions=native&&transactionOnly;
    hostedButton.hidden=transactions;
    hostedButton.classList.toggle('native-google-primary',native);
    hostedButton.disabled=transactions||hostedState!=='ready'||state==='connecting'||state==='nativeSameTabReturning';
    hostedButton.setAttribute('aria-busy',String(hostedState==='loading'));
    if(native&&get('wallet-google-label'))get('wallet-google-label').textContent=t('nativeGoogleSignIn');
    get('wallet-google-state').textContent=hostedState==='ready'?(native?t('nativeReadBadge'):'↗'):'';
    const feedback=get('wallet-google-feedback');
    feedback.hidden=transactions||hostedState!=='loading'&&hostedState!=='unavailable';
    feedback.textContent=feedback.hidden?'':t(native?(hostedState==='loading'?'nativeGoogleComing':'nativeGoogleUnavailable'):(hostedState==='loading'?'googleComing':'googleUnavailable'));
    if(nativeSwitch){nativeSwitch.hidden=!native||transactions||hostedState!=='ready'||!hosted.canSwitch?.();nativeSwitch.disabled=state==='connecting'||state==='nativeSameTabReturning';}
    if(get('wallet-native-explain'))get('wallet-native-explain').hidden=!native||transactions;
    if(get('wallet-extension-label'))get('wallet-extension-label').hidden=!native;
    if(get('wallet-transaction-note'))get('wallet-transaction-note').hidden=!transactions;
  }
  function paintLegacy(){
    if(!legacyButton||!legacyNote)return;
    const supported=Boolean(hosted?.native&&legacyHosted);
    legacyButton.hidden=legacyNote.hidden=!supported;
    legacyButton.disabled=!supported||legacyState!=='ready'||state==='connecting'||state==='nativeSameTabReturning';
    legacyButton.setAttribute('aria-busy',String(supported&&legacyState==='loading'));
    legacyNote.textContent=supported?t(legacyState==='loading'?'nativeLegacyLoading':legacyState==='unavailable'?'nativeLegacyUnavailable':'nativeLegacyNote'):'';
  }
  async function prepareLegacyChoice(){
    if(!hosted?.native||!legacyHosted||legacyState==='ready'||legacyState==='loading')return;
    legacyState='loading';paintLegacy();
    try{legacyState=await legacyHosted.prepare()?'ready':'unavailable';}catch{legacyState='unavailable';}paintLegacy();
  }
  if(legacyButton)legacyButton.onclick=()=>{
    if(!legacyHosted||legacyButton.hidden||legacyButton.disabled||legacyState!=='ready'||state==='connecting'||state==='nativeSameTabReturning')return;
    selected=t('nativeLegacyChoice');void connect(legacyHosted.id,{legacyWallet:true});
  };
  async function prepareHostedChoice() {
    if (!hosted || !hostedButton || hostedState==='loading' || hostedState==='ready') return;
    hostedState='loading';
    paintHosted();
    try { hostedState=await hosted.prepare()?'ready':'unavailable'; }
    catch { hostedState='unavailable'; }
    paintHosted();
  }
  if(hostedButton) hostedButton.onclick=()=>{
    if (hostedState!=='ready'||state==='connecting') return;
    if(hosted.native&&transactionOnly)return;
    selected=t(hosted.native?'nativeGoogleSignIn':'googleName');
    void connect(hosted.id);
  };
  if(nativeSwitch)nativeSwitch.onclick=()=>{if(hosted?.native&&!transactionOnly&&!nativeSwitch.disabled&&!nativeSwitch.hidden){selected=t('nativeSameTabSwitch');void connect(hosted.id,{switchWallet:true});}};
  function showChooser({transactionsOnly=false}={}) {
    transactionOnly=Boolean(hosted?.native&&transactionsOnly);
    show(false);
    selected='';
    paintChoices();
    if (!chooser.open) chooser.showModal();
    paintStatus();
    trigger.setAttribute('aria-expanded','true');
    const focus=document.body.classList.contains('v2-shell')&&document.body.dataset.v2Input==='pointer'
      ?get('wallet-chooser-title'):((hosted?.native&&!transactionOnly&&!hostedButton?.disabled&&hostedButton)||choices.querySelector('button') || (!hostedButton?.disabled&&hostedButton) || (!legacyButton?.disabled&&!legacyButton?.hidden&&legacyButton) || get('wallet-close'));
    focus.focus({preventScroll:true});
    if(!transactionOnly)void prepareHostedChoice();
    void prepareLegacyChoice();
  }
  function paintStatus() {
    const message=get('wallet-message');
    message.hidden=state==='noWallet'||state==='connected';
    message.textContent=message.hidden?'':t(state)+(state==='connecting' && selected ? ' · '+selected : '');
    for (const button of choices.querySelectorAll('button')) button.disabled=state==='connecting';
    paintHosted();paintLegacy();
  }
  trigger.onclick = ()=>{
    if (!current) showChooser();
    else if (open && pinned) show(false);
    else show(true,true);
  };
  widget.addEventListener('pointerenter',event=>{
    if (current && event.pointerType==='mouse' && !chooser.open && !pinned) show(true);
  });
  widget.addEventListener('pointerleave',event=>{
    if (event.pointerType==='mouse' && !pinned && !popover.contains(document.activeElement)) show(false);
  });
  widget.addEventListener('focusout',event=>{
    if (open && !pinned && !widget.contains(event.relatedTarget) && !widget.matches(':hover')) show(false);
  });
  document.addEventListener('pointerdown',event=>{
    if (open && !widget.contains(event.target)) show(false);
  });
  document.addEventListener('keydown',event=>{
    if (open && event.key==='Escape' && !chooser.open) {
      event.preventDefault();
      show(false);
      trigger.focus();
    }
  });
  get('wallet-close').onclick=()=>chooser.close();
  chooser.addEventListener('click',event=>{
    if (event.target!==chooser) return;
    const box=chooser.getBoundingClientRect();
    if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) chooser.close();
  });
  chooser.addEventListener('close',()=>{
    if (state==='connecting') disconnect();
    trigger.setAttribute('aria-expanded',String(open));
    trigger.focus();
  });
  get('wallet-switch').onclick=showChooser;
  get('wallet-disconnect').onclick=()=>{
    disconnect();
    trigger.focus();
  };
  get('wallet-copy').onclick=async()=>{
    const active=current;
    const copyAddress=address;
    if (!active || !copyAddress || !await recheck(active) || active!==current) return;
    try {
      await navigator.clipboard.writeText(copyAddress);
      if (current===active) copyResult='copied';
    } catch {
      if (current===active) copyResult='copyFailed';
    }
    copyStatus.hidden=!copyResult;
    copyStatus.textContent=copyResult?t(copyResult):'';
  };

  return {
    render({walletState,memberState,creatorState,settingsState,merchantPage}) {
      state=walletState;
      if (current!==session.current) {
        current=session.current;
        balance=null;
        address=current ? displayWalletAddress(current.address) : '';
        copyResult=null;
        show(false);
      }
      const provider=current ? name(current.id) : '';
      trigger.textContent=provider || t(walletState==='nativeSameTabReturning'?'nativeSameTabReturning':walletState==='changed'?'reconnect':'connect');
      trigger.disabled=walletState==='nativeSameTabReturning';trigger.setAttribute('aria-busy',String(walletState==='nativeSameTabReturning'));
      trigger.setAttribute('aria-haspopup',current?'false':'dialog');
      trigger.setAttribute('aria-controls',current?'wallet-popover':'wallet-chooser');
      get('wallet-provider-name').textContent=provider;
      get('wallet-address').textContent=address.length>24 ? address.slice(0,14)+'…'+address.slice(-7) : address;
      get('wallet-address').title=address;
      get('wallet-member').hidden=merchantPage;
      get('member-status').textContent=t(memberState);
      get('creator-status').textContent=t(creatorState);
      get('settings-status').textContent=settingsState?t(settingsState):'';
      get('wallet-close').setAttribute('aria-label',t('closeWallet'));
      copyStatus.hidden=!copyResult;
      copyStatus.textContent=copyResult?t(copyResult):'';
      if (chooser.open && language!==document.documentElement.lang) paintChoices();
      language=document.documentElement.lang;
      paintStatus();
      paintBalance();
    },
    transactionChooser(){showChooser({transactionsOnly:true});},
    connected() {
      if (chooser.open) chooser.close();
      show(false);
    }
  };
}
