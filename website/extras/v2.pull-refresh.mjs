const START_SLOP=7;
const TRIGGER_DISTANCE=96;
const MAX_TRAVEL=69;
const MAX_STRETCH=126;
const RETURN_MS=420;
const EDITING='input,textarea,select,[contenteditable]:not([contenteditable=false])';
const ACTIVE_EDITING='input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,select,[contenteditable]:not([contenteditable=false])';
const INTERACTIVE='a,button,label,video,audio,canvas,iframe,[role=slider],[data-no-pull-refresh],'+EDITING;
const FLOW=':scope > :is(#browse-view,#merchant-workspace,#technology-view,#settings-view,#evergreen-feedback,#native-read-banner):not([hidden])';

function resistedTravel(distance){
  return Math.min(MAX_STRETCH,.57*distance/(1+distance/470));
}

// Native Safari has a local rubber-band edge affordance. Leave the bottom of
// that scroller entirely alone; browsers without that affordance use the same
// restrained content translation as the top, without any refresh.
const supportsNativeAppleBounce=()=>globalThis.CSS?.supports?.('-webkit-touch-callout','none')===true;

export function bindPullRefresh({media,indicator,header,surface,text,status,getAction}){
  let gesture=null,runningKey=null,returnTimer=null;
  const label=indicator.querySelector('[data-pull-label]');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const nativeBottom=supportsNativeAppleBounce();
  const scroller=()=>document.scrollingElement??document.documentElement;
  const context=()=>location.pathname+location.search;
  function atEdge(target,edge){
    if((window.visualViewport?.scale??1)>1.02)return false;
    const root=scroller(),near=n=>Math.abs(n)<=1.5;
    const boundary=el=>edge==='top'?el.scrollTop:el.scrollHeight-el.clientHeight-el.scrollTop;
    if(!near(boundary(root)))return false;
    for(let el=target;el&&el!==root;el=el.parentElement){
      if(el.scrollHeight>el.clientHeight+1&&/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)&&!near(boundary(el)))return false;
    }
    return true;
  }
  function blocked(){
    return Boolean(document.hidden||document.body.classList.contains('mobile-keyboard-open')||
      document.activeElement?.matches(ACTIVE_EDITING)||
      document.activeElement?.matches('.v2-pull-control:focus-visible')&&document.body.dataset.v2Input!=='pointer'||
      document.querySelector('dialog[open],#wallet-popover:not([hidden]):not([inert])')||
      window.getSelection()?.toString()||(window.visualViewport?.scale??1)>1.02);
  }
  function clearSurface(){
    clearTimeout(returnTimer);returnTimer=null;
    delete surface.dataset.edgeState;
    surface.style.removeProperty('--v2-edge-offset');
  }
  function settleSurface(animate=true){
    if(!surface.dataset.edgeState)return;
    if(!animate||reduced.matches||!media.matches){clearSurface();return;}
    if(surface.dataset.edgeState==='returning')return;
    surface.dataset.edgeState='returning';
    surface.style.setProperty('--v2-edge-offset','0px');
    returnTimer=setTimeout(clearSurface,RETURN_MS+50);
  }
  function currentOffset(){
    const active=surface.querySelector(FLOW);
    if(!active)return 0;
    const style=getComputedStyle(active).transform;
    try{return style==='none'?0:new DOMMatrixReadOnly(style).m42;}
    catch{return 0;}
  }
  function displace(distance){
    // Keep original layout dimensions, fixed chrome, wallet menus and modal
    // layers unchanged. This transform is on flow siblings only.
    if(reduced.matches){clearSurface();return;}
    clearTimeout(returnTimer);returnTimer=null;
    surface.dataset.edgeState='dragging';
    surface.style.setProperty('--v2-edge-offset',distance+'px');
  }
  function show(state,travel=0){
    indicator.dataset.state=state;
    indicator.style.setProperty('--pull-travel',travel+'px');
    if(state!=='idle'){
      indicator.style.setProperty('--pull-anchor',Math.max(0,header.getBoundingClientRect().bottom)+'px');
      const next=text(state==='running'?'pullRefreshing':state==='armed'?'pullRelease':'pullRefresh');
      if(label.textContent!==next)label.textContent=next;
    }
  }
  function reset(immediate=false){
    gesture=null;
    settleSurface(immediate!==true);
    if(!runningKey)show('idle');
  }
  function sync(){
    const action=media.matches?getAction():null;
    const interruption=blocked();
    document.documentElement.toggleAttribute('data-v2-pull-refresh',Boolean(action));
    if(gesture&&(!media.matches||gesture.context!==context()||gesture.key&&
      (!action||gesture.key!==action.key||!action.canRun)||interruption))reset(interruption);
    else if(interruption&&surface.dataset.edgeState)clearSurface();
    if(runningKey)show(action?.key===runningKey&&!interruption?'running':'idle',48);
  }
  function start(event){
    if(!media.matches||event.defaultPrevented||event.touches.length!==1||blocked()){
      reset(blocked());return;
    }
    const target=event.target.nodeType===1?event.target:event.target.parentElement;
    if(!target||target.closest(INTERACTIVE)||(!surface.contains(target)&&!header.contains(target)))return;
    const top=atEdge(target,'top'),bottom=!nativeBottom&&atEdge(target,'bottom');
    if(!top&&!bottom)return;
    const action=getAction();
    const {identifier,clientX,clientY}=event.touches[0];
    gesture={identifier,clientX,clientY,target,top,bottom,
      key:top&&!runningKey&&action?.canRun?action.key:null,
      context:context(),edge:null,bias:0,armed:false};
  }
  function move(event){
    if(!gesture)return;
    if(event.touches.length!==1||blocked()){
      reset(blocked());return;
    }
    const touch=event.touches[0];
    if(touch.identifier!==gesture.identifier){reset();return;}
    const dx=Math.abs(touch.clientX-gesture.clientX),dy=touch.clientY-gesture.clientY;
    if(!gesture.edge){
      if(dx>=START_SLOP&&dx>Math.abs(dy)*.78){reset();return;}
      if(Math.abs(dy)<START_SLOP||Math.abs(dy)<dx*1.3)return;
      const edge=dy>0?'top':'bottom';
      if(!gesture[edge]||!atEdge(gesture.target,edge)||!event.cancelable){reset();return;}
      gesture.edge=edge;
      const existing=currentOffset();
      gesture.bias=Math.max(0,(edge==='top'?1:-1)*existing);
    }
    if(!atEdge(gesture.target,gesture.edge)||!event.cancelable){reset();return;}
    // This native touch stream is exclusively claimed after axis/edge
    // checks. Let normal scroll, inertia and unclaimed taps stay native.
    event.preventDefault();
    const direction=gesture.edge==='top'?1:-1;
    const distance=Math.max(0,dy*direction);
    const travel=distance>0?Math.min(MAX_STRETCH,gesture.bias+resistedTravel(distance)):0;
    displace(direction*travel);
    gesture.armed=gesture.edge==='top'&&Boolean(gesture.key)&&distance>=TRIGGER_DISTANCE;
    if(gesture.edge==='top'&&gesture.key&&!runningKey)
      show(distance>0?gesture.armed?'armed':'dragging':'idle',Math.min(MAX_TRAVEL,travel));
  }
  async function end(event){
    if(!gesture)return;
    if(!Array.from(event.changedTouches).some(touch=>touch.identifier===gesture.identifier))return;
    const attempt=gesture;gesture=null;
    const interruption=blocked();
    settleSurface(!interruption);
    const action=getAction();
    if(!attempt.armed||runningKey||interruption||!atEdge(attempt.target,'top')||
      !media.matches||!action?.canRun||attempt.key!==action.key||attempt.context!==context()){
      if(!runningKey)show('idle');
      return;
    }
    runningKey=action.key;
    // Content returns to its ordinary position at once, independent of
    // completion of the existing asynchronous read.
    show('running',48);
    status.textContent=text('pullRefreshing');
    let failed=false;
    try{await action.run();}
    catch{failed=true;}
    finally{
      runningKey=null;
      status.textContent=failed?text('updateFailed'):'';
      show('idle');
    }
  }
  function onMedia(){
    reset(true);
    document.removeEventListener('touchstart',start);
    document.removeEventListener('touchmove',move);
    document.removeEventListener('touchend',end);
    document.removeEventListener('touchcancel',reset);
    if(media.matches){
      document.addEventListener('touchstart',start,{passive:true});
      document.addEventListener('touchmove',move,{passive:false});
      document.addEventListener('touchend',end,{passive:true});
      document.addEventListener('touchcancel',reset,{passive:true});
    }
    sync();
  }
  // A keyboard or assistive-technology activation still goes through the
  // original button. If a loading/hidden button loses focus, move predictably
  // to the current title instead of leaving keyboard focus on the page body.
  document.addEventListener('focusin',event=>{
    if(event.target.matches?.(ACTIVE_EDITING))reset(true);
  });
  document.addEventListener('click',event=>{
    const control=event.target.closest?.('.v2-pull-control');
    if(media.matches&&control&&event.detail===0){
      setTimeout(()=>{
        const active=document.activeElement;
        if(active===document.body||active===control&&(control.disabled||control.closest('[hidden]')))
          document.getElementById('shell-title')?.focus({preventScroll:true});
      },0);
    }
  },true);
  // Programmatic focus inherits pointer input (for example, showModal's
  // implicit back-button focus). Restore keyboard modality before the UA
  // handles the next actual key or assistive activation.
  const usePointer=()=>{document.body.dataset.v2Input='pointer';};
  document.addEventListener('pointerdown',usePointer,{capture:true,passive:true});
  document.addEventListener('touchstart',usePointer,{capture:true,passive:true});
  document.addEventListener('keydown',event=>{
    if(!['Shift','Control','Alt','Meta'].includes(event.key))
      document.body.dataset.v2Input='keyboard';
  },true);
  document.addEventListener('click',event=>{
    if(event.isTrusted&&event.detail===0&&!event.pointerType)document.body.dataset.v2Input='keyboard';
  },true);
  document.addEventListener('visibilitychange',()=>reset(true));
  window.addEventListener('orientationchange',()=>reset(true));
  window.visualViewport?.addEventListener('resize',()=>{if(blocked())reset(true);});
  reduced.addEventListener('change',()=>{if(reduced.matches)clearSurface();});
  media.addEventListener('change',onMedia);
  onMedia();
  return sync;
}
