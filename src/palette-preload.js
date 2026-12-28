const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('palette',{
  items:()=>ipcRenderer.invoke('palette:items'),
  choose:index=>ipcRenderer.invoke('palette:choose',index),
  searchChats:query=>ipcRenderer.invoke('palette:search-chats',query),
  refreshChats:()=>ipcRenderer.invoke('palette:refresh-chats'),
  openChat:(account,url)=>ipcRenderer.invoke('palette:open-chat',account,url),
  close:()=>ipcRenderer.invoke('palette:close'),
  onUpdated:callback=>ipcRenderer.on('palette:updated',callback)
});
