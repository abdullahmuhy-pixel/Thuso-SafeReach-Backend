// Start-up safety net (a plain script, so it runs even if a module fails to
// load). If the app throws while starting, or nothing has appeared after 20
// seconds, show a short message with the reason and a Reload button instead
// of a blank screen.
(function () {
  var started = false;
  window.__appStarted = function () { started = true; };

  function show(reason) {
    if (started || document.getElementById('boot-error')) return;
    var box = document.createElement('div');
    box.id = 'boot-error';
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;left:16px;right:16px;top:calc(env(safe-area-inset-top,0px) + 80px);z-index:99;padding:16px;border-radius:12px;background:#fff;color:#1b2329;box-shadow:0 4px 20px rgba(0,0,0,.15);font:15px/1.45 system-ui,sans-serif';
    var title = document.createElement('b');
    title.textContent = 'The app could not start.';
    var msg = document.createElement('div');
    msg.style.cssText = 'margin:6px 0 12px;font-size:13px;color:#5b6770;word-break:break-word';
    msg.textContent = String(reason || 'Unknown error').slice(0, 300);
    var btn = document.createElement('button');
    btn.textContent = 'Reload';
    btn.style.cssText = 'padding:10px 18px;border:0;border-radius:8px;background:#0f6b63;color:#fff;font:inherit;font-weight:600';
    btn.onclick = function () { location.reload(); };
    box.appendChild(title); box.appendChild(msg); box.appendChild(btn);
    (document.body || document.documentElement).appendChild(box);
  }

  window.addEventListener('error', function (e) { if (!started) show(e.message + (e.filename ? ' (' + e.filename.split('/').pop() + ':' + e.lineno + ')' : '')); });
  window.addEventListener('unhandledrejection', function (e) { if (!started) show(e.reason && (e.reason.stack || e.reason.message) || e.reason); });
  setTimeout(function () { if (!started) show('Nothing loaded after 20 seconds. Check your connection and try again.'); }, 20000);
})();
