// The same UI ships on both hosts. Only the installed desktop has a file bridge.
export const isAndroid = Boolean(globalThis.AndroidBridge);
export const isDesktop = !isAndroid && globalThis.location?.origin === 'https://galgame.invalid';
export const hasLocalConfig = !isAndroid && (isDesktop || ['localhost','127.0.0.1'].includes(globalThis.location?.hostname))
  && !new URLSearchParams(globalThis.location?.search).has('qa');
export const desktopFiles = isDesktop ? await import('./desktop-files.js') : null;
