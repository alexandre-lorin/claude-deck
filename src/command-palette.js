const path = require('node:path');
function createCommandPalette({ BrowserWindow, ipcMain }, getParent, onChoose, chatSearch, onChat) {
  let window = null, items = [];
  const fromPalette = event => window && !window.isDestroyed() && event.sender === window.webContents;
  const close = () => { if (window && !window.isDestroyed()) window.close(); };
  ipcMain.handle('palette:search-chats', (event,query) => fromPalette(event) ? chatSearch.search(String(query||'').slice(0,300)) : null);
  ipcMain.handle('palette:refresh-chats', event => {if(fromPalette(event))chatSearch.refresh();});
  ipcMain.handle('palette:open-chat', async(event,account,url) => {
    if(!fromPalette(event))return;
    const chat=chatSearch.resolve(account,url);if(!chat)return;
    close();await onChat(chat);
  });
  ipcMain.handle('palette:items', event => fromPalette(event) ? items : []);
  ipcMain.handle('palette:choose', (event, index) => {
    if (!fromPalette(event) || !Number.isInteger(index) || index < 0 || index >= items.length) return;
    close(); onChoose(index);
  });
  ipcMain.handle('palette:close', event => {
    if (fromPalette(event) || event.sender === getParent()?.webContents) close();
  });
  ipcMain.handle('palette:open', (event, entries) => {
    const parent = getParent();
    if (!parent || event.sender !== parent.webContents || !Array.isArray(entries)) return;
    items = entries.slice(0,500).map((item,index) => ({index,label:String(item.label||'').slice(0,150),hint:String(item.hint||'').slice(0,80),keywords:String(item.keywords||'').slice(0,300)}));
    if (window && !window.isDestroyed()) { window.webContents.send('palette:updated'); window.show(); window.focus(); return; }
    // A native child window stays above WebContentsViews; no page is detached.
    window = new BrowserWindow({parent,modal:true,width:660,height:590,minWidth:420,minHeight:280,show:false,frame:false,resizable:true,skipTaskbar:true,autoHideMenuBar:true,title:'Commandes · Deck',backgroundColor:'#0d1219',webPreferences:{preload:path.join(__dirname,'palette-preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate', event=>event.preventDefault());
    window.once('ready-to-show',()=>{if(window&&!window.isDestroyed()){window.show();window.focus();}});
    window.on('closed',()=>{window=null;});
    window.loadFile(path.join(__dirname,'palette.html'));
  });
  return { close };
}
module.exports = { createCommandPalette };
