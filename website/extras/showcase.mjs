const track = document.querySelector('.showcase-track');
if (track) {
  const layout = matchMedia('(min-width:1000px) and (min-height:700px) and (prefers-reduced-motion:no-preference)');
  const stage = track.querySelector('.showcase-stage');
  const frames = [...track.querySelectorAll('.showcase-step')];
  const steps = [...track.querySelectorAll('.showcase-steps li')];
  let queued = false;
  function update() {
    queued = false;
    track.toggleAttribute('data-sticky',layout.matches);
    const depth = Math.max(1,track.offsetHeight-stage.offsetHeight);
    const offset = parseFloat(getComputedStyle(stage).top)||0;
    const progress = Math.max(0,offset-track.getBoundingClientRect().top)/depth;
    const current = Math.min(frames.length-1,Math.floor(progress*frames.length));
    frames.forEach((frame,index)=>{ frame.hidden = layout.matches && index!==current; });
    steps.forEach((step,index)=>step.classList.toggle('current', index===current));
  }
  function schedule() {
    if (!queued) { queued=true; requestAnimationFrame(update); }
  }
  addEventListener('scroll',schedule,{passive:true});
  addEventListener('resize',schedule);
  layout.addEventListener('change',schedule);
  update();
}
