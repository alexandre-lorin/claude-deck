let services={},surfaces=[],presets=[],layoutMode=1,selectedPane=0,paneAssignments=['claude-1','claude-2','chatgpt-1','gemini-1'],editingService=null,paletteIndex=0,paletteItems=[],paneRects=[],minimizedSurfaces=[],composerVisible=false,shellOrigin={x:280,y:48};
const $=id=>document.getElementById(id), byId=id=>surfaces.find(s=>s.id===id), visiblePaneCount=()=>layoutMode;
const esc=v=>String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const PROVIDER_LOGOS={
  claude:'<svg class="provider-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 12V2.8M12 12l4.8-7.6M12 12l8.4-4.1M12 12l9.4 1.1M12 12l7.2 5.9M12 12l2.9 9M12 12l-2.9 9M12 12l-7.2 5.9M12 12L2.6 13.1M12 12L3.6 7.9M12 12L7.2 4.4"/></g><circle cx="12" cy="12" r="2.1" fill="currentColor"/></svg>',
  gemini:'<svg class="provider-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2.2c.35 5.45 4.35 9.45 9.8 9.8-5.45.35-9.45 4.35-9.8 9.8-.35-5.45-4.35-9.45-9.8-9.8 5.45-.35 9.45-4.35 9.8-9.8z"/><path fill="#ffffff" fill-opacity="0.28" d="M12 6.8c.2 2.8 2.4 5 5.2 5.2-2.8.2-5 2.4-5.2 5.2-.2-2.8-2.4-5-5.2-5.2 2.8-.2 5-2.4 5.2-5.2z"/></svg>',
  chatgpt:'<svg class="provider-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1"/><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1" transform="rotate(60 12 12)"/><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1" transform="rotate(120 12 12)"/><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1" transform="rotate(180 12 12)"/><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1" transform="rotate(240 12 12)"/><path d="M14.94 10.3L12 8.6V3.8a4.2 4.2 0 0 1 7.1 4.1" transform="rotate(300 12 12)"/></svg>',
  perplexity:'<svg class="provider-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v18M6.5 9V4.2L12 8.8l5.5-4.6V9M4.2 9h15.6v6.5H4.2zM6.5 15.5v4.3L12 15.5l5.5 4.3v-4.3M12 9l-5.5 6.5M12 9l5.5 6.5"/></svg>',
  custom:'<svg class="provider-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5"/><path d="M3.8 12h16.4M12 3.5c2.6 2.5 3.9 5.3 3.9 8.5s-1.3 6-3.9 8.5c-2.6-2.5-3.9-5.3-3.9-8.5s1.3-6 3.9-8.5Z"/></svg>'
};
const UI_ICONS={
  limit:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M4.2 11.8 11.8 4.2"/></svg>',
  sleep:'<svg class="inline-svg" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.8 8.6A4.7 4.7 0 0 1 5.4 3.2a4.8 4.8 0 1 0 5.4 5.4Z"/></svg>',
  sidebar:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M6 2.5v11"/></svg>',
  reduce:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3.5 8h9"/></svg>',
  close:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5"/></svg>',
  external:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 3H13v3.5"/><path d="M7.5 8.5 13 3"/><path d="M11.5 9.2v2.6a1.2 1.2 0 0 1-1.2 1.2H4.2A1.2 1.2 0 0 1 3 11.8V5.7a1.2 1.2 0 0 1 1.2-1.2h2.6"/></svg>',
  bolt:'<svg class="ui-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.1 2.2 4.3 8.8h3.6l-.9 5 4.8-6.6H8.2l.9-5Z"/></svg>',
  warn:'<svg class="inline-svg" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 2.2 12.2 11.4H1.8L7 2.2Z"/><path d="M7 5.8v2.6"/><circle cx="7" cy="10" r=".6" fill="currentColor" stroke="none"/></svg>',
  block:'<svg class="inline-svg" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.8"/><path d="M3.7 10.3 10.3 3.7"/></svg>'
};
const SERVICE_ACCENTS={claude:'#e5835c',gemini:'#7aa7ff',chatgpt:'#36d39e',perplexity:'#32cde0',custom:'#8fb0cc'};
const providerLogo=svc=>PROVIDER_LOGOS[svc]||PROVIDER_LOGOS.custom;
function quotaLevel(s){return s?.health?.stale?'unknown':s?.health?.level||'unknown'}
function visualStatus(s){return ['limited','warning'].includes(quotaLevel(s))?quotaLevel(s):s?.service==='claude'&&['ready','idle'].includes(s.status)?'idle':s?.status||'idle'}
function quotaText(s){const h=s?.health;if(!h)return 'Quota inconnu';return `${h.source==='user'?'Signalé par vous · ':h.source==='response'?'Refus d’envoi observé · ':h.stale?'Dernière alerte : ':''}${h.label}${h.reset?' · reprise '+h.reset:''}${h.stale?' · à revérifier':''}`}
function quotaBadge(s){
  if(s?.service!=='claude')return '';
  const level=quotaLevel(s),h=s.health;
  const icon=level==='limited'?UI_ICONS.block:level==='warning'?UI_ICONS.warn:'';
  const text=h?.stale?'Quota non vérifié':h?.source==='user'?'Limite signalée':h?.source==='response'?'Envoi limité':level==='limited'?'Limite atteinte':level==='warning'?'Limite proche':h?.label||'Quota inconnu';
  return `<span class="quota-badge ${level}" title="${esc(quotaText(s))}">${icon}<span>${esc(text)}</span></span>`;
}
function statusLabel(s){if(!s)return'inconnu';if(s.status==='dormant')return'en veille';if(s.status==='loading')return'chargement…';if(s.status==='error')return'erreur';return s.title&&s.title!==s.label?s.title:'prêt'}
function toast(m){$('toast').textContent=m;$('toast').classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>$('toast').classList.remove('show'),2100)}
function isLoaded(s){return Boolean(s&&s.status&&s.status!=='dormant')}
function renderTelemetry(){
  const total=surfaces.length;
  const loaded=surfaces.filter(isLoaded).length;
  const dormant=surfaces.filter(s=>s.status==='dormant').length;
  const loading=surfaces.filter(s=>s.status==='loading').length;
  const alerts=surfaces.filter(s=>s.status==='error'||quotaLevel(s)==='limited').length;
  const claudeAll=surfaces.filter(s=>s.service==='claude');
  const claudeLoaded=claudeAll.filter(isLoaded).length;
  const appAll=surfaces.filter(s=>s.service!=='claude');
  const appLoaded=appAll.filter(isLoaded).length;
  const cEl=$('claudeCount');if(cEl)cEl.textContent=`${claudeLoaded}/${claudeAll.length}`;
  const aEl=$('appCount');if(aEl)aEl.textContent=`${appLoaded}/${appAll.length}`;
  const pEl=$('presetCount');if(pEl)pEl.textContent=String(presets.length);
  const tel=$('fleetTelemetry');if(!tel)return;
  if(!total){tel.innerHTML='<span class="tel-pill">Initialisation…</span>';return;}
  const parts=[`<span class="tel-pill is-loaded"><i class="dot ${loaded?'ready':'dormant'}"></i><b>${loaded}/${total}</b> chargée${loaded>1?'s':''}</span>`];
  if(dormant>0)parts.push(`<span class="tel-pill is-dormant">${dormant} veille</span>`);
  if(loading>0)parts.push(`<span class="tel-pill is-loading">${loading} chg.</span>`);
  if(alerts>0)parts.push(`<span class="tel-pill is-alert">${alerts} alerte${alerts>1?'s':''}</span>`);
  tel.innerHTML=parts.join('');
}
function surfaceButton(s){
  const visible=paneAssignments.slice(0,visiblePaneCount());
  const paneIdx=visible.indexOf(s.id);
  const used=paneIdx!==-1,active=paneAssignments[selectedPane]===s.id,b=document.createElement('button'),logo=providerLogo(s.service);
  b.className=`surface ${active?'active':''} ${used&&!active?'in-pane':''} quota-${quotaLevel(s)}`;
  b.dataset.surfaceId=s.id;b.dataset.service=s.service||'custom';if(s.account)b.dataset.account=String(s.account);
  b.dataset.status=s.status||'idle';b.classList.toggle('minimized',minimizedSurfaces.includes(s.id));b.title=quotaText(s);
  const subIcon=s.status==='dormant'?UI_ICONS.sleep:'';
  let pill='';
  if(active)pill=`<i class="state-pill is-active">${visiblePaneCount()>1?`P${paneIdx+1}`:'ACTIF'}</i>`;
  else if(used)pill=`<i class="state-pill is-pane">P${paneIdx+1}</i>`;
  else if(s.status==='loading')pill='<i class="state-pill is-loading">CHG</i>';
  else if(s.status==='error')pill='<i class="state-pill is-error">ERR</i>';
  const avatarInner=s.service==='claude'?`${logo}<em class="acct-num">${s.account}</em>`:logo;
  b.innerHTML=`<span class="avatar service-${s.service||'custom'}">${avatarInner}</span><span class="surface-copy"><b>${esc(s.label)}</b><small class="surface-status">${subIcon}<span>${esc(statusLabel(s))}</span></small>${quotaBadge(s)}${s.health?.reset&&!s.health.stale?`<small class="quota-reset">Reprise ${esc(s.health.reset)}</small>`:''}</span><span class="right-stack"><span class="dot ${visualStatus(s)}"></span>${pill}</span>`;
  b.onclick=()=>window.deck.assignSurface(selectedPane,s.id);return b;
}
function accountControl(s){
  const row=document.createElement('div');row.className='account-row';row.dataset.service=s.service||'custom';if(s.account)row.dataset.account=String(s.account);row.appendChild(surfaceButton(s));
  if(s.service!=='claude')return row;
  const button=document.createElement('button');button.className='manual-limit';
  const marked=s.health?.source==='user'&&s.health.level==='limited';
  const label=marked?'Retirer ma limite signalée':'Signaler une limite';
  button.innerHTML=UI_ICONS.limit;
  button.setAttribute('aria-label',`${label} · ${s.label}`);button.title=`${label} · ${s.label}`;
  button.setAttribute('aria-pressed',String(marked));
  button.onclick=async()=>{button.disabled=true;try{await window.deck.markLimit(s.id,!marked);toast(marked?'Signalement retiré':'Limite signalée manuellement');}catch(error){toast(error.message);}finally{button.disabled=false;}};
  row.appendChild(button);return row;
}
function renderSidebar(){
  $('claudeList').innerHTML='';$('appList').innerHTML='';
  surfaces.forEach(s=>(s.service==='claude'?$('claudeList'):$('appList')).appendChild(accountControl(s)));
  $('presetList').innerHTML='';
  presets.forEach(p=>{
    const row=document.createElement('div');row.className='preset';
    row.innerHTML=`<button class="preset-load"><b>${esc(p.name)}</b><small>${p.layoutMode} panneau${p.layoutMode>1?'x':''}</small></button><button class="preset-del" title="Supprimer ce workspace" aria-label="Supprimer ${esc(p.name)}">${UI_ICONS.close}</button>`;
    row.querySelector('.preset-load').onclick=()=>window.deck.loadPreset(p.id);
    row.querySelector('.preset-del').onclick=async()=>{presets=await window.deck.deletePreset(p.id);renderSidebar();renderTelemetry()};
    $('presetList').appendChild(row);
  });
}
function renderOverlay(){
  $('paneOverlay').innerHTML='';$('paneOverlay').dataset.layout=String(layoutMode);
  for(let i=0;i<visiblePaneCount();i++){
    const s=byId(paneAssignments[i]),el=document.createElement('div');
    const r=paneRects[i];if(!r)continue;
    const frame=document.createElement('section');
    frame.className=`pane-frame ${i===selectedPane?'selected':''} quota-${quotaLevel(s)}`;
    frame.dataset.service=s?.service||'custom';if(s?.account)frame.dataset.account=String(s.account);
    frame.style.setProperty('--pane-accent',SERVICE_ACCENTS[s?.service]||SERVICE_ACCENTS.custom);
    if(r)Object.assign(frame.style,{left:`${r.x-shellOrigin.x}px`,top:`${r.y-shellOrigin.y}px`,width:`${r.width}px`,height:`${r.height}px`});
    el.className=`pane-tag ${i===selectedPane?'selected':''}`;
    const select=document.createElement('button');select.className='pane-select';select.title=`${s?.label||''} · ${s?.title||''}`;
    const paneLogo=providerLogo(s?.service);
    select.innerHTML=`<span class="pane-badge">${paneLogo}${s?.service==='claude'?`<em>${s.account}</em>`:''}</span><b>${esc(s?.title&&s.title!==s.label?s.title.replace(/ - Claude$/,''):s?.label||'Vide')}</b><i class="dot ${visualStatus(s)}"></i>`;
    select.onclick=()=>window.deck.selectPane(i);el.appendChild(select);
    if(s?.service==='claude'){const badge=document.createElement('button');badge.className='pane-quota';badge.innerHTML=quotaBadge(s);badge.title=quotaText(s)+' · Cliquer pour vérifier les alertes';badge.setAttribute('aria-label',`${badge.title} · ${s.label}`);badge.onclick=async()=>{badge.disabled=true;try{await window.deck.checkHealth(s.id);toast('Alertes du compte vérifiées');}catch(e){toast(e.message);}finally{badge.disabled=false;}};el.appendChild(badge);}
    if(s?.service==='claude'){
      const menu=document.createElement('button');menu.className='pane-sidebar-toggle';
      menu.innerHTML=UI_ICONS.sidebar;menu.title=s.sidebarCollapsed?'Ouvrir le menu Claude':'Replier le menu Claude';
      menu.setAttribute('aria-label',`${menu.title} · ${s.label}`);
      menu.setAttribute('aria-expanded',String(!s.sidebarCollapsed));
      menu.onclick=async()=>{
        menu.disabled=true;
        try{const result=await window.deck.toggleSidebar(s.id);if(!result?.found)toast('Menu Claude non détecté sur cette page');}
        catch(e){toast(e.message||'Menu indisponible');}
        finally{menu.disabled=false;}
      };
      el.appendChild(menu);
    }
    if(s?.service==='claude')el.appendChild(ClaudeCompanion.create(s));
    const reduce=document.createElement('button');reduce.className='pane-reduce';reduce.innerHTML=UI_ICONS.reduce;reduce.title=`Réduire ${s?.label||'ce panneau'}`;reduce.setAttribute('aria-label',reduce.title);reduce.onclick=()=>window.deck.minimizePane(i);el.appendChild(reduce);
    frame.appendChild(el);$('paneOverlay').appendChild(frame);
  }
}
function renderStatus(){$('statusStrip').innerHTML='';paneAssignments.slice(0,visiblePaneCount()).forEach((id,i)=>{const s=byId(id),x=document.createElement('button');x.className=`mini ${i===selectedPane?'active':''}`;x.dataset.service=s?.service||'custom';if(s?.account)x.dataset.account=String(s.account);x.innerHTML=`<span class="dot ${visualStatus(s)}"></span><b>P${i+1}</b><span>${esc(s?.label||'')}</span>`;x.onclick=()=>window.deck.selectPane(i);$('statusStrip').appendChild(x)})}
function renderTop(){const s=byId(paneAssignments[selectedPane]);$('activeName').textContent=s?.label||'Aucun';$('activeDot').className=`dot ${visualStatus(s)}`;const wrap=$('activeName').closest('.address-wrap');if(wrap){wrap.dataset.service=s?.service||'custom';if(s?.account)wrap.dataset.account=String(s.account);else delete wrap.dataset.account;}if(document.activeElement!==$('address'))$('address').value=s?.url||'';document.querySelectorAll('button[data-layout]').forEach(b=>b.classList.toggle('active',Number(b.dataset.layout)===layoutMode));if(document.activeElement!==$('paneCount'))$('paneCount').value=layoutMode;$('paneCount').max=surfaces.length||1}
function renderMenus(){const all=surfaces.filter(s=>s.service==='claude').every(s=>s.sidebarCollapsed);$('allMenusBtn').title=all?'Ouvrir tous les menus Claude':'Replier tous les menus Claude';$('allMenusBtn').setAttribute('aria-expanded',String(!all));}
function renderChrome(){
  document.documentElement.style.setProperty('--top',shellOrigin.y+'px');
  document.documentElement.style.setProperty('--bottom',composerVisible?'118px':'0px');
  document.querySelector('footer.bottom').hidden=!composerVisible;
  $('composerToggle').setAttribute('aria-pressed',String(composerVisible));
  $('reducedEmpty').hidden=!paneRects.length||paneRects.some(Boolean);
}
function receiveWorkspace(p){layoutMode=p.layoutMode;selectedPane=p.selectedPane;paneAssignments=p.paneAssignments;paneRects=p.paneRects||paneRects;minimizedSurfaces=p.minimizedSurfaces||[];composerVisible=p.composerVisible===true;shellOrigin=p.shellOrigin||shellOrigin;}
function render(){renderChrome();const limited=surfaces.filter(s=>quotaLevel(s)==='limited').length;$('quotaSummary').textContent=limited?`${limited} compte${limited>1?'s':''} signalé${limited>1?'s':''} en limite`:'Surveillance des alertes Claude';$('quotaSummary').classList.toggle('limited',limited>0);renderTelemetry();renderMenus();renderSidebar();renderOverlay();renderStatus();renderTop()}
async function showModal(id){await window.deck.suspendViews(true);$(id).classList.remove('hidden');setTimeout(()=>$(id).querySelector('input,textarea')?.focus(),10)}
async function closeModal(id){$(id).classList.add('hidden');if(document.querySelectorAll('.modal:not(.hidden)').length===0)await window.deck.suspendViews(false)}
async function openManualProfiles(){
  try{
    const profiles=await window.deck.manualProfiles();const list=$('manualProfileList');list.replaceChildren();
    profiles.forEach(p=>{
      const row=document.createElement('div');row.className='manual-profile-row';
      const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.value=String(p.number);check.disabled=p.prepared;check.checked=!p.prepared;
      const name=document.createElement('span');name.textContent=p.email;label.append(check,name);row.append(label);
      const status=document.createElement('small');status.textContent=p.prepared?'Préparé':'À préparer';row.append(status);
      const copy=document.createElement('button');copy.type='button';copy.textContent='Copier';copy.setAttribute('aria-label','Copier '+p.email);
      copy.onclick=async()=>{try{await window.deck.copyManualEmail(p.number);$('manualProfileStatus').textContent='Adresse copiée';}catch(e){toast(e.message)}};row.append(copy);
      if(p.prepared){const open=document.createElement('button');open.type='button';open.textContent='Ouvrir';open.onclick=async()=>{await closeModal('manualProfilesModal');await window.deck.assignSurface(selectedPane,p.id)};row.append(open)}
      list.append(row);
    });
    $('manualProfileStatus').textContent='Les comptes ne sont pas créés ni connectés.';
    await showModal('manualProfilesModal');
  }catch(e){toast(e.message||'Préparation indisponible')}
}
$('manualProfilesBtn').onclick=openManualProfiles;
$('manualSelectAll').onclick=()=>document.querySelectorAll('#manualProfileList input:not(:disabled)').forEach(check=>check.checked=true);
$('prepareManualProfiles').onclick=async()=>{
  const selected=[...document.querySelectorAll('#manualProfileList input:checked:not(:disabled)')].map(x=>Number(x.value));
  if(!selected.length){$('manualProfileStatus').textContent='Aucun nouveau profil sélectionné.';return;}
  const btn=$('prepareManualProfiles');btn.disabled=true;
  try{const r=await window.deck.prepareManualProfiles(selected);$('manualProfileStatus').textContent=`${r.added} conteneur(s) préparé(s). Connexion manuelle requise.`;await openManualProfiles();}
  catch(e){$('manualProfileStatus').textContent=e.message;}finally{btn.disabled=false}
};
async function openCss(){
  const s=byId(paneAssignments[selectedPane]);if(!s)return;
  editingService=s.service;
  try {
    const p=await window.deck.getCss(editingService);
    const count=surfaces.filter(x=>x.service===editingService).length;
    $('cssTitle').textContent=`Apparence · ${services[editingService]?.name||editingService}`;
    $('cssScope').textContent=`Partagé par les ${count} compte${count>1?'s':''} de ce service. Conservé après redémarrage.`;
    $('cssPath').textContent='';$('cssEditor').value=p.css;
    $('deckThemeBtn').hidden=editingService!=='claude';
    $('saveCss').textContent=`Appliquer aux ${count} compte${count>1?'s':''}`;
    $('cssAdvanced').open=false;
    await showModal('cssModal');
    (editingService==='claude'?$('deckThemeBtn'):$('nativeThemeBtn')).focus();
  } catch(e) { toast(e.message||'Impossible d’ouvrir les réglages'); }
}
function commandItems(){const items=[];surfaces.forEach(s=>items.push({label:`Ouvrir ${s.label}`,hint:'Service IA',keywords:`${s.label} ${s.service}`,run:()=>window.deck.assignSurface(selectedPane,s.id)}));presets.forEach(p=>items.push({label:`Workspace : ${p.name}`,hint:`${p.layoutMode} panneau${p.layoutMode>1?'x':''}`,keywords:p.name,run:()=>window.deck.loadPreset(p.id)}));items.push(
...(byId(paneAssignments[selectedPane])?.service==='claude'?[
{label:'Signaler manuellement une limite sur le compte actif',hint:'Quota',keywords:'quota limite manuel',run:()=>window.deck.markLimit(paneAssignments[selectedPane],true)},
{label:'Effacer le signalement de limite du compte actif',hint:'Quota',keywords:'quota effacer manuel',run:()=>window.deck.markLimit(paneAssignments[selectedPane],false)}]:[]),
{label:'Réduire le panneau actif',hint:'Workspace',keywords:'réduire ranger minimize',run:()=>window.deck.minimizePane(selectedPane)},
...minimizedSurfaces.map(id=>({label:`Restaurer ${byId(id)?.title||byId(id)?.label||id}`,hint:'Panneau réduit',keywords:'restaurer réduire',run:()=>window.deck.restoreSurface(id)})),
{label:'Réinitialiser la session du compte actif',hint:'Compte',keywords:'reset cookies déconnexion',run:()=>$('resetBtn').click()},
{label:'Disposition 1 panneau',hint:'Workspace',keywords:'single focus',run:()=>window.deck.setLayout(1)}, {label:'Disposition 2 panneaux',hint:'Workspace',keywords:'split',run:()=>window.deck.setLayout(2)}, {label:'Disposition 4 panneaux',hint:'Workspace',keywords:'grid',run:()=>window.deck.setLayout(4)},
{label:'Afficher tous les comptes et services',hint:'Workspace',keywords:'all tous 5 8',run:()=>window.deck.setLayout(surfaces.length)},
{label:'Préparer les profils V7–V11',hint:'Identités locales',keywords:'google connexion manuel profil V7 V8 V9 V10 V11',run:()=>openManualProfiles()}, {label:'Ajouter un service web',hint:'Catalogue',keywords:'new site url',run:()=>{closePalette(false);showModal('siteModal')}}, {label:'Modifier le CSS du site actif',hint:'Style',keywords:'css theme',run:()=>{closePalette(false);openCss()}}, {label:'Ouvrir dans le navigateur',hint:'Navigation',keywords:'external browser',run:()=>window.deck.openSurfaceExternal(paneAssignments[selectedPane])}, {label:'Afficher la saisie globale',hint:'Workspace',keywords:'broadcast prompt saisie',run:async()=>{await window.deck.setComposer(true);$('globalPrompt').focus()}}, {label:'Comparer les réponses',hint:'V4',keywords:'capture responses compare',run:()=>openCompare()}
);return items}
async function openPalette(){paletteItems=commandItems();await window.deck.openPalette(paletteItems.map(({label,hint,keywords})=>({label,hint,keywords})));}
async function closePalette(){await window.deck.closePalette();}
window.deck.onPaletteExecute(index=>{const item=paletteItems[index];if(item)Promise.resolve(item.run()).catch(error=>toast(error.message));});

