// GitHub Pages uses the existing HTTPS API host; local Docker keeps same-origin /api.
window.PADEL_API_BASE = window.location.hostname === 'jzrvnk.github.io'
  ? 'https://vrijdagpadel.duckdns.org/api'
  : '/api';
