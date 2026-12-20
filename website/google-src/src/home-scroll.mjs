const topbar = document.querySelector('.home-topbar');
if (topbar && 'ResizeObserver' in window) {
  const updateOffset = () => {
    document.documentElement.style.setProperty('--home-anchor-offset', (topbar.offsetHeight + 10) + 'px');
  };
  updateOffset();
  new ResizeObserver(updateOffset).observe(topbar);
}

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const sections = [...document.querySelectorAll('[data-scroll-reveal]')];

if (!motion.matches && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) reveal(entry.target, 'entered');
    }
  }, {rootMargin: '0px 0px -32px', threshold: 0.02});

  function reveal(section, state = 'visible') {
    const current = section.dataset.scrollReveal;
    if (current === 'pending') observer.unobserve(section);
    else if (current !== 'entered' || state !== 'visible') return;
    section.dataset.scrollReveal = state;
  }

  function revealAnchor() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); }
    catch { return; }
    const anchor = id && document.getElementById(id);
    if (!anchor) return;
    for (const section of sections) {
      if (section.contains(anchor) || anchor.contains(section)) reveal(section);
    }
  }

  // Leave the hero and any content already on screen immediately readable.
  for (const section of sections) {
    if (section.getBoundingClientRect().top >= innerHeight - 16) {
      section.dataset.scrollReveal = 'pending';
      observer.observe(section);
    }
  }
  revealAnchor();
  window.addEventListener('hashchange', revealAnchor);
  document.addEventListener('transitionend', event => {
    if (event.propertyName === 'clip-path' && event.target.dataset.scrollReveal === 'entered') {
      reveal(event.target);
    }
  });
  document.addEventListener('focusin', event => {
    const section = event.target.closest('[data-scroll-reveal="pending"],[data-scroll-reveal="entered"]');
    if (section) reveal(section);
  });
  motion.addEventListener('change', () => {
    if (!motion.matches) return;
    for (const section of sections) reveal(section);
    observer.disconnect();
  });
}
