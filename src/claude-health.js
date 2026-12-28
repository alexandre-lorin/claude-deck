// Classifies only Claude's UI notices. No estimated balance or inferred reset time.
function classifyNotices(notices) {
  let result = { level: 'unknown', label: 'Quota inconnu', reset: '' };
  for (const raw of notices) {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text || text.length > 700) continue;
    const s = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘]/g, "'");
    // Context length and an overloaded service are not exhausted account usage.
    if (/context|longueur|length|conversation.{0,20}(long|limit)|overloaded|capacity|capacite/.test(s)) continue;
    // Explicit negation must not match the positive "limit ... reached" pattern.
    if (/\bnot (?:yet )?(?:reached|exceeded|exhausted)|\b(?:no|without) (?:usage |message )?limit|\b(?:pas|non) attein|(?:aucune|sans) limite/.test(s)) continue;
    const quota = /limit|quota|credit|usage|utilisation|messages? (?:restants?|left|remaining)|(?:out of|no|plus de|plus aucun) messages?/.test(s);
    if (!quota) continue;
    const percent = s.match(/\b(\d{1,3})\s*%/);
    const consumed = percent && /used|utilise|consomme/.test(s) && !/remaining|restant/.test(s);
    const exhausted = /limit.{0,55}(reached|exceeded|atteint|epuise)|(?:reached|hit|exceeded|atteint|depasse).{0,55}(limit|quota)|out of (?:messages|credits)|no (?:messages|credits) (?:left|remaining)|(?:credits?|quota).{0,30}(?:epuise|insuffisant|exhausted)|insufficient credits|\b0 messages? (?:left|restants?|remaining)|(?:ne|n').{0,35}plus (?:de|aucun) (?:messages?|credits?)/.test(s) || (consumed && Number(percent[1]) >= 100);
    const warning = /approach|approch|almost|presque|near.{0,15}limit/.test(s) || (consumed && Number(percent[1]) >= 75);
    if (!exhausted && !warning) continue;
    // Return a bounded time fragment only, never an arbitrary notice or chat text.
    const reset = text.match(/(?:resets?|réinitialis[\p{L}]*|reprise|réessaye[\p{L}]*|try again)\s*(?:à|at|dans|in|:)?\s*((?:(?:lun\w*|mar\w*|mer\w*|jeu\w*|ven\w*|sam\w*|dim\w*|mon\w*|tue\w*|wed\w*|thu\w*|fri\w*|sat\w*|sun\w*)[, ]+)?\d{1,2}(?:\s*(?::|h)\s*\d{2})?(?:\s*(?:am|pm|h|heures?|hours?|minutes?|min))?(?:\s*\d{1,2}\s*(?:min|minutes?))?)/iu);
    const next = { level: exhausted ? 'limited' : 'warning', label: exhausted ? 'Limite atteinte' : 'Limite proche', reset: reset ? reset[1].trim() : '' };
    if (consumed && !exhausted) next.label = `Limite proche · ${percent[1]} % utilisés`;
    if (result.level !== 'limited' || exhausted) result = next;
  }
  return result;
}
function inspectClaudeHealth(classify) {
  if (location.origin !== 'https://claude.ai') return { level: 'unknown', label: 'État non vérifié', reset: '' };
  // display:contents wrappers have no rectangle, but their children can be visible.
  const visible = e => {
    if (!e) return false;
    for (let p=e;p;p=p.parentElement) {
      const style=getComputedStyle(p);
      if (style.display==='none' || style.visibility==='hidden' || style.visibility==='collapse' || style.contentVisibility==='hidden' || p.getAttribute('aria-hidden')==='true') return false;
    }
    return !!e.getClientRects().length || getComputedStyle(e).display==='contents';
  };
  const excluded = '[contenteditable],textarea,article,pre,code,[data-message-author-role],[data-testid="user-message"],[data-testid="assistant-message"],.font-claude-message,[data-is-streaming]';
  const roots = new Set(document.querySelectorAll('[role="alert"],[role="status"],[role="dialog"],[data-sonner-toast],[data-radix-toast-viewport],[data-testid*="usage"],[data-testid*="limit"],[data-testid*="quota"],[data-testid*="credit"]'));
  // Claude also places notices beside the composer without ARIA roles.
  const input = [...document.querySelectorAll('.ProseMirror[contenteditable],textarea,[data-testid="chat-input"]')].find(visible);
  let parent = input?.parentElement;
  for (let depth = 0; parent && depth < 12 && !parent.matches('main,body'); depth++, parent = parent.parentElement) {
    for (const child of parent.children) if (!child.contains(input)) roots.add(child);
  }
  const notices = [];
  for (const root of roots) {
    if (!visible(root) || root.closest(excluded) || root.matches('[data-testid="transcript-list"],[role="feed"]')) continue;
    // Walk UI text nodes, rejecting message subtrees before accessing their text.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 1) return node.matches(excluded + ',script,style,nav,[data-testid="transcript-list"],[role="feed"]') || !visible(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = '', node;
    while ((node = walker.nextNode()) && text.length <= 700) text += node.textContent + ' ';
    if (text.trim()) notices.push(text);
  }
  return classify(notices);
}
const healthScript = `(${inspectClaudeHealth.toString()})(${classifyNotices.toString()})`;
function mergeHealth(previous, observed, now = Date.now()) {
  if (previous?.level === 'limited' && previous.source === 'user') return {...previous, stale:false};
  if (observed.level === 'limited') return { ...observed, stale: false };
  // A report or rejection is evidence at a moment in time, not a live balance.
  if (previous?.level === 'limited' && ['user','response'].includes(previous.source)) {
    const age = now - previous.observedAt;
    const stale = previous.stale === true || !Number.isFinite(age) || age < 0 || age > 5 * 60 * 1000;
    if (!stale || observed.level !== 'warning') return { ...previous, stale };
  }
  if (observed.level === 'warning') return { ...observed, stale: false };
  if (previous?.level === 'limited' || previous?.level === 'warning') return { ...previous, stale: true };
  return { ...observed, stale: false };
}
module.exports = { classifyNotices, inspectClaudeHealth, healthScript, mergeHealth };

// Observe only status/method/route of an existing request, never its payload or headers.
function healthFromResponse(details) {
  if (details.method !== 'POST' || details.statusCode !== 429) return null;
  let url;
  try { url = new URL(details.url); } catch (_) { return null; }
  if (url.origin !== 'https://claude.ai' || !/^\/api\/.+\/(?:completion|retry_completion)\/?$/.test(url.pathname)) return null;
  return {level:'limited',label:'Envoi limité',reset:'',source:'response',observedAt:Date.now()};
}
module.exports.healthFromResponse = healthFromResponse;
