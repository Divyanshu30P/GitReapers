// MV3 background service worker: opens trusted FormSaathi extension page ONLY on user gesture
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !tab.url) return;
  let origin = '';
  try {
    origin = new URL(tab.url).origin;
  } catch {
    return;
  }

  // Inject isolated content script strictly into the top-level frame (allFrames: false) on user gesture
  await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: false },
    files: ['content.js'],
  });

  const url = chrome.runtime.getURL(`extension.html?tabId=${tab.id}&origin=${encodeURIComponent(origin)}`);
  await chrome.tabs.create({ url });
});
