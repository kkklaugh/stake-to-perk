const topbar = document.querySelector('.home-topbar');
if (topbar) {
  const updateOffset = () => {
    const height = topbar.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--home-header-height', height+'px');
    document.documentElement.style.setProperty('--home-anchor-offset', (height+10)+'px');
  };
  updateOffset();
  if ('ResizeObserver' in window) new ResizeObserver(updateOffset).observe(topbar);
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
if ('IntersectionObserver' in window && !reducedMotion.matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      if (!reducedMotion.matches) {
        entry.target.animate([{transform:'translateY(8px)'},{transform:'translateY(0)'}],
          {duration:320,easing:'ease-out'});
      }
    }
  },{threshold:0.12});
  for (const block of document.querySelectorAll('main > section:not(.hero)')) observer.observe(block);
}
