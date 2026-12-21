// Only a deliberate completed drag (on release), or an explicit accessible
// keyboard/button activation, asks the wallet to present its normal signing UI.
export function bindSlideSign(track, handle, onConfirm) {
  let progress=0, pointer=null, startX=0, distance=1, enabled=false, key=null;
  const setProgress=value=>{
    progress=Math.max(0,Math.min(1,value));
    track.style.setProperty('--slide',String(progress));
    track.dataset.complete=String(progress>=0.94);
  };
  function reset(){
    const captured=pointer;
    pointer=null;
    track.dataset.dragging='false';
    setProgress(0);
    if(captured!==null&&handle.hasPointerCapture(captured))handle.releasePointerCapture(captured);
  }
  function activate(){
    if(!enabled)return;
    enabled=false;
    handle.disabled=true;
    setProgress(1);
    onConfirm();
  }
  handle.addEventListener('pointerdown',event=>{
    if(!enabled||pointer!==null||!event.isPrimary||event.button!==0)return;
    event.preventDefault();
    pointer=event.pointerId;startX=event.clientX;
    distance=Math.max(1,track.clientWidth-handle.offsetWidth-12);
    track.dataset.dragging='true';
    handle.setPointerCapture(pointer);
  });
  handle.addEventListener('pointermove',event=>{
    if(pointer!==event.pointerId)return;
    setProgress((event.clientX-startX)/distance);
  });
  handle.addEventListener('pointerup',event=>{
    if(pointer!==event.pointerId)return;
    // Use the position at release, not an earlier transient crossing.
    setProgress((event.clientX-startX)/distance);
    const confirmed=progress>=0.94;
    pointer=null;track.dataset.dragging='false';
    if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);
    if(confirmed)activate();else reset();
  });
  for(const event of ['pointercancel','lostpointercapture'])handle.addEventListener(event,e=>{
    if(pointer===e.pointerId)reset();
  });
  // Pointer-generated clicks must never open a wallet (including tapping the grip).
  // Keyboard and assistive-technology activation has detail===0.
  handle.addEventListener('click',event=>{
    if(event.detail===0&&enabled&&pointer===null)activate();
    else event.preventDefault();
  });
  return {
    update(quoteKey,canSign){
      if(key!==quoteKey||enabled!==canSign){reset();key=quoteKey;}
      enabled=Boolean(canSign);handle.disabled=!enabled;
      track.dataset.disabled=String(!enabled);
    },
    reset
  };
}
