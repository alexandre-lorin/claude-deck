const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('deck', {
  openPalette:items=>ipcRenderer.invoke('palette:open',items), closePalette:()=>ipcRenderer.invoke('palette:close'),
  onPaletteExecute:cb=>ipcRenderer.on('ui:palette-execute',(_event,index)=>cb(index)),
  markLimit:(id,limited)=>ipcRenderer.invoke('surface:mark-limit',id,limited),
  checkHealth:id=>ipcRenderer.invoke('surface:check-health',id),
  setAllSidebars:collapsed=>ipcRenderer.invoke('surface:all-sidebars',collapsed),
  activationStatus:()=>ipcRenderer.invoke('activation:status'), activateAccounts:retryFailed=>ipcRenderer.invoke('activation:run',retryFailed===true), openActivation:id=>ipcRenderer.invoke('activation:open',id),
  acknowledgeActivation:(id,outcome)=>ipcRenderer.invoke('activation:acknowledge',id,outcome),
  onActivationState:cb=>ipcRenderer.on('activation-state',(_e,p)=>cb(p)),
  toggleSidebar:id=>ipcRenderer.invoke('surface:toggle-sidebar',id),
  getCssPreset:id=>ipcRenderer.invoke('css:preset',id),
  minimizePane:i=>ipcRenderer.invoke('workspace:minimize',i), restoreSurface:id=>ipcRenderer.invoke('workspace:restore',id), setComposer:visible=>ipcRenderer.invoke('workspace:composer',visible),
  setLayout:m=>ipcRenderer.invoke('workspace:set-layout',m), selectPane:i=>ipcRenderer.invoke('workspace:select-pane',i), assignSurface:(i,id)=>ipcRenderer.invoke('workspace:assign',i,id), suspendViews:s=>ipcRenderer.invoke('workspace:suspend-views',s),
  savePreset:n=>ipcRenderer.invoke('workspace:save-preset',n), loadPreset:id=>ipcRenderer.invoke('workspace:load-preset',id), deletePreset:id=>ipcRenderer.invoke('workspace:delete-preset',id), listPresets:()=>ipcRenderer.invoke('workspace:list-presets'),
  reload:id=>ipcRenderer.invoke('surface:reload',id), home:id=>ipcRenderer.invoke('surface:home',id), back:id=>ipcRenderer.invoke('surface:back',id), forward:id=>ipcRenderer.invoke('surface:forward',id), navigate:(id,url)=>ipcRenderer.invoke('surface:navigate',id,url), clearSurface:id=>ipcRenderer.invoke('surface:clear',id), openSurfaceExternal:id=>ipcRenderer.invoke('surface:open-external',id),
  manualProfiles:()=>ipcRenderer.invoke('catalog:manual-profiles'), prepareManualProfiles:numbers=>ipcRenderer.invoke('catalog:prepare-manual-profiles',numbers), copyManualEmail:number=>ipcRenderer.invoke('catalog:copy-manual-email',number),
  addSite:p=>ipcRenderer.invoke('catalog:add-site',p), getCss:id=>ipcRenderer.invoke('css:get',id), saveCss:(id,css)=>ipcRenderer.invoke('css:save',id,css), openExternal:url=>ipcRenderer.invoke('external:open',url),
  sendActive:text=>ipcRenderer.invoke('prompt:send-active',text), broadcastVisible:text=>ipcRenderer.invoke('prompt:broadcast-visible',text), sendTargets:(ids,text)=>ipcRenderer.invoke('prompt:send-targets',ids,text),
  captureVisible:()=>ipcRenderer.invoke('responses:capture-visible'), captureTargets:ids=>ipcRenderer.invoke('responses:capture-targets',ids),
  onBootstrap:cb=>ipcRenderer.on('bootstrap',(_e,p)=>cb(p)), onSurfaceState:cb=>ipcRenderer.on('surface-state',(_e,p)=>cb(p)), onWorkspaceState:cb=>ipcRenderer.on('workspace-state',(_e,p)=>cb(p)), onCatalogState:cb=>ipcRenderer.on('catalog-state',(_e,p)=>cb(p)), onOpenCommandPalette:cb=>ipcRenderer.on('ui:open-command-palette',()=>cb()), onSurfaceFinished:cb=>ipcRenderer.on('surface-finished',(_e,p)=>cb(p))
});
