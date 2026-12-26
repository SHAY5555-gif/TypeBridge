// Match the saved Studio theme before the stylesheet paints the first frame.
try {
  if (localStorage.getItem('typebridge.theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch {
  // Keep the default when the browser has disabled storage.
}
