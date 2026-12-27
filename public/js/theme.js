// Chargé avant le rendu : applique le thème choisi sans éclair de l'autre thème.
(function () {
  try {
    var theme = localStorage.getItem('theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  } catch (e) {
    /* stockage indisponible : thème clair par défaut */
  }
})();
