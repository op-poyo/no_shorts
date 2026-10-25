// Extension pages can't run inline scripts, so the "Go back" button lives here.
const back = document.getElementById("back");
if (history.length > 1) {
  back.addEventListener("click", () => history.back());
} else {
  // Opened in a fresh tab: there's nowhere to go back to.
  back.hidden = true;
}
