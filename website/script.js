const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

if (!reduceMotion) {
  const targets = [
    ...document.querySelectorAll('.section h2, .section .muted, .card, .choose-card, .delivery-card, .integration, .panel'),
  ];
  targets.forEach((element) => element.classList.add('reveal'));

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in-view');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  targets.forEach((element) => observer.observe(element));
}
