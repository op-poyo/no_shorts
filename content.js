// YouTube, Instagram and Facebook are single-page apps: clicking a Short or Reel
// changes the URL with JavaScript, which never hits the network rules.
// This script:
//   1. cancels clicks on blocked links and shows a small, rate-limited notice
//   2. watches the URL and bounces back if a blocked page is reached anyway
//   3. toggles the CSS classes that hide Shorts/Reels entry points
//
// Instagram/Facebook "single reel" mode: one reel opened from DMs, the home feed
// or a link is allowed. The Reels feed is blocked, and so is going straight from
// one reel to another (the swipe-to-next-reel loop).

const DEFAULTS = { youtube: true, instagram: true, facebook: true, allowSingleReels: true };
const BLOCKED_URL = chrome.runtime.getURL("blocked.html");

const host = location.hostname;
const site = host.includes("youtube.com")
  ? "youtube"
  : host.includes("instagram.com")
  ? "instagram"
  : host.includes("facebook.com")
  ? "facebook"
  : null;

// feed:   always blocked (the endless-scroll surfaces)
// single: one reel; allowed unless single reels are switched off or you came from another reel
const RULES = {
  youtube: {
    feed: /^\/shorts(\/|$)/,
    feedMsg: "Shorts are blocked",
  },
  instagram: {
    // The Reels tab (/reels/), audio pages (/reels/audio/...) and profile Reels tabs.
    feed: /^\/(reels\/?$|reels\/audio\/|[^/]+\/reels\/?$)/,
    // One reel: /reel/<id> (DMs) or /reels/<id> (home feed). Checked after `feed`.
    single: /^\/reels?\/([^/]+)/,
    feedMsg: "The Reels feed is blocked",
  },
  facebook: {
    feed: /^\/(reels|watch\/reels?|[^/]+\/reels)(\/|$)/,
    single: /^\/reel\/([^/?]+)/,
    feedMsg: "The Reels feed is blocked",
  },
};
const CHAIN_MSG = "One reel at a time: swiping to the next is blocked";
const SINGLE_OFF_MSG = "Reels are blocked";

let settings = { ...DEFAULTS };
const rule = site && RULES[site];

// Returns a message if going from `prev` to `path` should be blocked, else null.
function verdict(path, prev) {
  if (!rule || !settings[site]) return null;
  if (rule.feed.test(path)) return rule.feedMsg;
  const m = rule.single && path.match(rule.single);
  if (m) {
    if (!settings.allowSingleReels) return SINGLE_OFF_MSG;
    const p = prev && prev.match(rule.single);
    if (p && p[1] !== m[1]) return CHAIN_MSG; // a different reel straight after a reel
  }
  return null;
}

// ---------- Toast with rate limiting ----------
// One toast at a time. Repeat blocks while it's showing just bump a counter
// (no new animation). After that, at most one new toast every COOLDOWN_MS.
const TOAST_MS = 3000;
const COOLDOWN_MS = 8000;
let toastHost, toastText, hideTimer, lastShown = 0, count = 0, visible = false, lastMsg = "";

function buildToast() {
  toastHost = document.createElement("div");
  toastHost.id = "no-shorts-toast";
  // Shadow DOM so the site's CSS can't restyle or hide it.
  const shadow = toastHost.attachShadow({ mode: "closed" });
  shadow.innerHTML = `
    <style>
      .t { position: fixed; left: 50%; bottom: 32px; z-index: 2147483647;
           transform: translate(-50%, 12px); opacity: 0; pointer-events: none;
           display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 32px);
           padding: 11px 16px; border-radius: 10px; box-sizing: border-box;
           background: #1f1f1f; color: #f2f2f2; box-shadow: 0 4px 16px rgba(0,0,0,.25);
           font: 500 14px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
           transition: opacity .18s ease, transform .18s ease; }
      .t.on { opacity: 1; transform: translate(-50%, 0); }
      .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #ff5a4f; }
      @media (prefers-reduced-motion: reduce) { .t { transition: none; } }
    </style>
    <div class="t" role="status" aria-live="polite"><span class="dot"></span><span class="m"></span></div>`;
  toastText = shadow.querySelector(".m");
  toastHost._box = shadow.querySelector(".t");
}

