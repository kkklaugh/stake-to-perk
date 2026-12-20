import {discoverWallets,walletCoinValue} from '/wallet.mjs';
import {displayWalletAddress} from '/wallet-address.mjs';

export function walletControls({session,connect,disconnect,recheck,t}) {
  const get = id=>document.getElementById(id);
  const widget = get('wallet-widget');
  const trigger = get('wallet-toggle');
  const popover = get('wallet-popover');
  const chooser = get('wallet-chooser');
  const choices = get('wallet-choices');
  const copyStatus = get('wallet-copy-status');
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
  function show(next,pin=false) {
    open = Boolean(next && current);
    pinned = open && pin;
    popover.hidden = !open;
    trigger.setAttribute('aria-expanded',String(open || chooser.open));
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
    if (!providers.length) {
      const empty=document.createElement('p');
      empty.className='wallet-no-extension';
      empty.textContent=t('missing');
      choices.append(empty);
    }
  }
  function showChooser() {
    show(false);
    selected='';
    paintChoices();
    if (!chooser.open) chooser.showModal();
    paintStatus();
    trigger.setAttribute('aria-expanded','true');
    (choices.querySelector('button') || get('wallet-close')).focus();
  }
  function paintStatus() {
    const message=get('wallet-message');
    message.hidden=state==='noWallet'||state==='connected';
    message.textContent=message.hidden?'':t(state)+(state==='connecting' && selected ? ' · '+selected : '');
    for (const button of choices.querySelectorAll('button')) button.disabled=state==='connecting';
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
      trigger.textContent=provider || t(walletState==='changed'?'reconnect':'connect');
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
      show(true,true);
    }
  };
}
