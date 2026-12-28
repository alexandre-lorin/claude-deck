function chatUrl(value) {
  const url = new URL(String(value));
  if (url.origin !== 'https://claude.ai' || !/^\/chat\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/?$/i.test(url.pathname)) {
    throw new Error('Lien de conversation Claude invalide');
  }
  return url.origin + url.pathname.replace(/\/$/, '');
}
// Runs in the page. Never return the draft or any conversation content to Deck.
function composerAction(action, expectedUrl, text) {
  if (location.origin + location.pathname.replace(/\/$/, '') !== expectedUrl) {
    return { error: 'Conversation inaccessible : vérifier la connexion à ce compte' };
  }
  const visible = e => Boolean(e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  const input = ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'textarea']
    .map(s => [...document.querySelectorAll(s)].find(e => visible(e) && !e.disabled && !e.readOnly)).find(Boolean);
  const attemptKey = Symbol.for('deck.activationAttempt');
  const editKey = Symbol.for('deck.composerEdit');
  const responseSelectors = ['[data-testid="assistant-message"]', '[data-message-author-role="assistant"]', '.font-claude-message'];
  const userSelectors = ['[data-testid="user-message"]', '[data-message-author-role="user"]'];
  const groups = selectors => selectors.map(selector => [...document.querySelectorAll(selector)]);
  const generating = () => [...document.querySelectorAll('button')].some(b => visible(b) && (/^(stop|arrêter|arreter)(\b|\s)/i.test(b.getAttribute('aria-label') || '') || b.getAttribute('data-testid') === 'chat-input-stop'));
  if (action === 'confirm') {
    const attempt = window[attemptKey];
    if (!attempt || attempt.url !== expectedUrl) return { error: 'Confirmation indisponible : vérifier le chat ↗', code: 'uncertain' };
    attempt.sawWorking ||= generating();
    const userAdded = groups(userSelectors).some((nodes, i) => nodes.length > attempt.users[i]);
    const responseAdded = groups(responseSelectors).some((nodes, i) => nodes.length > attempt.responses[i] && nodes.at(-1).textContent.trim().length > 0);
    return { ready: responseAdded && (userAdded || attempt.sawWorking) };
  }
  if (!input) return { ready: false, reason: 'Champ de message introuvable : ouvrir le chat avec ↗' };
  // ProseMirror stores line breaks in block elements, not textContent.
  const plain = node => {
    if (node.tagName === 'TEXTAREA') return node.value;
    if (!node.childNodes) return node.innerText ?? node.textContent ?? '';
    if (node.nodeType === 3) return node.textContent;
    if (node.tagName === 'BR') return '\n';
    const children = [...node.childNodes];
    if (children.length === 1 && children[0].tagName === 'BR') return '';
    return children.map((child, i) => {
      const block = e => /^(P|DIV|PRE|LI|UL|OL|BLOCKQUOTE|H[1-6])$/.test(e?.tagName || '');
      const separator = i && (block(child) || block(children[i-1])) ? '\n' : '';
      return separator + plain(child);
    }).join('');
  };
  const normalize = value => String(value).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  text = normalize(text);
  const read = () => normalize(plain(input));
  const value = read().trim();
  const nativeSend = b => b.getAttribute('data-testid') === 'chat-input-send';
  const isSend = b => ['chat-input-send', 'send-button', 'send-message-button'].includes(b.getAttribute('data-testid')) ||
    /^(send( message)?|envoyer( le message)?|submit message)(\s*\([^)]*\))?$/i.test(b.getAttribute('aria-label') || b.getAttribute('title') || '');
  let container = input.parentElement;
  while (container && container !== document.body && ![...container.querySelectorAll('button')].some(isSend)) container = container.parentElement;
  const controls = container ? [...container.querySelectorAll('button')].filter(isSend) : [];
  const buttons = [...document.querySelectorAll('button')].filter(visible);
  const working = buttons.some(b => /^(stop|arrêter|arreter)(\b|\s)/i.test(b.getAttribute('aria-label') || '') || b.getAttribute('data-testid') === 'chat-input-stop');
  // Never replace a non-empty draft, even one containing repeated copies of the prompt.
  const reusable = !value || value === text;
  const hasRichDraft = () => Boolean(input.querySelector?.('img, [contenteditable="false"]'));
  if (action === 'prepare' || action === 'fill') {
    if (working) return { error: 'Une réponse est déjà en cours' };
    if (!reusable) {
      const edit = window[editKey];
      const code = edit?.url === expectedUrl && edit.typing ? 'composer_text_mismatch' : action === 'fill' ? 'draft_changed' : 'draft_present';
      return { error: code === 'composer_text_mismatch' ? 'Texte saisi non conforme après saisie : brouillon conservé, aucun envoi' : 'Autre brouillon présent : le conserver ou le retirer dans le chat ↗ avant de réessayer', code };
    }
    if (hasRichDraft()) return { error: 'Contenu enrichi dans le brouillon : vérifier le chat ↗', code: 'draft_rich_content' };
    if (!controls.length) return { ready: false, reason: 'Contrôles du chat en cours de chargement : aucun message saisi' };
    if (action === 'prepare') { window[editKey] = { url: expectedUrl, typing: false }; return { ready: true }; }
    if (value === text) return { ready: true }; // Resume without inserting a second copy.
    const pending = window[editKey];
    if (pending?.url === expectedUrl && pending.pasteDispatched) {
      return { ready: false, code: 'composer_edit_pending', reason: 'Le collage n’a pas été confirmé : aucun envoi effectué' };
    }
    // Focus, selection and editing are one operation in the page, including hidden views.
    window[editKey] = { url: expectedUrl, typing: true };
    input.focus();
    if (input.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      const range = document.createRange();
      range.selectNodeContents(input);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (!document.execCommand('insertText', false, text)) {
        // Chromium can refuse native editing in an offscreen window. On a still
        // empty editor, let its paste handler update the editor model instead.
        // Never overwrite an existing draft or touch the system clipboard.
        if (!value && !read() && input.isConnected && !hasRichDraft() &&
            typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
          const clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', text);
          window[editKey].pasteDispatched = true;
          // An unclaimed paste must not block a later native edit on an empty field.
          if (input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))) window[editKey].pasteDispatched = false;
          return { ready: false, reason: 'Vérification du texte collé…' };
        }
        return { ready: false, code: 'composer_edit_pending', reason: 'Éditeur temporairement indisponible : aucun envoi effectué' };
      }
    }
    return { ready: false, reason: 'Vérification du texte saisi…' };
  }
  if (action !== 'submit') return { error: 'Action d’activation inconnue' };
  if (working) return { error: 'Une réponse est déjà en cours' };
  if (hasRichDraft()) return { error: 'Contenu enrichi ajouté au brouillon : aucun envoi', code: 'draft_rich_content' };
  if (value !== text) return { ready: false, reason: 'Texte saisi non confirmé : aucun clic sur Envoyer, réessayer ou vérifier le chat ↗' };
  // Claude hides its toolbar with visibility:hidden in detached views, even when
  // the native send control is enabled. Accept that one unambiguous control only;
  // never force CSS, click a disabled control or fall back to an arbitrary button.
  const candidates = controls.filter(b => visible(b) || (controls.length === 1 && nativeSend(b) && b.getClientRects().length && !b.closest('[inert],[aria-hidden="true"]')));
  const enabled = candidates.filter(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.hasAttribute('data-disabled'));
  if (enabled.length > 1) return { error: 'Plusieurs boutons Envoyer : vérifier le chat ↗' };
  const send = enabled[0];
  if (!send) return { ready: false, reason: candidates.length ? 'Bouton Envoyer désactivé : vérifier le chat ↗' : 'Bouton Envoyer non reconnu : vérifier le chat ↗' };
  // Virtualized transcripts retain a constant number of rows. Track logical
  // message identities, not DOM counts (nor text: repeated prompts are valid).
  const identity = node => {
    for (let e = node, depth = 0; e && depth < 14; e = e.parentElement, depth++) {
      for (const attr of ['data-turn-key', 'data-message-id', 'data-message-uuid']) {
        const value = e.getAttribute(attr);
        if (value) return attr + ':' + value;
      }
      if (e.getAttribute('data-testid') === 'transcript-row') {
        const index = e.getAttribute('data-rs-index') ?? e.getAttribute('data-index');
        if (index !== null) return 'row:' + index;
      }
    }
    return null;
  };
  const snapshot = selectors => groups(selectors).map(nodes => ({
    count: nodes.length, keys: new Set(nodes.map(identity).filter(Boolean)),
    maxRow: Math.max(-1, ...nodes.map(identity).filter(k => k?.startsWith('row:')).map(k => Number(k.slice(4))))
  }));
  const fresh = (node, baseline, count) => {
    if (!node) return false;
    const key = identity(node);
    if (key && baseline.keys.size) return key.startsWith('row:')
      ? Number(key.slice(4)) > baseline.maxRow : !baseline.keys.has(key);
    return count > baseline.count;
  };
  window[attemptKey] = { url: expectedUrl, users: groups(userSelectors).map(nodes => nodes.length), responses: groups(responseSelectors).map(nodes => nodes.length),
    userBaseline: snapshot(userSelectors), responseBaseline: snapshot(responseSelectors), fresh, matchesPrompt: node => normalize(plain(node)) === text, sawWorking: false };
  send.click();
  return { ready: true };
}
module.exports={chatUrl,composerAction};
