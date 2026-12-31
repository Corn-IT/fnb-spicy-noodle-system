/* eslint-disable @typescript-eslint/no-unused-vars -- ES5 script requires catch bindings */
(function () {
  // Zod v4 evaluates globalThis and BigInt(...) at module load time (globalThis: Chrome 71 /
  // Safari 12.1; BigInt: Chrome 67 / Safari 14). Polyfill both before module scripts execute so
  // iOS 12.2-13.7 and Android 9 stock WebView 66 never hit an immediate ReferenceError.
  if (typeof window.globalThis === 'undefined') {
    window.globalThis = window;
  }
  if (typeof window.BigInt !== 'function') {
    window.BigInt = function (value) {
      return Number(value);
    };
  }

  var COOLDOWN_KEY = 'fnb:chunk-auto-reload-at';
  var RELOAD_PARAM = '_fnb_r';
  var COOLDOWN_MS = 30000;
  var DEFAULT_TIMEOUT_MS = 12000;
  var mounted = false;
  var fallbackShown = false;
  var telemetrySent = false;
  var inMemoryReloadAt = 0;
  var reloadAttempts = 0;
  var reloadScheduled = false;
  var watchdogTimer = null;
  var pageUnloading = false;
  var pageUnloadResetTimer = null;

  function clearPageUnloadResetTimer() {
    if (pageUnloadResetTimer !== null) {
      clearTimeout(pageUnloadResetTimer);
      pageUnloadResetTimer = null;
    }
  }

  function onBeforeUnload() {
    pageUnloading = true;
    clearPageUnloadResetTimer();
    pageUnloadResetTimer = setTimeout(function () {
      pageUnloading = false;
      pageUnloadResetTimer = null;
    }, 2000);
  }

  function onPageHide() {
    clearPageUnloadResetTimer();
    pageUnloading = true;
  }

  function onPageShow() {
    clearPageUnloadResetTimer();
    pageUnloading = false;
  }

  function safePathname() {
    try {
      return window.location && window.location.pathname ? window.location.pathname : '/';
    } catch (_e) {
      return '/';
    }
  }

  function isGuestQrPath(pathname) {
    return (
      pathname === '/q' ||
      pathname.indexOf('/q/') === 0 ||
      pathname === '/qr' ||
      pathname.indexOf('/qr/') === 0
    );
  }

  function redactPath(pathname) {
    return String(pathname || '/')
      .split('?')[0]
      .replace(/^(\/(?:q|qr))\/[^/]+/i, '$1/[REDACTED]')
      .slice(0, 512);
  }

  function getUserAgent() {
    try {
      return typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
    } catch (_e) {
      return '';
    }
  }

  function isInAppBrowser(ua) {
    return /Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|WeChat|;\s*wv\)/i.test(ua || '');
  }

  function detectOsTag(ua) {
    if (!ua) return '';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    return '';
  }

  function detectBrowser(ua) {
    var source = String(ua || '');
    if (!source) return 'Unknown';
    var osTag = detectOsTag(source);
    var label = '';
    var match = null;

    if ((match = /Zalo(?:[\s/]+(?:android|ios))?\/([\d.]+)/i.exec(source))) {
      label = 'Zalo/' + match[1];
    } else if (/Zalo/i.test(source)) {
      label = 'Zalo';
    } else if ((match = /coc_coc_browser\/([\d.]+)/i.exec(source))) {
      label = 'CocCoc/' + match[1];
    } else if ((match = /Brave\/([\d.]+)/i.exec(source))) {
      label = 'Brave/' + match[1];
    } else if ((match = /(?:OPR|OPiOS|Opera)\/([\d.]+)/i.exec(source))) {
      label = 'Opera/' + match[1];
    } else if ((match = /SamsungBrowser\/([\d.]+)/i.exec(source))) {
      label = 'SamsungBrowser/' + match[1];
    } else if ((match = /HeyTapBrowser\/([\d.]+)/i.exec(source))) {
      label = 'HeyTapBrowser/' + match[1];
    } else if ((match = /MiuiBrowser\/([\d.]+)/i.exec(source))) {
      label = 'MiuiBrowser/' + match[1];
    } else if ((match = /(?:FBAV|FBIOS)\/([\d.]+)/i.exec(source)) || /FBAN|FB_IAB/i.test(source)) {
      label = match ? 'Facebook/' + match[1] : 'Facebook';
    } else if ((match = /CriOS\/([\d.]+)/i.exec(source))) {
      label = 'Chrome/' + match[1];
    } else if ((match = /FxiOS\/([\d.]+)/i.exec(source))) {
      label = 'Firefox/' + match[1];
    } else if ((match = /(?:Edg|EdgA|EdgiOS)\/([\d.]+)/i.exec(source))) {
      label = 'Edge/' + match[1];
    } else if ((match = /Firefox\/([\d.]+)/i.exec(source))) {
      label = 'Firefox/' + match[1];
    } else if ((match = /Chrome\/([\d.]+)/i.exec(source))) {
      label = 'Chrome/' + match[1];
    } else if ((match = /Version\/([\d.]+).*Safari/i.exec(source))) {
      label = 'Safari/' + match[1];
    } else if ((match = /Safari\/([\d.]+)/i.exec(source))) {
      label = 'Safari/' + match[1];
    } else {
      label = 'Unknown';
    }

    if (osTag && label.length + osTag.length + 3 <= 64) {
      return label + ' (' + osTag + ')';
    }
    return label.slice(0, 64);
  }

  function detectDeviceType() {
    try {
      var width = window.innerWidth || 0;
      if (width > 0 && width < 640) return 'mobile';
      if (width >= 640 && width < 1024) return 'tablet';
      return 'desktop';
    } catch (_e) {
      return 'unknown';
    }
  }

  function detectEntryBuildVersion() {
    try {
      var scripts = document.getElementsByTagName('script');
      for (var i = 0; i < scripts.length; i += 1) {
        var src = scripts[i].getAttribute('src') || '';
        var match = /\/assets\/((?:index|main)-[\w-]+\.js)(?:[?#]|$)/i.exec(src);
        if (match && match[1]) return match[1].slice(0, 64);
      }
    } catch (_e) {
      // Ignore DOM inspection errors
    }
    return '';
  }

  function getTimeoutMs() {
    try {
      var scripts = document.getElementsByTagName('script');
      for (var i = 0; i < scripts.length; i += 1) {
        var src = scripts[i].getAttribute('src') || '';
        if (src.indexOf('boot-guard.js') !== -1) {
          var raw = scripts[i].getAttribute('data-timeout-ms');
          if (raw) {
            var parsed = parseInt(raw, 10);
            if (!isNaN(parsed) && parsed > 0) return parsed;
          }
        }
      }
    } catch (_e) {
      // Ignore attribute errors
    }
    return DEFAULT_TIMEOUT_MS;
  }

  function readLastReloadTimestamp() {
    var stored = 0;
    try {
      if (window.sessionStorage) {
        var raw = window.sessionStorage.getItem(COOLDOWN_KEY);
        if (raw) {
          var parsed = parseInt(raw, 10);
          if (!isNaN(parsed) && parsed > 0) stored = parsed;
        }
      }
    } catch (_e) {
      stored = 0;
    }
    return stored > inMemoryReloadAt ? stored : inMemoryReloadAt;
  }

  function writeLastReloadTimestamp(now) {
    inMemoryReloadAt = now;
    try {
      if (window.sessionStorage) {
        window.sessionStorage.setItem(COOLDOWN_KEY, String(now));
        return true;
      }
    } catch (_e) {
      // Private mode or restricted WebView
    }
    return false;
  }

  function hasReloadParam() {
    try {
      var search = window.location && window.location.search ? window.location.search : '';
      return new RegExp('(?:^|[?&])' + RELOAD_PARAM + '=1(?:&|$)').test(search);
    } catch (_e) {
      return false;
    }
  }

  function buildUrlWithParam(paramName, paramValue) {
    var href = window.location.href;
    var hashIndex = href.indexOf('#');
    var hash = hashIndex >= 0 ? href.slice(hashIndex) : '';
    var beforeHash = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
    var qIndex = beforeHash.indexOf('?');
    var base = qIndex >= 0 ? beforeHash.slice(0, qIndex) : beforeHash;
    var query = qIndex >= 0 ? beforeHash.slice(qIndex + 1) : '';
    var parts = query ? query.split('&') : [];
    var nextParts = [];
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i];
      if (!part) continue;
      if (part.indexOf(paramName + '=') === 0) continue;
      nextParts.push(part);
    }
    if (paramValue !== null) {
      nextParts.push(paramName + '=' + encodeURIComponent(paramValue));
    }
    return base + (nextParts.length ? '?' + nextParts.join('&') : '') + hash;
  }

  function stripReloadParamFromUrl() {
    try {
      if (!hasReloadParam()) return;
      if (window.history && typeof window.history.replaceState === 'function') {
        window.history.replaceState(null, document.title || '', buildUrlWithParam(RELOAD_PARAM, null));
      }
    } catch (_e) {
      // Ignore History API errors
    }
  }

  function attemptSingleReload() {
    if (pageUnloading || reloadScheduled) {
      return reloadScheduled;
    }
    var now = Date.now();
    var last = readLastReloadTimestamp();
    if (last > 0 && now - last < COOLDOWN_MS) {
      return false;
    }
    if (hasReloadParam()) {
      return false;
    }
    var persisted = writeLastReloadTimestamp(now);
    reloadAttempts += 1;
    reloadScheduled = true;
    try {
      if (persisted) {
        window.location.reload();
      } else {
        window.location.replace(buildUrlWithParam(RELOAD_PARAM, '1'));
      }
      return true;
    } catch (_e) {
      reloadScheduled = false;
      return false;
    }
  }

  function isChunkMessage(msg) {
    return /chunk|dynamically imported module|module script|loading css chunk|failed to fetch|unable to preload css|import/i.test(
      String(msg || ''),
    );
  }

  function isSameOriginAssetUrl(rawUrl) {
    if (!rawUrl) return false;
    try {
      var url = String(rawUrl);
      if (url.indexOf('/assets/') === 0 || url.indexOf('/boot-guard.js') === 0 || url.indexOf('/theme-init.js') === 0) {
        return true;
      }
      var origin = window.location && window.location.origin ? window.location.origin : '';
      if (origin && url.indexOf(origin + '/assets/') === 0) {
        return true;
      }
    } catch (_e) {
      return false;
    }
    return false;
  }

  function sendViaXhr(endpoint, body) {
    try {
      if (typeof window.XMLHttpRequest !== 'function') return;
      var xhr = new window.XMLHttpRequest();
      xhr.open('POST', endpoint, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.send(body);
    } catch (_e) {
      // Telemetry must never break recovery UI
    }
  }

  function sendBootTelemetry(kind, errorName, message) {
    if (telemetrySent) return;
    telemetrySent = true;
    try {
      var payload = {
        kind: kind === 'CHUNK_LOAD_ERROR' ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH',
        errorName: String(errorName || 'BootError').slice(0, 128),
        errorMessage: String(message || 'App failed to boot').slice(0, 1000),
        pageUrl: redactPath(safePathname()),
        browser: detectBrowser(getUserAgent()),
        deviceType: detectDeviceType(),
      };
      var buildVersion = detectEntryBuildVersion();
      if (buildVersion) {
        payload.buildVersion = buildVersion;
      }
      var body = JSON.stringify(payload);
      var endpoint = '/api/v1/telemetry/client-errors';

      if (typeof window.fetch === 'function') {
        try {
          var req = window.fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            credentials: 'include',
            keepalive: true,
            body: body,
          });
          if (req && typeof req.catch === 'function') {
            req.catch(function () {
              sendViaXhr(endpoint, body);
            });
          }
          return;
        } catch (_e) {
          sendViaXhr(endpoint, body);
          return;
        }
      }
      sendViaXhr(endpoint, body);
    } catch (_e) {
      // Telemetry must never break recovery UI
    }
  }

  function isDarkMode() {
    try {
      return document.documentElement && document.documentElement.classList.contains('dark');
    } catch (_e) {
      return false;
    }
  }

  function clearWatchdog() {
    if (watchdogTimer !== null) {
      clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function renderFallbackScreen(kind, detail) {
    if (mounted || fallbackShown || reloadScheduled) return;
    fallbackShown = true;
    clearWatchdog();

    var root = document.getElementById('root');
    if (!root) return;

    var guest = isGuestQrPath(safePathname());
    var ua = getUserAgent();
    var inApp = isInAppBrowser(ua);
    var dark = isDarkMode();

    var bg = dark ? '#181513' : '#F3F0EA';
    var cardBg = dark ? '#24201c' : '#fcfaf7';
    var border = dark ? '#3c3630' : '#dfd7cb';
    var text = dark ? '#f5f2ed' : '#231f1b';
    var muted = dark ? '#b8afa4' : '#655c52';
    var accent = '#C86428';
    var warnBg = dark ? 'rgba(200,100,40,0.16)' : 'rgba(200,100,40,0.1)';
    var warnBorder = dark ? 'rgba(232,140,84,0.45)' : 'rgba(200,100,40,0.35)';

    while (root.firstChild) {
      root.removeChild(root.firstChild);
    }

    var wrap = document.createElement('div');
    wrap.setAttribute('data-testid', 'boot-guard-fallback');
    wrap.setAttribute('data-audience', guest ? 'guest' : 'staff');
    wrap.setAttribute('data-reason', String(kind || 'RUNTIME_CRASH'));
    wrap.style.cssText =
      'box-sizing:border-box;min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;padding:16px;background:' +
      bg +
      ';color:' +
      text +
      ';font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';

    var card = document.createElement('div');
    card.style.cssText =
      'box-sizing:border-box;width:100%;max-width:420px;border:1px solid ' +
      border +
      ';border-radius:16px;background:' +
      cardBg +
      ';padding:20px;box-shadow:0 8px 24px rgba(0,0,0,0.08);text-align:left;';

    var badge = document.createElement('div');
    badge.style.cssText =
      'display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:12px;background:' +
      warnBg +
      ';border:1px solid ' +
      warnBorder +
      ';color:' +
      (dark ? '#f3b289' : '#9a4312') +
      ';';
    badge.textContent = guest ? 'Không thể tải thực đơn QR' : 'Không thể khởi động POS';
    card.appendChild(badge);

    var heading = document.createElement('h1');
    heading.style.cssText =
      'margin:0 0 8px 0;font-size:18px;line-height:1.35;font-weight:700;word-break:break-word;';
    heading.textContent = guest
      ? 'Trang gọi món chưa tải được trên thiết bị này'
      : 'Ứng dụng chưa tải xong hoặc đang gặp sự cố';
    card.appendChild(heading);

    var desc = document.createElement('p');
    desc.style.cssText =
      'margin:0 0 12px 0;font-size:14px;line-height:1.5;color:' + muted + ';word-break:break-word;';
    if (kind === 'TIMEOUT') {
      desc.textContent = guest
        ? 'Kết nối mạng đang chậm hoặc trình duyệt trên máy không tải đủ tệp thực đơn.'
        : 'Kết nối mạng đang chậm hoặc trình duyệt chưa tải xong mã nguồn hệ thống.';
    } else if (kind === 'CHUNK_LOAD_ERROR') {
      desc.textContent = guest
        ? 'Hệ thống vừa cập nhật phiên bản mới hoặc mạng bị gián đoạn giữa chừng khi mở thực đơn.'
        : 'Hệ thống vừa cập nhật phiên bản mới hoặc một tệp ứng dụng bị lỗi tải.';
    } else {
      desc.textContent = guest
        ? 'Trình duyệt hiện tại không thể hiển thị trang gọi món. Vui lòng thử tải lại hoặc mở bằng trình duyệt chính.'
        : 'Trình duyệt hiện tại gặp lỗi khi khởi chạy ứng dụng. Vui lòng thử tải lại trang.';
    }
    card.appendChild(desc);

    if (guest && (inApp || kind === 'UNSUPPORTED' || kind === 'RUNTIME_CRASH' || kind === 'TIMEOUT')) {
      var tip = document.createElement('div');
      tip.setAttribute('data-testid', 'boot-guard-browser-tip');
      tip.style.cssText =
        'box-sizing:border-box;margin:0 0 14px 0;padding:10px 12px;border-radius:10px;border:1px solid ' +
        border +
        ';font-size:13px;line-height:1.45;color:' +
        text +
        ';word-break:break-word;';
      tip.textContent = inApp
        ? 'Gợi ý: Bạn đang mở trong ứng dụng nhúng (Zalo/Facebook...). Hãy chọn "Mở bằng Safari" hoặc "Mở bằng Chrome" ở góc màn hình để đặt món mượt hơn.'
        : 'Gợi ý: Hãy thử tải lại trang, hoặc mở liên kết bằng Safari / Chrome phiên bản mới hơn.';
      card.appendChild(tip);
    }

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;';

    var reloadBtn = document.createElement('button');
    reloadBtn.setAttribute('type', 'button');
    reloadBtn.setAttribute('data-testid', 'boot-guard-reload-btn');
    reloadBtn.style.cssText =
      'box-sizing:border-box;width:100%;min-height:44px;padding:10px 16px;border:none;border-radius:10px;background:' +
      accent +
      ';color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;';
    reloadBtn.textContent = 'Tải lại trang';
    reloadBtn.addEventListener('click', function () {
      try {
        window.location.replace(buildUrlWithParam('_fnb_t', String(Date.now())));
      } catch (_e) {
        try {
          window.location.reload();
        } catch (_err) {
          // Ignore reload error
        }
      }
    });
    actions.appendChild(reloadBtn);
    card.appendChild(actions);

    var footer = document.createElement('p');
    footer.style.cssText =
      'margin:12px 0 0 0;font-size:12px;line-height:1.45;color:' + muted + ';text-align:center;word-break:break-word;';
    footer.textContent = guest
      ? 'Nếu vẫn chưa mở được, vui lòng quét lại mã QR đặt trên bàn hoặc gọi nhân viên quầy hỗ trợ.'
      : 'Nếu sự cố tiếp diễn, hãy kiểm tra kết nối mạng và liên hệ quản trị viên.';
    card.appendChild(footer);

    wrap.appendChild(card);
    root.appendChild(wrap);

    sendBootTelemetry(kind, kind === 'CHUNK_LOAD_ERROR' ? 'ChunkLoadError' : 'BootGuardError', detail || kind);
  }

  function reportFailure(kind, detail, allowReload) {
    if (mounted || pageUnloading) return false;
    var normalizedKind = kind === 'CHUNK_LOAD_ERROR' ? 'CHUNK_LOAD_ERROR' : kind || 'RUNTIME_CRASH';
    var message = String(detail || normalizedKind);
    if (allowReload !== false && (normalizedKind === 'CHUNK_LOAD_ERROR' || isChunkMessage(message))) {
      if (attemptSingleReload()) {
        return true;
      }
    }
    renderFallbackScreen(normalizedKind, message);
    return false;
  }

  function markMounted() {
    mounted = true;
    clearWatchdog();
    clearPageUnloadResetTimer();
    stripReloadParamFromUrl();
    try {
      window.removeEventListener('error', onWindowError, true);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
      window.removeEventListener('vite:preloadError', onPreloadError);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    } catch (_e) {
      // Ignore listener removal errors
    }
  }

  function onWindowError(event) {
    if (mounted || pageUnloading) return;
    try {
      var target = event && event.target;
      if (target && target !== window && target.tagName) {
        var tag = String(target.tagName).toUpperCase();
        var resUrl = tag === 'SCRIPT' ? target.src : tag === 'LINK' ? target.href : '';
        if ((tag === 'SCRIPT' || tag === 'LINK') && isSameOriginAssetUrl(resUrl)) {
          reportFailure('CHUNK_LOAD_ERROR', 'Failed to load ' + tag.toLowerCase() + ': ' + resUrl, true);
        }
        return;
      }
      var msg = event && event.message ? String(event.message) : '';
      var lower = msg.toLowerCase();
      if (lower.indexOf('isrecreate is not defined') !== -1 || lower.indexOf('zalojsv2') !== -1) {
        return;
      }
      if (msg) {
        var isChunk = isChunkMessage(msg);
        reportFailure(isChunk ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH', msg, isChunk);
      }
    } catch (_e) {
      // Never throw inside global error handler
    }
  }

  function onUnhandledRejection(event) {
    if (mounted || pageUnloading) return;
    try {
      var reason = event ? event.reason : null;
      var msg = reason && reason.message ? String(reason.message) : String(reason || '');
      if (!msg) return;
      var isChunk = isChunkMessage(msg);
      reportFailure(isChunk ? 'CHUNK_LOAD_ERROR' : 'RUNTIME_CRASH', msg, isChunk);
    } catch (_e) {
      // Never throw inside global rejection handler
    }
  }

  function onPreloadError(event) {
    if (mounted) return;
    if (pageUnloading) {
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      return;
    }
    try {
      var payload = event && event.payload;
      var msg = payload && payload.message ? String(payload.message) : 'Vite preload failed';
      var reloaded = reportFailure('CHUNK_LOAD_ERROR', msg, true);
      if (reloaded && event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    } catch (_e) {
      // Ignore preload handler error
    }
  }

  window.__fnbBootGuard = {
    markMounted: markMounted,
    reportFailure: function (kind, detail) {
      return reportFailure(kind, detail, kind === 'CHUNK_LOAD_ERROR');
    },
    isMounted: function () {
      return mounted;
    },
    hasFallback: function () {
      return fallbackShown;
    },
    getReloadCountForTests: function () {
      return reloadAttempts;
    },
  };

  try {
    window.addEventListener('error', onWindowError, true);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    window.addEventListener('vite:preloadError', onPreloadError);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
  } catch (_e) {
    // Ignore listener registration errors
  }

  watchdogTimer = setTimeout(function () {
    if (!mounted && !fallbackShown) {
      renderFallbackScreen('TIMEOUT', 'Boot watchdog timed out before React mounted');
    }
  }, getTimeoutMs());
})();
