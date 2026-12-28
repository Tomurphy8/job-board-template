// Applies a saved theme before first paint.
try {
  var t = localStorage.getItem('tjb.theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) { /* storage blocked: follow the system theme */ }
