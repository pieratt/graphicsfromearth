// Runs inside the Magpie archive page (localhost only). It lets the archive's "Extract" buttons
// ask the extension to go and collect a link, and tells the page that the button is installed.
(() => {
  document.documentElement.dataset.magpieButton = '1';
  addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.magpie !== 'extract') return;
    if (!chrome.runtime?.id) return; // a copy left over from before the extension reloaded
    const dead = () => window.postMessage({ magpie: 'bridge-dead' }, location.origin);
    try { chrome.runtime.sendMessage({ type: 'extract', sourceId: e.data.sourceId, url: e.data.url }).catch(dead); } catch { dead(); }
  });
})();
