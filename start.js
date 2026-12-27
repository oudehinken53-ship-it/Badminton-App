// Loaded before anything is painted, app.js only runs once the whole page is there. Without a stored access the welcome
// page shows from the start and not an empty week first (Umsetzungsplan, Runde D). app.js fills it and closes it.
try {
  if (!localStorage.getItem('bms_device_token') && !new URLSearchParams(location.search).has('demo')) {
    document.documentElement.classList.add('signed-out');
  }
} catch {
  // No storage, then app.js decides alone
}
