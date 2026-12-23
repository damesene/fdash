// Plugin SDK, page head script (m6-plan item 17): applies fdash's theme to a plugin page before its
// first paint, so the page is styled from its first frame. fdash puts the theme's `--fd-*` tokens
// in the fragment of the page's URL (`#--fd-fg=...&--fd-surface=...`, never sent to a server); this
// script sets them on the root element. `connect` applies the same tokens again from `init` and
// every later change. Reference it as a classic script, the first in the page's head, so it runs
// before anything is drawn (not `type="module"`, `defer` or `async`, which run later):
//
//   <script src="fdash-theme.js"></script>
//
// It is a file, not inline code, because the page's Content-Security-Policy runs scripts only from
// the plugin's own files. A token is taken only by the protocol's rules (`FrameThemeSchema`): a
// name of `--fd-` and lower-case letters, digits and dashes, a value of at most 200 characters.
(() => {
  const NAME = /^--fd-[a-z0-9-]+$/;
  let tokens;
  try {
    tokens = new URLSearchParams(window.location.hash.slice(1));
  } catch {
    return;
  }
  const { style } = document.documentElement;
  for (const [name, value] of tokens) {
    if (NAME.test(name) && value.length <= 200) style.setProperty(name, value);
  }
})();
