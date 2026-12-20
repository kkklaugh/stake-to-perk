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