async function sendPrompt(mode){
  const text=$('globalPrompt').value.trim(); if(!text){toast('Saisissez un prompt avant d’envoyer');return}
  const btn=mode==='all'?$('broadcastBtn'):$('sendActiveBtn'); const old=btn.textContent; btn.disabled=true; btn.textContent='Envoi…';
  try{
    const results=mode==='all'?await window.deck.broadcastVisible(text):await window.deck.sendActive(text);
    const ok=results.filter(r=>r.ok).length, bad=results.filter(r=>!r.ok);
    toast(bad.length?`${ok} envoyé · ${bad.length} adaptateur(s) à régler`:`${ok} prompt${ok>1?'s':''} envoyé${ok>1?'s':''}`);
  }catch(e){toast(e.message||'Envoi impossible')}finally{btn.disabled=false;btn.textContent=old}
}
async function loadComparison(){
  $('compareGrid').innerHTML='<div class="compare-item"><pre>Capture en cours…</pre></div>';
  const rows=await window.deck.captureVisible(); $('compareGrid').innerHTML='';
  rows.forEach(r=>{const el=document.createElement('section');el.className=`compare-item ${r.text?'':'empty'}`;el.innerHTML=`<header><b>${esc(r.label)}</b><span>${r.generating?'génère…':r.ok?'capturé':'introuvable'}</span></header><pre>${esc(r.text||r.error||'Aucune réponse détectée. Le site a peut-être changé son DOM.')}</pre>`;$('compareGrid').appendChild(el)});
}
async function openCompare(){await showModal('compareModal');await loadComparison()}

