import {discoverWallets,walletCoinValue} from '/wallet.mjs';
import {displayWalletAddress} from '/wallet-address.mjs';

export function walletControls({session,connect,disconnect,recheck,t,hosted,legacyHosted,nativeSameTab}) {
  const get = id=>document.getElementById(id);
  const widget = get('wallet-widget');
  const trigger = get('wallet-toggle');
  const popover = get('wallet-popover');
  const chooser = get('wallet-chooser');
  const choices = get('wallet-choices');
  const copyStatus = get('wallet-copy-status');
  const hostedButton=get('wallet-google');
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
    if(id===hosted?.id) return t(current?.api?.nativeHandoffReadOnly?'nativeSameTabLabel':'googleName');
    if(id===legacyHosted?.id)return 'UTXOS';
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
    const providers=discoverWallets(window.cardano);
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
    if(hosted?.id==='dyad-native'&&nativeSameTab?.()){
      const other=document.createElement('button');other.type='button';other.className='wallet-choice';other.textContent=t('nativeSameTabSwitch');other.onclick=()=>void connect(hosted.id,{switchWallet:true});choices.append(other);
    }
    if(legacyHosted){
      const legacy=document.createElement('button');legacy.type='button';legacy.className='wallet-choice';legacy.textContent='UTXOS · Legacy';legacy.onclick=async()=>{if(await legacyHosted.prepare())void connect(legacyHosted.id);};choices.append(legacy);
    }
    if (!providers.length&&!legacyHosted) {
      const empty=document.createElement('p');
      empty.className='wallet-no-extension';
      empty.textContent=t('missing');
      choices.append(empty);
    }
  }
  function paintHosted() {
    if (!hostedButton || !hosted) return;
    hostedButton.disabled=hostedState!=='ready'||state==='connecting';
    hostedButton.setAttribute('aria-busy',String(hostedState==='loading'));
    get('wallet-google-state').textContent=hostedState==='ready'?'↗':'';
    const feedback=get('wallet-google-feedback');
    feedback.hidden=hostedState!=='loading'&&hostedState!=='unavailable';
    feedback.textContent=feedback.hidden?'':t(hostedState==='loading'?'googleComing':'googleUnavailable');
  }
  async function prepareHostedChoice() {
    if (!hosted || !hostedButton || hostedState==='loading' || hostedState==='ready') return;
    hostedState='loading';
    paintHosted();
    try { hostedState=await hosted.prepare()?'ready':'unavailable'; }
    catch { hostedState='unavailable'; }
    paintHosted();
    if(chooser.open)paintChoices();
  }
  if(hostedButton) hostedButton.onclick=()=>{
    if (hostedState!=='ready'||state==='connecting') return;
    selected=t('googleName');
    void connect(hosted.id);
  };
  function showChooser() {
    show(false);
    selected='';
    paintChoices();
    if (!chooser.open) chooser.showModal();
    paintStatus();
    trigger.setAttribute('aria-expanded','true');
    const focus=document.body.classList.contains('v2-shell')&&document.body.dataset.v2Input==='pointer'
      ?get('wallet-chooser-title'):((!hostedButton?.disabled&&hostedButton) || choices.querySelector('button') || get('wallet-close'));
    focus.focus({preventScroll:true});
    void prepareHostedChoice();
  }
  function paintStatus() {
    const message=get('wallet-message');
    message.hidden=state==='noWallet'||state==='connected';
    message.textContent=message.hidden?'':t(state)+(state==='connecting' && selected ? ' · '+selected : '');
    for (const button of choices.querySelectorAll('button')) button.disabled=state==='connecting';
    paintHosted();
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
    connected() {
      if (chooser.open) chooser.close();
      show(false);
    }
  };
}
