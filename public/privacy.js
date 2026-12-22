const { contact } = await fetch('/api/me').then((r) => r.json()).catch(() => ({}));
if (contact) {
  const link = document.createElement('a');
  link.href = `mailto:${contact}`;
  link.textContent = contact;
  document.querySelector('#contact').append('Contact: ', link);
}
