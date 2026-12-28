// Run with Electron; isolated profile, synthetic HTTPS and a real Chromium DownloadItem.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {readChat,downloadArtifact}=require('../src/claude-transfer-adapter');
const {createHash}=require('node:crypto');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-native-transfer-'));app.setPath('userData',profile);
const url='https://claude.ai/chat/11111111-1111-1111-1111-111111111111',payload=Buffer.from('fixture ZIP bytes\n');
let win;
app.whenReady().then(async()=>{
 const ses=session.fromPartition('fixture-transfer');
 await ses.protocol.handle('https',request=>{
  if(request.url.includes('/api/'))return new Response(payload,{headers:{'content-type':'application/octet-stream','content-disposition':'attachment; filename="handoff.zip"'}});
  return new Response(`<!doctype html><title>Fixture handoff</title><nav><div data-testid="assistant-message">DO NOT EXPORT SIDEBAR</div></nav><main><div data-testid="user-message">Question</div><div data-testid="assistant-message"><div class="font-claude-message">Livraison existante</div><a href="/api/organizations/test/files/fixture">handoff.zip</a><a href="https://evil.invalid/file">External</a></div><div>Usage limit reached</div></main><button aria-label="Download fixture" onclick="location.href='/api/organizations/test/files/fixture'">Download fixture</button><textarea id="composer">DRAFT MUST REMAIN</textarea>`,{headers:{'content-type':'text/html; charset=utf-8'}});
 });
 win=new BrowserWindow({show:false,webPreferences:{session:ses,contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const snapshot=await readChat(win.webContents,{url},()=>{});
 assert.equal(snapshot.messages.length,2);assert(!JSON.stringify(snapshot).includes('DO NOT EXPORT'));assert.equal(snapshot.artifacts.length,2);assert.equal(snapshot.coverage.complete,false);
 assert.equal(await win.webContents.executeJavaScript('document.querySelector("textarea").value'),'DRAFT MUST REMAIN');
 const directory=path.join(profile,'downloads');fs.mkdirSync(directory,{mode:0o700});
 const result=await downloadArtifact(win.webContents,{url,artifact:snapshot.artifacts[0],directory},()=>{});
 assert.equal(result.bytes,payload.length);assert.equal(result.sha256,createHash('sha256').update(payload).digest('hex'));assert.deepEqual(fs.readFileSync(result.path),payload);assert.equal(fs.statSync(result.path).mode&0o777,0o600);
 const buttonDir=path.join(profile,'button-download');fs.mkdirSync(buttonDir,{mode:0o700});
 const buttonResult=await downloadArtifact(win.webContents,{url,artifact:snapshot.artifacts.find(a=>a.kind==='button'),directory:buttonDir},()=>{});assert.equal(buttonResult.sha256,result.sha256);assert(!fs.existsSync(buttonResult.path+'.part'));
 console.log('PASS: real Electron DOM read despite quota banner; no composer edit; genuine download and SHA256 verified.');
}).catch(error=>{console.error(error.stack);process.exitCode=1;}).finally(()=>{if(win&&!win.isDestroyed())win.destroy();app.quit();});
app.on('will-quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true});}catch{}});
