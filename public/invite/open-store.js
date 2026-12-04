(() => {
  const { userAgent, platform, maxTouchPoints } = navigator;
  if (new URLSearchParams(location.search).has('choose')) return;
  if (/bot|crawl|spider|preview|facebookexternalhit/i.test(userAgent)) return;
  const destination = /Android/i.test(userAgent)
    ? 'android-app'
    : (/iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1))
      ? 'ios-app'
      : null;
  if (destination) {
    const store = document.getElementById(destination);
    if (store) location.replace(store.href);
  }
})();
