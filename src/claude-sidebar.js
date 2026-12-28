// Ne lit que la structure de navigation, jamais le contenu des conversations.
function sidebarController(collapsed) {
  if (location.hostname !== 'claude.ai') return { supported: false };
  const key = '__deckSidebarController';
  if (!window[key]) {
    const state = { collapsed: true, target: null };
    const style = document.createElement('style');
    style.textContent = 'html[data-deck-sidebar-collapsed="true"] [data-deck-sidebar-target] { display: none !important; }';
    function locate() {
      if (!style.isConnected) document.documentElement.appendChild(style);
      if (state.target?.isConnected) return;
      state.target = null;
      const candidates = document.querySelectorAll('nav, aside, [data-testid="sidebar"], [data-testid="sidebar-container"]');
      for (let el of candidates) {
        if (el.querySelector('[contenteditable="true"], textarea')) continue;
        const navigation = [...el.querySelectorAll('a[href]')].some(a => {
          try { return /^\/(new|recents|projects|chat)(\/|$)/.test(new URL(a.href).pathname); }
          catch (_) { return false; }
        });
        const rect = el.getBoundingClientRect();
        if (!navigation || rect.width < 100 || rect.width > 420 || rect.height < innerHeight * 0.4) continue;
        // Inclure son conteneur étroit pour libérer aussi sa colonne flex.
        for (let depth = 0; depth < 2; depth++) {
          const parent = el.parentElement;
          if (!parent || parent === document.body || parent.tagName === 'MAIN') break;
          const bounds = parent.getBoundingClientRect();
          if (bounds.width > rect.width + 32 || parent.querySelector('[contenteditable="true"], textarea')) break;
          el = parent;
        }
        state.target = el;
        el.setAttribute('data-deck-sidebar-target', '');
        break;
      }
    }
    let timer;
    state.observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(locate, 100);
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
    state.locate = locate;
    window[key] = state;
  }
  const state = window[key];
  state.collapsed = collapsed;
  state.locate();
  document.documentElement.setAttribute('data-deck-sidebar-collapsed', String(collapsed));
  return { supported: true, found: Boolean(state.target), collapsed };
}

exports.sidebarScript = collapsed => `(${sidebarController.toString()})(${Boolean(collapsed)})`;
