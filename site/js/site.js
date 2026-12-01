// Boardright website: contact details and the legal name come from the
// server settings, so changing them in Render updates the site too.
(async () => {
  const top = document.querySelector('.top');
  const onScroll = () => top && top.classList.toggle('scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  try {
    const res = await fetch('/api/platform', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const { brand } = await res.json();
    const legal = document.getElementById('legal');
    if (legal && brand.legalName) {
      legal.textContent = `${brand.name} is a service of ${brand.legalName}${brand.legalRegistration ? `, registration ${brand.legalRegistration}` : ''}${brand.legalAddress ? `, ${brand.legalAddress}` : ''}.`;
    }
    document.querySelectorAll('[data-brand="legal"]').forEach(el => { if (brand.legalName) el.textContent = brand.legalName; });
    const mail = document.querySelector('.contact-list a[href^="mailto:"]');
    if (mail && brand.supportEmail) { mail.href = 'mailto:' + brand.supportEmail; mail.textContent = brand.supportEmail; }
  } catch { /* the static details stay */ }
})();
