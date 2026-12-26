(() => {
  if (window !== window.top || location.origin !== 'https://galgame.invalid') return;
  const [port, token] = '__SESSION__'.split(':');
  const send = window.fetch.bind(window);
  // Avoid leaving a frozen splash screen if a profile was copied incompletely.
  function reportStartupError() {
    const boot = document.querySelector('#app .boot');
    if (boot && !window.__finishDesktopWrites) {
      const message = document.createElement('p');
      message.textContent = '工作台启动失败。请退出后检查安装文件和 data 目录是否完整。';
      const open = document.createElement('button');
      open.textContent = '打开数据目录';
      open.className = 'btn quiet';
      open.onclick = e => { if (e.isTrusted) window.chrome.webview.postMessage('data'); };
      boot.replaceChildren(message, open);
    }
  }
  window.addEventListener('error', reportStartupError);
  window.addEventListener('unhandledrejection', reportStartupError);
  window.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const folder = event.target.closest?.('#modal .help-content button[data-folder]')?.dataset.folder;
    if (folder === 'data' || folder === 'config') window.chrome.webview.postMessage(folder);
  });
  window.fetch = (input, options) => {
    if (typeof input !== 'string' || !/^\/api\/[a-z0-9/-]+$/.test(input.split('?')[0])) return send(input, options);
    const headers = new Headers(options?.headers);
    headers.set('X-Galgame-Session', token);
    return send('http://127.0.0.1:' + port + input, {
      ...options, headers, mode: 'cors', credentials: 'omit', redirect: 'error', cache: 'no-store'
    });
  };
})();
