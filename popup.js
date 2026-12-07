const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true, allowSingleReels: true };
const SETTINGS_TIMEOUT_MS = 5000;
const SETTINGS_TIMEOUT = Symbol();
const boxes = document.querySelectorAll("input[data-site]");
const settings_status = document.getElementById("settings_status");

function show_status(message) {
  settings_status.textContent = message;
  settings_status.hidden = !message;
}

function with_timeout(operation) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(SETTINGS_TIMEOUT), SETTINGS_TIMEOUT_MS);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

boxes.forEach((box) => (box.disabled = true));
with_timeout(chrome.storage.sync.get(DEFAULTS)).then((settings) => {
  boxes.forEach((box) => {
    box.checked = !!settings[box.dataset.site];
    box.disabled = false;
  });
}).catch(() => {
  show_status("Couldn't load settings. Reopen the popup to try again.");
});

boxes.forEach((box) =>
  box.addEventListener("change", async () => {
    const site = box.dataset.site;
    const checked = box.checked;
    show_status("");
    box.disabled = true;
    try {
      if (site === "allowSingleReels") {
        await with_timeout(chrome.storage.sync.set({ [site]: checked }));
      } else {
        const response = await with_timeout(chrome.runtime.sendMessage({ type: "set_site", site, enabled: checked }));
        if (!response?.ok) throw new Error("Blocking rules were not updated");
      }
    } catch (error) {
      box.checked = !checked;
      show_status(error === SETTINGS_TIMEOUT
        ? "Saving timed out. Reopen the popup to confirm your setting."
        : "Couldn't save that setting. Try again.");
    } finally {
      box.disabled = false;
    }
  })
);
