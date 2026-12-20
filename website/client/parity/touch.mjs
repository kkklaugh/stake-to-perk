export function shouldAnimateTouch(event, recent, coarse, reduced) {
  return !reduced && !event.defaultPrevented && event.button===0 && event.detail>0 &&
    !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey &&
    (event.pointerType==='touch' || (recent && event.pointerType!=='mouse') || (!event.pointerType && coarse));
}
if(typeof document!=='undefined'){
 const recent=new WeakMap(),waiting=new WeakSet();
 const buttonFor=e=>e.target instanceof Element?e.target.closest('.dyad-action'):null;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const coarse=matchMedia('(hover: none), (pointer: coarse)');
 document.addEventListener('pointerdown',e=>{
  const b=buttonFor(e);
  if(b&&e.pointerType==='touch')recent.set(b,performance.now());
 },{capture:true,passive:true});
 document.addEventListener('click',e=>{
  const b=buttonFor(e);
  if(!b||b.disabled||!shouldAnimateTouch(e,performance.now()-(recent.get(b)??-1e6)<1000,coarse.matches,reduced.matches))return;
  e.preventDefault();e.stopImmediatePropagation();
  if(waiting.has(b))return;
  waiting.add(b);
  b.classList.add('is-touch-preview');
  setTimeout(()=>{
   b.classList.remove('is-touch-preview');waiting.delete(b);
   if(b.isConnected&&!b.disabled)b.click();
  },160);
 },true);
}
