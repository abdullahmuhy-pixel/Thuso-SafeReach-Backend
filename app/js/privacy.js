// Fills the brand name and contact details into the privacy policy page.
try {
  const meta = document.querySelector('meta[name="api-base"]');
  const base = (meta && meta.content) || '/api';
  const r = await fetch(base + '/platform');
  if (r.ok) {
    const { brand } = await r.json();
    document.querySelectorAll('[data-brand="name"]').forEach(el => { el.textContent = brand.name; });
    const contact = [brand.supportEmail, brand.supportPhone].filter(Boolean).join(' or ');
    if (contact) document.querySelectorAll('[data-brand="contact"]').forEach(el => { el.textContent = contact; });
    if (brand.legalName) {
      const who = brand.legalName + (brand.legalRegistration ? ` (registration ${brand.legalRegistration})` : '');
      document.querySelectorAll('[data-brand="legal"]').forEach(el => { el.textContent = who; });
      document.querySelectorAll('.legal-line').forEach(el => el.classList.remove('hidden'));
    }
  }
} catch { /* the static text still makes sense */ }