window.deck.onBootstrap(p=>{services=p.services;surfaces=p.surfaces;presets=p.presets||[];receiveWorkspace(p);render()});
window.deck.onSurfaceState(p=>{const s=byId(p.id);if(s)Object.assign(s,p);render()});
window.deck.onWorkspaceState(p=>{receiveWorkspace(p);render()});
window.deck.onCatalogState(p=>{services=p.services;surfaces=p.surfaces;presets=p.presets||presets;render()});
window.deck.onOpenCommandPalette(openPalette);
window.deck.onSurfaceFinished(p=>{toast(`${p.label} · fin de génération observée`);const s=byId(p.id);if(s){s.status='ready';render()} });

document.querySelectorAll('button[data-layout]').forEach(b=>b.onclick=()=>window.deck.setLayout(Number(b.dataset.layout)).catch(e=>toast(e.message)));
$('paneCount').onchange=async()=>{try{await window.deck.setLayout(Number($('paneCount').value))}catch(e){toast(e.message);$('paneCount').value=layoutMode}};
$('sendActiveBtn').onclick=()=>sendPrompt('active');$('broadcastBtn').onclick=()=>sendPrompt('all');$('compareBtn').onclick=openCompare;$('refreshCompare').onclick=loadComparison;$('globalPrompt').addEventListener('keydown',e=>{if(e.ctrlKey&&e.key==='Enter'){e.preventDefault();sendPrompt(e.shiftKey?'all':'active')}});
$('composerToggle').onclick=()=>window.deck.setComposer(!composerVisible);$('moreBtn').onclick=openPalette;
window.addEventListener('deck:companion-info',e=>toast(e.detail.label));
$('reload').onclick=()=>window.deck.reload(paneAssignments[selectedPane]);$('home').onclick=()=>window.deck.home(paneAssignments[selectedPane]);$('back').onclick=()=>window.deck.back(paneAssignments[selectedPane]);$('forward').onclick=()=>window.deck.forward(paneAssignments[selectedPane]);$('externalBtn').onclick=()=>window.deck.openSurfaceExternal(paneAssignments[selectedPane]);$('cssBtn').onclick=openCss;$('commandBtn').onclick=openPalette;$('addSiteBtn').onclick=()=>showModal('siteModal');$('savePresetBtn').onclick=()=>showModal('presetModal');
$('address').addEventListener('keydown',e=>{if(e.key==='Enter'){window.deck.navigate(paneAssignments[selectedPane],$('address').value);$('address').blur()}});
$('deckThemeBtn').onclick=async()=>{
  try{$('cssEditor').value=await window.deck.getCssPreset(editingService);$('cssPath').textContent='Thème terminal prêt. Cliquez sur Appliquer pour le voir.';}
  catch(e){$('cssPath').textContent=e.message;}
};
$('nativeThemeBtn').onclick=()=>{$('cssEditor').value='';$('cssPath').textContent='Style d’origine prêt. Cliquez sur Appliquer pour le retrouver.';};
$('saveCss').onclick=async()=>{
  const button=$('saveCss');button.disabled=true;
  try{
    const r=await window.deck.saveCss(editingService,$('cssEditor').value);
    if(!r.ok){$('cssPath').textContent=`Style enregistré : ${r.applied} compte(s) mis à jour, ${r.failed} échec(s). Réessayez après le chargement.`;return;}
    await closeModal('cssModal');
    toast(`Apparence appliquée aux ${r.applied} compte${r.applied>1?'s':''}`);
  }catch(e){$('cssPath').textContent=e.message||'Application impossible';}
  finally{button.disabled=false;}
};
$('resetBtn').onclick=async()=>{const id=paneAssignments[selectedPane],s=byId(id);if(s&&confirm(`Réinitialiser ${s.label} ?\n\nCookies, cache et connexion seront supprimés.`)){await window.deck.clearSurface(id);toast(`${s.label} réinitialisé`)}};
$('createSite').onclick=async()=>{try{const s=await window.deck.addSite({name:$('siteName').value,url:$('siteUrl').value});await closeModal('siteModal');$('siteName').value='';$('siteUrl').value='';window.deck.assignSurface(selectedPane,s.id);toast(`${s.label} ajouté`)}catch(e){toast(e.message||'Impossible d’ajouter le site')}};
$('createPreset').onclick=async()=>{const p=await window.deck.savePreset($('presetName').value);presets=await window.deck.listPresets();await closeModal('presetModal');$('presetName').value='';renderSidebar();renderTelemetry();toast(`${p.name} sauvegardé`)};
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>closeModal(b.dataset.close));document.querySelectorAll('.modal').forEach(m=>m.onclick=e=>{if(e.target===m)closeModal(m.id)});

