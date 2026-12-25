const START_SLOP=7;
const TRIGGER_DISTANCE=96;
const MAX_TRAVEL=69;
const EDITING='input,textarea,select,[contenteditable]:not([contenteditable=false])';
const ACTIVE_EDITING='input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,select,[contenteditable]:not([contenteditable=false])';
const INTERACTIVE='a,button,summary,label,video,audio,canvas,iframe,[role=slider],[data-no-pull-refresh],'+EDITING;

// Touch stays native until a downward tug starts at the top. A move beginning
// lower on the page may scroll all the way up, but it cannot arm refresh.
export function bindPullRefresh({media,indicator,header,text,status,getAction}){
  let gesture=null,runningKey=null;
  const label=indicator.querySelector('[data-pull-label]');
  const scroller=()=>document.scrollingElement??document.documentElement;
  function atTop(target){
    if(Math.abs(scroller().scrollTop)>1||(window.visualViewport?.scale??1)>1.02)return false;
    for(let el=target;el&&el!==scroller();el=el.parentElement){
      if(el.scrollTop>1&&el.scrollHeight>el.clientHeight)return false;
    }
    return true;
  }
  function blocked(){
    return document.hidden||document.body.classList.contains('mobile-keyboard-open')||
      document.activeElement?.matches(ACTIVE_EDITING)||document.querySelector('dialog[open],#wallet-popover:not([hidden]):not([inert])')||
      Boolean(window.getSelection()?.toString());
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
  function reset(){
    gesture=null;
    if(!runningKey)show('idle');
  }
  function sync(){
    const action=media.matches?getAction():null;
    document.documentElement.toggleAttribute('data-v2-pull-refresh',Boolean(action));
    if(gesture&&(!action||gesture.key!==action.key||!action.canRun||blocked()))reset();
    if(runningKey)show(action?.key===runningKey&&!blocked()?'running':'idle',48);
  }
  function start(event){
    if(!media.matches||runningKey||event.defaultPrevented||event.touches.length!==1||blocked()){
      reset();
      return;
    }
    const target=event.target.nodeType===1?event.target:event.target.parentElement;
    if(!target||target.closest(INTERACTIVE)||!atTop(target))return;
    const action=getAction();
    if(!action?.canRun)return;
    const {identifier,clientX,clientY}=event.touches[0];
    gesture={identifier,clientX,clientY,target,key:action.key,claimed:false,armed:false};
  }
  function move(event){
    if(!gesture)return;
    if(event.touches.length!==1||blocked()||!atTop(gesture.target)){
      reset();
      return;
    }
    const touch=event.touches[0];
    if(touch.identifier!==gesture.identifier){reset();return;}
    const dx=Math.abs(touch.clientX-gesture.clientX),dy=touch.clientY-gesture.clientY;
    if(!gesture.claimed){
      if(dx>=START_SLOP&&dx>Math.max(0,dy)*.78||dy < -START_SLOP){reset();return;}
      if(dy<START_SLOP||dy<dx*1.3)return;
      if(!event.cancelable){reset();return;}
      gesture.claimed=true;
    }
    if(!event.cancelable){reset();return;}
    event.preventDefault();
    gesture.armed=dy>=TRIGGER_DISTANCE;
    const travel=Math.max(0,Math.min(MAX_TRAVEL,dy*.63));
    show(dy>0?gesture.armed?'armed':'dragging':'idle',travel);
  }
  async function end(event){
    if(!gesture)return;
    let release=false;
    for(const touch of event.changedTouches){
      if(touch.identifier===gesture.identifier){release=true;break;}
    }
    if(!release)return;
    const attempt=gesture;gesture=null;
    const action=getAction();
    if(!attempt.armed||runningKey||blocked()||!atTop(attempt.target)||!media.matches||!action?.canRun||attempt.key!==action.key){
      show('idle');
      return;
    }
    runningKey=action.key;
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
    reset();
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
    if(event.target.matches?.(ACTIVE_EDITING))reset();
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
  document.addEventListener('visibilitychange',reset);
  window.addEventListener('orientationchange',reset);
  media.addEventListener('change',onMedia);
  onMedia();
  return sync;
}
