const {_electron}=require('/tmp/deck-ui-tools/node_modules/playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const project=path.resolve(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'deck-chat-ui-'));let app;
const fixture=`<meta charset="utf-8"><div id="list" style="height:400px;overflow:auto"><i id="end"></i></div><script>
let count=0;function more(){for(let n=0;n<2&&count<6;n++){count++;const a=document.createElement('a');a.href='https://claude.ai/chat/00000000-0000-0000-0000-'+String(count).padStart(12,'0');a.setAttribute('aria-label',count===1?'Projet Réseau Test':'Autre Test '+count);a.style.display='block';a.style.height='250px';document.getElementById('end').before(a);}}more();new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))more();},{root:document.getElementById('list')}).observe(document.getElementById('end'));
</script>`;
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(req.url==='/recents'?fixture:'<h1>Conversation fictive</h1>');});
(async()=>{try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const harness=path.join(profile,'harness.cjs');
 fs.writeFileSync(harness,`const {app,session}=require('electron');app.setPath('userData',${JSON.stringify(profile)});app.whenReady().then(()=>{for(const id of ['claude-1','claude-2','claude-3','claude-4','claude-5','chatgpt-1','gemini-1','perplexity-1'])session.fromPartition('persist:claude-deck-v2-'+id).webRequest.onBeforeRequest({urls:['https://*/*']},(details,cb)=>cb({redirectURL:${JSON.stringify(base)}+new URL(details.url).pathname}));});require(${JSON.stringify(project+'/src/main.js')});`);
 app=await _electron.launch({executablePath:project+'/node_modules/electron/dist/electron',args:[harness,'--ozone-platform=wayland']});
 let root;for(let n=0;n<40;n++){root=app.windows().find(p=>p.url().endsWith('/index.html'));if(root)break;await new Promise(r=>setTimeout(r,250));}
 assert(root);assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
 await root.waitForFunction(()=>!!window.deck);
 await root.evaluate(()=>window.deck.openPalette([{label:'Commande fictive',hint:'Test',keywords:'test'}]));
 let palette;for(let n=0;n<40;n++){palette=app.windows().find(p=>p.url().endsWith('/palette.html'));if(palette)break;await new Promise(r=>setTimeout(r,250));}
 assert(palette);await palette.locator('#search').fill('reseau');
 await palette.waitForFunction(()=>document.getElementById('chat-status').textContent.includes('30 chats indexés')&&!document.getElementById('chat-status').textContent.includes('en cours'),{},{timeout:60000});
 await palette.waitForFunction(()=>document.querySelectorAll('#results button').length===5,{},{timeout:10000});assert.equal(await palette.locator('#results button').count(),5);
 const results=await palette.locator('#results button small').allTextContents();assert(results.includes('Claude 4 · Chat'));
 await palette.locator('#results button').filter({hasText:'Claude 4 · Chat'}).click();
 await new Promise(r=>setTimeout(r,700));
 const urls=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html')).contentView.children.map(v=>v.webContents?.getURL()).filter(Boolean));
 assert(urls.some(u=>u.endsWith('/chat/00000000-0000-0000-0000-000000000001')));
 const config=JSON.parse(fs.readFileSync(path.join(profile,'deck-v3.json')));assert(config.paneAssignments.includes('claude-4'));
 console.log(JSON.stringify({indexed:30,accounts:results,openedCorrectAccount:true,isolatedProfile:true}));
}finally{if(app)await app.close();server.close();fs.rmSync(profile,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;server.close();});
