// The phone menu: the toggle opens and closes it; Escape, a click outside it, or a wider window
// closes it again.
const toggle = document.querySelector('.menu-toggle');
const menu = document.querySelector('.mobile-menu');
const navigation = document.getElementById('mobile-navigation');

if (toggle && menu && navigation) {
  const main = document.querySelector('main');
  const footer = document.querySelector('.site-footer');

  const setOpen = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    navigation.dataset.open = String(open);
    navigation.setAttribute('aria-hidden', String(!open));
    navigation.inert = !open;
    if (main) main.inert = open;
    if (footer) footer.inert = open;
    document.body.classList.toggle('menu-open', open);
  };

  toggle.addEventListener('click', () => setOpen(navigation.dataset.open !== 'true'));

  document.addEventListener('pointerdown', (event) => {
    if (navigation.dataset.open === 'true' && !menu.contains(event.target)) setOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && navigation.dataset.open === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });

  window.matchMedia('(min-width: 561px)').addEventListener('change', (event) => {
    if (event.matches) setOpen(false);
  });

  setOpen(false);
}
