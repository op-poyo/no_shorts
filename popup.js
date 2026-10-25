const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true, allowSingleReels: true };
const boxes = document.querySelectorAll("input[data-site]");

chrome.storage.sync.get(DEFAULTS).then((s) => {
  boxes.forEach((b) => (b.checked = !!s[b.dataset.site]));
});

boxes.forEach((b) =>
  b.addEventListener("change", () => {
    chrome.storage.sync.set({ [b.dataset.site]: b.checked });
  })
);