window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openPalette()}if(e.key==='Escape'){const m=document.querySelector('.modal:not(.hidden)');if(m)closeModal(m.id)}});
render();

$('allMenusBtn').onclick=async()=>{
  try{const collapsed=!surfaces.filter(s=>s.service==='claude').every(s=>s.sidebarCollapsed);await window.deck.setAllSidebars(collapsed);toast(collapsed?'Menus Claude repliés':'Menus Claude ouverts');}
  catch(e){toast(e.message);}
};
let activationDetailsOpen=false;
let lastActivationState;
function renderActivation(state){
  lastActivationState=state;
  if(state.running)activationDetailsOpen=true;
  const problems=state.results.filter(r=>['error','limited'].includes(r.status)||r.status==='uncertain'&&/interrompue/.test(r.error||''));
  const box=$('activationBox');if(box)box.classList.toggle('has-alert',problems.length>0||Boolean(state.needsReview));
  $('activateBtn').disabled=state.running||!state.configured||state.needsReview;
  const btnText=state.running?'Envoi en cours…':state.results.length?'Relancer Activation Tokens':'Activation Tokens';
  $('activateBtn').innerHTML=`${UI_ICONS.bolt}<span>${esc(btnText)}</span>`;
  const confirmed=state.results.filter(r=>r.status==='confirmed'&&r.engine==='rendered-v1').length;
  $('activationSummary').textContent=state.configured?`« ${state.text} » → 5 comptes${state.results.length?` · ${confirmed}/5 confirmées`:''}`:"Conversations d’activation à configurer";
  const detailsVisible=activationDetailsOpen||problems.length>0||Boolean(state.needsReview);
  if(!detailsVisible){
    $('activationSummary').textContent=state.needsReview?'Ancien envoi à vérifier avant un nouvel essai.':`« ${state.text} » → 5 comptes`;
  }
  let detailsButton=$('activationDetailsBtn');
  if(!detailsButton){
    detailsButton=document.createElement('button');detailsButton.id='activationDetailsBtn';
    $('activationSummary').after(detailsButton);
    detailsButton.onclick=()=>{activationDetailsOpen=!activationDetailsOpen;renderActivation(lastActivationState);};
  }
  detailsButton.hidden=!state.results.length||problems.length>0||Boolean(state.needsReview);
  detailsButton.textContent=detailsVisible?'Masquer les détails':'Voir le dernier essai';
  detailsButton.setAttribute('aria-expanded',String(detailsVisible));
  $('activationResults').hidden=!detailsVisible;
  $('retryActivationBtn').hidden=!detailsVisible||!state.results.some(r=>['error','limited'].includes(r.status));
  $('retryActivationBtn').disabled=state.running;
  $('activationResults').replaceChildren();
  for(const result of state.results){
    const legacy=result.engine!=='rendered-v1'&&result.status!=='uncertain';
    const row=document.createElement('div');row.className=`activation-result ${legacy?'legacy':result.status}`;
    const captions={confirmed:`OK · ${result.verifiedManually?'Vérifié par vous':'Réponse reçue'} ${result.time||''}`,limited:'Limite atteinte',uncertain:'Sans confirmation',sent:'Ancien envoi non vérifié',error:'Échec',sending:result.phase||'Envoi…',pending:'En attente'};
    const label=document.createElement('span');label.textContent=`${result.label} · ${legacy?'Ancien essai · à retester':captions[result.status]||'À vérifier'}`;
    if(result.error)label.title=result.error;
    const open=document.createElement('button');open.innerHTML=UI_ICONS.external;open.title=`Ouvrir Activation Tokens · ${result.label}`;open.setAttribute('aria-label',open.title);open.onclick=()=>window.deck.openActivation(result.id).catch(e=>toast(e.message));
    row.append(label,open);$('activationResults').appendChild(row);
    if(result.error){const detail=document.createElement('small');detail.className='activation-error';detail.textContent=result.error;$('activationResults').appendChild(detail);}
    if(result.status==='uncertain'){
      for(const [outcome,text] of [['received','Réponse présente'],['missing','Message absent · autoriser un essai']]){
        const checked=document.createElement('button');checked.textContent=text;checked.title='À utiliser après vérification du chat';checked.disabled=state.running;
        checked.onclick=async()=>{try{renderActivation(await window.deck.acknowledgeActivation(result.id,outcome));}catch(error){toast(error.message)}};
        $('activationResults').appendChild(checked);
      }
    }
  }
}
window.deck.onActivationState(renderActivation);
window.deck.activationStatus().then(renderActivation).catch(e=>toast(e.message));
$('activateBtn').onclick=async()=>{try{renderActivation(await window.deck.activateAccounts())}catch(e){toast(e.message)}};

$('retryActivationBtn').onclick=async()=>{try{renderActivation(await window.deck.activateAccounts(true))}catch(e){toast(e.message)}};
