// Run against the real UI with fake Firebase and Discord, never real external requests.
const fs=require('node:fs'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const guild='123456789012345678',a='223456789012345678',b='323456789012345678',c='423456789012345678',d='523456789012345678',owner='623456789012345678';
const mockDB={members:{a:{name:'登録名A',discordStatus:'joined',discordId:a,discordGuildId:guild,discordName:'old',discordDisplayName:'old'},b:{name:'既存名B',discordStatus:'invited'},c:{name:'未招待の方',discordStatus:'not_invited'},d:{name:'離脱の方',discordStatus:'joined',discordId:b,discordGuildId:guild,discordName:'left',discordDisplayName:'left'},owner:{name:'管理対象外の鯖主',discordStatus:'joined',discordId:owner,discordGuildId:guild,discordName:'owner',discordDisplayName:'owner'}},badges:{'2026-11':{a:5,b:3,c:1,d:2},'2026-12':{a:4,b:2,c:1,owner:5}}};
const remotes=[{id:a,username:'new',displayName:'変更名A'},{id:c,username:'B',displayName:'既存名B'},{id:d,username:'newbie',displayName:'新規参加者'}];
const dbCode=`
const state=window.__db=${JSON.stringify(mockDB)},subs=[];window.__writes=[];let seq=0;
function getp(p){return p.split('/').filter(Boolean).reduce((o,k)=>o?.[k],state);}
function snap(p){return {val:()=>structuredClone(getp(p)??null)};}
function put(p,v){const keys=p.split('/').filter(Boolean),key=keys.pop();let o=state;for(const k of keys)o=o[k]??={};if(v===null)delete o[key];else o[key]=structuredClone(v);}
function emit(){subs.forEach(s=>s.cb(snap(s.p)));}
export const getDatabase=()=>({}),ref=(db,p='')=>({p}),push=r=>({p:r.p+'/-new'+(++seq),key:'-new'+seq}),get=async r=>snap(r.p);
export async function set(r,v){put(r.p,v);window.__writes.push(r.p);emit();}
export async function remove(r){return set(r,null);}
export async function update(r,v){for(const [k,x]of Object.entries(v))put([r.p,k].filter(Boolean).join('/'),x);window.__writes.push(r.p);emit();}
export function onValue(r,cb){const s={p:r.p,cb};subs.push(s);queueMicrotask(()=>cb(snap(s.p)));return ()=>{const i=subs.indexOf(s);if(i>=0)subs.splice(i,1);};}
export async function runTransaction(r,cb){if(window.__race){state.members.b.name='他端末で更新';emit();}const next=cb(structuredClone(getp(r.p)));if(next===undefined)return {committed:false};await set(r,next);return {committed:true};}
`;
const authCode=`const auth={currentUser:null},subs=[];export const getAuth=()=>auth,browserSessionPersistence={},setPersistence=async()=>{};export function onAuthStateChanged(a,cb){subs.push(cb);queueMicrotask(()=>cb(a.currentUser));}export async function signInWithEmailAndPassword(){auth.currentUser={getIdToken:async()=>'test'};subs.forEach(cb=>cb(auth.currentUser));}export async function signOut(){auth.currentUser=null;subs.forEach(cb=>cb(null));}`;
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');
 if(u.pathname==='/api/me'||u.pathname==='/api/members'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(u.pathname.endsWith('/me')?{uid:'fake',excludedIds:[owner]}:{guildId:guild,members:remotes,excludedIds:[owner],excludedCount:1,fetchedAt:Date.now()}));return;}
 if(u.pathname==='/config.js'){res.setHeader('Content-Type','text/javascript');res.end('export const config={firebase:{},apiBase:'+JSON.stringify('http://127.0.0.1:'+server.address().port)+'}');return;}
 const name=u.pathname==='/'?'index.html':u.pathname.slice(1);
 if(!['index.html','app.js','reconcile.js'].includes(name)){res.statusCode=404;res.end();return;}
 res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript; charset=utf-8':'text/html; charset=utf-8');res.end(fs.readFileSync(path.join(__dirname,'..',name)));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({...(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{}),args:['--no-sandbox']});
 try{
 const ctx=await browser.newContext({viewport:{width:390,height:844}});await ctx.route('**/*',async route=>{
   const url=route.request().url();
   if(url.startsWith(origin))return route.continue();
   if(url.startsWith('https://www.gstatic.com/firebasejs/'))return route.fulfill({contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:url.endsWith('firebase-database.js')?dbCode:url.endsWith('firebase-auth.js')?authCode:'export const initializeApp=()=>({});'});
   return route.abort();
 });
 const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.goto(origin);await page.locator('#email').fill('test@example.test');await page.locator('#password').fill('fake');await page.locator('#loginForm button').click();
 await page.locator('#collect').waitFor({state:'visible'});await page.waitForFunction(()=>!document.querySelector('#collect').disabled);
 assert.equal(await page.locator('#memberCount').textContent(),'4');assert.equal(await page.locator('#joinedCount').textContent(),'2');
 assert.equal(await page.locator('#qualifiedCount').textContent(),'2');
 assert.equal(await page.locator('#inviteCount').textContent(),'2');
 assert.equal(await page.locator('#filter option[value="qualified"]').textContent(),'星2以上');
 await page.locator('#filter').selectOption('qualified');
 assert.equal(await page.locator('#memberList .member-row').count(),2);
 assert.ok(await page.getByRole('button',{name:'既存名Bさんを星2に設定'}).isVisible());
 await page.locator('#filter').selectOption('all');
 assert.equal(await page.getByText('管理対象外の鯖主',{exact:true}).count(),0);
 const initial=await page.evaluate(()=>structuredClone(window.__db));await page.locator('#collect').click();await page.locator('#review').waitFor({state:'visible'});
 assert.match(await page.locator('#collectStatus').textContent(),/管理対象外1人を除外/);assert.equal(await page.locator('#diffCount').textContent(),'2');assert.equal(await page.locator('#unmatchedCount').textContent(),'2');assert.equal(await page.locator('#unlinkedCount').textContent(),'2');
 assert.deepEqual(await page.evaluate(()=>window.__db),initial);assert.deepEqual(await page.evaluate(()=>window.__writes),[]);
 await page.locator('#matchNames').click();assert.equal(await page.locator('select[data-remote="'+c+'"]').inputValue(),'b');assert.equal(await page.locator('select[data-remote="'+d+'"]').inputValue(),'');
 await page.locator('select[data-remote="'+d+'"]').selectOption('new');
 for(const width of [320,390,768,1080,1081,1100,1280]){
   await page.setViewportSize({width,height:1000});await page.waitForTimeout(70);
   const dims=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
   assert.ok(dims.scroll<=dims.width+1,JSON.stringify(dims));
 }
 await page.screenshot({path:path.resolve(__dirname,'../preview.png'),fullPage:true});
 await page.locator('#apply').click();await page.locator('#review').waitFor({state:'hidden'});
 const saved=await page.evaluate(()=>structuredClone(window.__db));assert.deepEqual(saved.badges,initial.badges);assert.deepEqual(saved.members.owner,initial.members.owner);
 assert.equal(saved.members.a.name,'登録名A');assert.equal(saved.members.a.discordDisplayName,'変更名A');assert.equal(saved.members.b.discordId,c);assert.equal(saved.members.c.discordStatus,'not_invited');assert.equal(saved.members.d.discordStatus,'left');assert.equal(Object.values(saved.members).find(m=>m.discordId===d).name,'新規参加者');
 assert.deepEqual(await page.evaluate(()=>window.__writes),['members']);
 await page.locator('#collect').click();await page.locator('#review').waitFor({state:'visible'});assert.equal(await page.locator('#diffCount').textContent(),'0');assert.equal(await page.locator('#unmatchedCount').textContent(),'0');await page.locator('#cancel').click();
 // Manual badge entry still works; changes only selected month / ID.
 await page.locator('#memberList button[data-star="2"][data-id="a"]').click();await page.waitForFunction(()=>Object.keys(window.__db.badges).some(m=>window.__db.badges[m].a===2));
 const afterStar=await page.evaluate(()=>structuredClone(window.__db));assert.equal(afterStar.badges['2026-11'].a,5);
 // A linked person can be detached without deleting history.
 await page.locator('#memberList button[data-unlink="b"]').click();await page.waitForFunction(()=>!window.__db.members.b.discordId);
 assert.equal(await page.evaluate(()=>window.__db.members.b.name),'既存名B');
 assert.equal(await page.evaluate(()=>window.__db.badges['2026-11'].b),3);
 // Concurrent edit during commit prevents the staged roster from overwriting Firebase.
 await page.locator('#collect').click();await page.locator('#review').waitFor({state:'visible'});
 await page.locator('select[data-remote="'+c+'"]').selectOption('b');await page.evaluate(()=>window.__race=true);
 await page.locator('#apply').click();await page.waitForFunction(()=>document.querySelector('#collectStatus').textContent.includes('別の端末'));
 assert.equal(await page.evaluate(()=>window.__db.members.b.name),'他端末で更新');assert.equal(await page.evaluate(()=>window.__db.members.b.discordId),undefined);
 assert.deepEqual(errors,[]);console.log('Browser: login, preview no write, matching, apply, repeat, badge entry, mobile widths passed.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
