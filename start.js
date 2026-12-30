// Loaded before anything is painted, app.js only runs once the whole page is there. Without a stored access the welcome
// page shows from the start and not an empty week first (Umsetzungsplan, Runde D). app.js fills it and closes it.
try {
  if (!localStorage.getItem('bms_device_token') && !new URLSearchParams(location.search).has('demo')) {
    document.documentElement.classList.add('signed-out');
    startAnimation();
  }
} catch {
  // No storage, then app.js decides alone
}

// The logo builds itself up once a day before the welcome page. Whoever is signed in never loads any of it. On the
// computer of a developer „?intro“ shows it again. The style of the class "intro" gives the page free by itself.
function startAnimation() {
  const again = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('intro');
  const today = new Date().toDateString();
  if (!again && (matchMedia('(prefers-reduced-motion: reduce)').matches || localStorage.getItem('bms_intro_day') === today)) return;
  const script = document.createElement('script');
  script.src = document.currentScript.src.replace('start.js', 'start-animation.js');
  script.onerror = () => document.documentElement.classList.remove('intro');
  localStorage.setItem('bms_intro_day', today);
  document.documentElement.classList.add('intro');
  document.head.append(script);
}
