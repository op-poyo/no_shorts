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

function update_ruleset(site, enabled) {
  return chrome.declarativeNetRequest.updateEnabledRulesets(
    enabled ? { enableRulesetIds: [site] } : { disableRulesetIds: [site] },
  );
}

async function save_setting(site, enabled) {
  if (site === "allowSingleReels") return chrome.storage.sync.set({ [site]: enabled });
  await update_ruleset(site, enabled);
  try {
    await chrome.storage.sync.set({ [site]: enabled });
  } catch (error) {
    const saved = await chrome.storage.sync.get({ [site]: DEFAULTS[site] });
    await update_ruleset(site, saved[site]);
    throw error;
  }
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
      await with_timeout(save_setting(site, checked));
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