function toast(msg) {
  const now = Date.now();
  if (visible) {
    count = msg === lastMsg ? count + 1 : 1;
    lastMsg = msg;
    toastText.textContent = count > 1 ? `${msg} (×${count})` : msg;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideToast, TOAST_MS);
    return;
  }
  if (now - lastShown < COOLDOWN_MS) return; // rate limited: stay quiet
  if (!toastHost) buildToast();
  if (!toastHost.isConnected) (document.body || document.documentElement).appendChild(toastHost);
  lastShown = now;
  count = 1;
  lastMsg = msg;
  toastText.textContent = msg;
  visible = true;
  requestAnimationFrame(() => toastHost._box.classList.add("on"));
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideToast, TOAST_MS);
}

function hideToast() {
  visible = false;
  if (toastHost) toastHost._box.classList.remove("on");
}

// ---------- Click guard ----------
document.addEventListener(
  "click",
  (e) => {
    if (!rule) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    let url;
    try {
      url = new URL(a.href, location.href);
    } catch {
      return;
    }
    if (url.hostname !== location.hostname) return;
    const msg = verdict(url.pathname, location.pathname);
    if (msg) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toast(msg);
    }
  },
  true
);

// ---------- Navigation watcher ----------
// lastPath only ever holds an allowed page, so after bouncing back we don't
// re-trigger on the page we returned to.
let lastPath = location.pathname;
let bouncing = false;

function onNavigate() {
  const path = location.pathname;
  if (path === lastPath || bouncing) return;
  const msg = verdict(path, lastPath);
  if (!msg) {
    lastPath = path;
    return;
  }
  toast(msg);
  bounce(path);
}

// Go back to the page you were on; if that doesn't work, show the blocked page.
function bounce(blockedPath) {
  bouncing = true; // go back once, not once per poll
  history.back();
  setTimeout(() => {
    bouncing = false;
    if (location.pathname === blockedPath) {
      location.replace(BLOCKED_URL + "?from=" + encodeURIComponent(site));
    }
  }, 1000);
}

// Full page load straight onto a blocked page (no previous page to go back to).
function checkInitial() {
  if (verdict(location.pathname, null)) {
    location.replace(BLOCKED_URL + "?from=" + encodeURIComponent(site));
  }
}

window.addEventListener("popstate", onNavigate);
document.addEventListener("yt-navigate-finish", onNavigate); // YouTube's own event
// Content scripts run in an isolated world and can't see the page's pushState
// calls, so poll the URL as a backstop.
setInterval(onNavigate, 250);

// ---------- Settings ----------
// The CSS is switched on by a data attribute on <html>, e.g.
// data-no-shorts="instagram allow-single". A data attribute rather than a class,
// because Instagram overwrites <html class="...">. An observer puts it back if
// the site removes it anyway.
const ATTR = "data-no-shorts";
function attrValue() {
  return [settings[site] && site, settings.allowSingleReels && "allow-single"].filter(Boolean).join(" ");
}
function applyClasses() {
  const root = document.documentElement;
  if (!root || !site) return;
  const v = attrValue();
  if (root.getAttribute(ATTR) !== v) root.setAttribute(ATTR, v);
}
function watchRoot() {
  applyClasses();
  new MutationObserver(applyClasses).observe(document.documentElement, {
    attributes: true,
    attributeFilter: [ATTR],
  });
}
if (site) {
  // At document_start <html> may not exist yet; wait for it if so.
  if (document.documentElement) watchRoot();
  else
    new MutationObserver((_, obs) => {
      if (document.documentElement) {
        obs.disconnect();
        watchRoot();
      }
    }).observe(document, { childList: true });
}

chrome.storage.sync.get(DEFAULTS).then((s) => {
  settings = s;
  applyClasses();
  checkInitial();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const k in changes) if (k in DEFAULTS) settings[k] = changes[k].newValue;
  applyClasses();
});

applyClasses();
checkInitial();
