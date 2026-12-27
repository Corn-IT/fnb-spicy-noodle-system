/* eslint-disable @typescript-eslint/no-unused-vars -- ES5 script requires catch bindings */
(function () {
  try {
    var root = document.documentElement;
    var path = window.location.pathname || '/';
    var isQr = path === '/q' || path.indexOf('/q/') === 0 || path === '/qr' || path.indexOf('/qr/') === 0;
    var prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;

    var storeSettings = null;
    try {
      var rawStore = window.localStorage.getItem('store_settings_cache');
      if (rawStore) storeSettings = JSON.parse(rawStore);
    } catch (_e) {
      // Ignore invalid cached JSON
    }

    var pref = 'system';
    if (isQr) {
      var guestPref = null;
      try {
        guestPref = window.localStorage.getItem('fnb-qr-guest-theme');
      } catch (_e) {
        // Ignore storage errors
      }
      if (guestPref === 'light' || guestPref === 'dark' || guestPref === 'system') {
        pref = guestPref;
      } else if (
        storeSettings &&
        storeSettings.qr &&
        (storeSettings.qr.theme === 'light' ||
          storeSettings.qr.theme === 'dark' ||
          storeSettings.qr.theme === 'system')
      ) {
        pref = storeSettings.qr.theme;
      }
    } else {
      var uiState = null;
      try {
        var rawUi = window.localStorage.getItem('fnb-ui-preferences');
        if (rawUi) {
          var parsedUi = JSON.parse(rawUi);
          uiState = parsedUi && parsedUi.state ? parsedUi.state : parsedUi;
        }
      } catch (_e) {
        // Ignore invalid local UI preferences
      }

      if (
        uiState &&
        uiState.hasExplicitTheme === true &&
        (uiState.theme === 'light' || uiState.theme === 'dark' || uiState.theme === 'system')
      ) {
        pref = uiState.theme;
      } else if (
        storeSettings &&
        (storeSettings.defaultTheme === 'light' ||
          storeSettings.defaultTheme === 'dark' ||
          storeSettings.defaultTheme === 'system')
      ) {
        pref = storeSettings.defaultTheme;
      }
    }

    var mode = pref === 'system' ? (prefersDark ? 'dark' : 'light') : pref;
    root.classList.remove('light', 'dark');
    root.classList.add(mode);

    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', mode === 'dark' ? '#181513' : '#F3F0EA');
    }
  } catch (_e) {
    // Ignore storage/matchMedia errors before React mount
  }
})();
