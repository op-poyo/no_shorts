const DEFAULTS = { youtube: true, instagram: true, facebook: true, tiktok: true, allowSingleReels: true };
const boxes = document.querySelectorAll("input[data-site]");
const settings_status = document.getElementById("settings_status");

function show_status(message) {
  settings_status.textContent = message;
  settings_status.hidden = !message;
}

boxes.forEach((box) => (box.disabled = true));
chrome.storage.sync.get(DEFAULTS).then((settings) => {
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
        await chrome.storage.sync.set({ [site]: checked });
      } else {
        const response = await chrome.runtime.sendMessage({ type: "set_site", site, enabled: checked });
        if (!response?.ok) throw new Error("Blocking rules were not updated");
      }
    } catch {
      box.checked = !checked;
      show_status("Couldn't save that setting. Try again.");
    } finally {
      box.disabled = false;
    }
  })
);
