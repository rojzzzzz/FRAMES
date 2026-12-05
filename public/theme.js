// Blocking startup script: restore the choice before styles and the app load.
try {
  const theme = JSON.parse(localStorage.getItem('frames.preferences') || '{}')?.theme;
  if (theme === 'light' || theme === 'dark') document.documentElement.style.colorScheme = theme;
} catch { /* System colors apply when storage is unavailable or invalid. */ }
