import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{collect} from '../worker/index.js';
const env={DISCORD_GUILD_ID:'123456789012345678',DISCORD_TOKEN:'fake-secret',FIREBASE_WEB_API_KEY:'fake-key',ADMIN_UIDS:'admin',ALLOWED_ORIGINS:'https://example.test'};
const token='header.'+Buffer.from(JSON.stringify({auth_time:1234})).toString('base64url')+'.sig';
const req=(p,method='GET',auth=true,origin='https://example.test')=>new Request('https://worker.test'+p,{method,headers:{Origin:origin,...(auth?{Authorization:'Bearer '+token}:{})}});
const resp=v=>new Response(JSON.stringify(v),{status:200});
test('管理者だけGETを許可し、ロール・Botを返さない',async t=>{
 const calls=[];t.mock.method(globalThis,'fetch',async(url,opts)=>{
   calls.push([url,opts.method]);
   if(url.includes('identitytoolkit'))return resp({users:[{localId:'admin',validSince:'0'}]});
   assert.match(url,/guilds\/123456789012345678\/members\?limit=1000/);
   return resp([{user:{id:'223456789012345678',username:'abc',global_name:'表示名'},nick:'サーバー名',roles:['should-not-return']},{user:{id:'323456789012345678',username:'bot',bot:true}}]);
 });
 let r=await worker.fetch(req('/api/members'),env);assert.equal(r.status,200);
 let j=await r.json();assert.deepEqual(j.members,[{id:'223456789012345678',username:'abc',displayName:'サーバー名'}]);
 assert.equal(calls.length,2);assert.equal(calls[1][1],'GET');
 for(const [path,method,auth,origin,expected] of [['/api/members','POST',true,'https://example.test',405],['/api/members','GET',false,'https://example.test',401],['/api/members','GET',true,'https://wrong.test',403],['/api/sync','GET',true,'https://example.test',404]]){
   r=await worker.fetch(req(path,method,auth,origin),env);assert.equal(r.status,expected);
 }
 assert.equal(calls.length,2);
});
test('管理者ではないFirebaseアカウントを拒否',async t=>{
 t.mock.method(globalThis,'fetch',async()=>resp({users:[{localId:'not-admin'}]}));
 const r=await worker.fetch(req('/api/members'),env);assert.equal(r.status,403);
});
test('1000人を超える場合も全ページ取得',async t=>{
 const page=Array.from({length:1000},(_,i)=>({user:{id:String(200000000000000000n+BigInt(i)),username:'name'+i}}));
 let calls=0;t.mock.method(globalThis,'fetch',async url=>{calls++;return resp(calls===1?page:[{user:{id:'200000000000001000',username:'last'}}]);});
 const r=await collect(env);assert.equal(r.members.length,1001);assert.equal(calls,2);
});
test('2ページ目が失敗したら部分結果を返さない',async t=>{
 const page=Array.from({length:1000},(_,i)=>({user:{id:String(200000000000000000n+BigInt(i)),username:'name'+i}}));
 let calls=0;t.mock.method(globalThis,'fetch',async()=>++calls===1?resp(page):new Response('rate limited',{status:429}));
 await assert.rejects(()=>collect(env),/回数制限/);
});

test('管理者にだけ除外IDを返し、参加者取得時は対象外を除く',async t=>{
 const excluded='223456789012345678',other='323456789012345678';
 const e={...env,EXCLUDED_DISCORD_IDS:excluded};
 t.mock.method(globalThis,'fetch',async url=>url.includes('identitytoolkit')?resp({users:[{localId:'admin',validSince:'0'}]}):resp([{user:{id:excluded,username:'owner'}},{user:{id:other,username:'member'}}]));
 const meta=await worker.fetch(req('/api/me'),e);assert.deepEqual(await meta.json(),{uid:'admin',excludedIds:[excluded]});
 const r=await worker.fetch(req('/api/members'),e);const j=await r.json();
 assert.equal(j.excludedCount,1);assert.deepEqual(j.excludedIds,[excluded]);assert.deepEqual(j.members.map(m=>m.id),[other]);
 const denied=await worker.fetch(req('/api/me','GET',false),e);assert.equal(denied.status,401);assert.equal('excludedIds' in await denied.json(),false);
});
