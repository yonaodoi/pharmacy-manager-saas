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

// Highlight the section label that is currently in view, in both the header
// navigation and the horizontal section bar.
const sectionLinks = [...document.querySelectorAll('[data-section-link]')];
const sections = sectionLinks
  .map((link) => document.getElementById(link.dataset.sectionLink))
  .filter(Boolean);
if (sections.length) {
  const indicator = document.querySelector('.section-nav-indicator');
  const setActive = (id) => {
    document.querySelectorAll('.section-nav a, .nav a').forEach((link) => {
      link.classList.toggle('active', link.getAttribute('href') === `#${id}`);
    });
    const activeLink = [...document.querySelectorAll('.section-nav a')]
      .find((link) => link.getAttribute('href') === `#${id}`);
    if (indicator && activeLink) {
      indicator.style.width = `${activeLink.offsetWidth}px`;
      indicator.style.transform = `translateX(${activeLink.offsetLeft}px)`;
    }
  };
  const updateActiveSection = () => {
    const offset = 130;
    let current = sections[0].id;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= offset) current = section.id;
    }
    setActive(current);
  };
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(() => {
      updateActiveSection();
      ticking = false;
    });
  }, { passive: true });
  window.addEventListener('resize', updateActiveSection);
  updateActiveSection();
}
