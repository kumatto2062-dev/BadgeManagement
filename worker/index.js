// BadgeManagement専用。Discordに対する操作はGETのみ。
// Tokenをブラウザ・GitHubに置かないこと。
class AppError extends Error { constructor(message,status=400){super(message);this.status=status;} }
const ids=s=>(s||'').split(',').map(s=>s.trim()).filter(Boolean);
const validId=s=>typeof s==='string'&&/^\d{17,20}$/.test(s);
function exclusions(env) {
  const result=[...new Set(ids(env.EXCLUDED_DISCORD_IDS))];
  if(result.some(id=>!validId(id)))throw new AppError('管理対象外IDの設定形式を確認してください',503);
  return result;
}
const timedFetch=(url,opts={})=>fetch(url,{...opts,signal:AbortSignal.timeout(15000)});
async function auth(request,env) {
  const token=/^Bearer (.+)$/.exec(request.headers.get('Authorization')||'')?.[1];
  if(!token)throw new AppError('管理者としてログインしてください',401);
  if(!env.FIREBASE_WEB_API_KEY||!ids(env.ADMIN_UIDS).length)throw new AppError('WorkerのFirebase認証設定を確認してください',503);
  const r=await timedFetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(env.FIREBASE_WEB_API_KEY),{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})
  });
  if(!r.ok)throw new AppError('認証に失敗しました。再ログインしてください',401);
  const u=(await r.json()).users?.[0];
  if(!u||u.disabled||!ids(env.ADMIN_UIDS).includes(u.localId))throw new AppError('管理者権限がありません',403);
  try {
    const segment=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    const claims=JSON.parse(atob(segment));
    if(!Number.isFinite(claims.auth_time)||claims.auth_time<Number(u.validSince||0))throw Error();
  } catch {throw new AppError('認証に失敗しました。再ログインしてください',401);}
  return u.localId;
}
export async function collect(env) {
  if(!validId(env.DISCORD_GUILD_ID)||!env.DISCORD_TOKEN)throw new AppError('WorkerのDiscord設定を確認してください',503);
  const members=[],seen=new Set(),excludedIds=exclusions(env),excluded=new Set(excludedIds);let after='',excludedCount=0;
  // 完全取得できなかった場合は部分結果を返さず処理を中止する。
  for(let n=0;n<25;n++){
    const url='https://discord.com/api/v10/guilds/'+env.DISCORD_GUILD_ID+'/members?limit=1000'+(after?'&after='+after:'');
    const r=await timedFetch(url,{method:'GET',headers:{Authorization:'Bot '+env.DISCORD_TOKEN}});
    if(r.status===429)throw new AppError('Discordの取得回数制限です。時間をおいて再試行してください',429);
    if(!r.ok)throw new AppError('Discord参加者の取得に失敗しました（'+r.status+'）。Botの参加・Server Members Intentを確認してください',502);
    const page=await r.json();
    if(!Array.isArray(page)||page.length>1000)throw new AppError('Discordの応答が不正です',502);
    for(const m of page){
      const u=m?.user;
      if(!validId(u?.id)||seen.has(u.id)||(after&&BigInt(u.id)<=BigInt(after)))throw new AppError('参加者一覧を完全に取得できませんでした。再取得してください',502);
      seen.add(u.id);
      if(u.bot)continue;
      if(excluded.has(u.id)){excludedCount++;continue;}
      if(typeof u.username!=='string'||!u.username)throw new AppError('Discord参加者の名前が不正です',502);
      // rolesフィールドを読み取らない・返さない。
      members.push({id:u.id,username:u.username,displayName:m.nick||u.global_name||u.username});
    }
    if(page.length<1000)return {guildId:env.DISCORD_GUILD_ID,members,excludedIds,excludedCount,fetchedAt:Date.now()};
    after=page.reduce((a,m)=>BigInt(m.user.id)>BigInt(a)?m.user.id:a,'0');
  }
  throw new AppError('参加者一覧が取得上限を超えました。保存は行いません',503);
}
export default {async fetch(request,env){
  const origin=request.headers.get('Origin'),allowed=ids(env.ALLOWED_ORIGINS||'https://kumatto2062-dev.github.io');
  const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff'};
  if(origin&&allowed.includes(origin))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization','Access-Control-Allow-Methods':'GET, OPTIONS'});
  const respond=(v,status=200)=>new Response(JSON.stringify(v),{status,headers});
  try{
    if(origin&&!allowed.includes(origin))throw new AppError('許可されていない接続元です',403);
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='GET')throw new AppError('このAPIは取得専用です',405);
    const path=new URL(request.url).pathname.replace(/\/$/,'');
    if(path==='/health')return respond({ready:true});
    if(!['/api/me','/api/members'].includes(path))throw new AppError('APIが見つかりません',404);
    const uid=await auth(request,env);
    return respond(path==='/api/me'?{uid,excludedIds:exclusions(env)}:await collect(env));
  }catch(e){return respond({error:e instanceof AppError?e.message:'取得できませんでした。時間をおいて再実行してください。'},e instanceof AppError?e.status:503);}
}};
