// All reconciliation uses original Firebase push keys; monthly badges are never touched.
export const ID = /^\d{17,20}$/;
export function exclusionSet(ids=[]) {
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!ID.test(id))) throw Error('管理対象外IDの設定形式が不正です');
  return new Set(ids);
}
// 星数未入力は達成にも退去判定にも含めない。判定基準を一元化。
export function qualifiesBadge(value){
  const n=Number(value);
  return Number.isInteger(n)&&n>=2&&n<=5;
}
export const isArchived=m=>Boolean(m?.archivedAt);
export const hasNoBadge=value=>value===0||value==="0";
export const isKickBadge=value=>hasNoBadge(value)||value===1||value==="1";
export const isUnknownBadge=value=>!qualifiesBadge(value)&&!isKickBadge(value);
export const kickCandidate=(member,value)=>!isArchived(member)&&member.discordStatus==="joined"&&isKickBadge(value);
export const canArchive=(member,excluded=new Set())=>!isArchived(member)&&member.discordStatus==="left"&&ID.test(member.discordId||"")&&!excluded.has(member.discordId);
// Fresh, validated Discord snapshot and a selected, previously confirmed left record are required.
export function prepareArchive(members,snapshot,keys){
  analyze(members,snapshot);
  if(Date.now()-snapshot.fetchedAt>10*60*1000||snapshot.fetchedAt>Date.now()+60000)throw Error("Discord取得結果が古いため、取得し直してください");
  const excluded=exclusionSet(snapshot.excludedIds),joined=new Set(snapshot.members.map(m=>m.id));
  if(!Array.isArray(keys)||!keys.length||new Set(keys).size!==keys.length)throw Error("整理対象を選択してください");
  const result=structuredClone(members);
  for(const key of keys){
    const member=result[key];
    if(!member||!canArchive(member,excluded)||member.discordGuildId!==snapshot.guildId||joined.has(member.discordId))throw Error("参加状況が変わった人がいます。Discord参加状態を取得し直してください");
    Object.assign(member,{archivedAt:Date.now(),discordCheckedAt:snapshot.fetchedAt});
  }
  return result;
}
export const statuses = {not_invited:'未招待', invited:'招待済み', joined:'参加中', left:'退出済み'};
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '['+v.map(canonical).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
export function analyze(members, snapshot) {
  if (!snapshot || !ID.test(snapshot.guildId) || !Array.isArray(snapshot.members) ||
      !Number.isSafeInteger(snapshot.fetchedAt) || snapshot.fetchedAt<=0)
    throw Error('Discord取得結果が不正です');
  const excluded=exclusionSet(snapshot.excludedIds),remote=new Map(), seenRemote=new Set(),linked=new Map(), known=[], unlinked=[], unmatched=[];
  for (const m of snapshot.members) {
    if (!m || !ID.test(m.id) || seenRemote.has(m.id) || typeof m.username!=='string' ||
        typeof m.displayName!=='string' || !m.displayName.trim()) throw Error('Discord参加者データが不正です');
    seenRemote.add(m.id);
    if(!excluded.has(m.id))remote.set(m.id,m);
  }
  for (const [key,m] of Object.entries(members||{})) {
    if (!m || typeof m.name!=='string') throw Error('既存名簿に確認が必要なデータがあります');
    if (!m.discordId) {unlinked.push({...m,key}); continue;}
    if (!ID.test(m.discordId) || m.discordGuildId!==snapshot.guildId || linked.has(m.discordId))
      throw Error('既存のDiscord IDが重複しているか、別サーバーの情報です。保存せず確認してください');
    if(excluded.has(m.discordId))continue; // 除外対象を退出扱いせず、既存レコードをそのまま保持。
    linked.set(m.discordId,key);
    const r=remote.get(m.discordId);
    const nextStatus=r?'joined':'left';
    if (m.discordStatus!==nextStatus || (r&&isArchived(m)) || (r&&(m.discordName!==r.username||m.discordDisplayName!==r.displayName)))
      known.push({key,name:m.name,previous:m.discordStatus,after:nextStatus,restored:!!r&&isArchived(m),remote:r||null});
  }
  for (const r of remote.values()) if (!linked.has(r.id)) unmatched.push(r);
  return {known,unlinked,unmatched,unchanged:linked.size-known.length};
}
export function prepare(members,snapshot,decisions,newKey) {
  const diff=analyze(members,snapshot), result=structuredClone(members||{});
  const eligible=new Set(diff.unlinked.map(m=>m.key)), used=new Set();
  let updated=0,linked=0,added=0,deferred=0;
  function patch(r,status) {
    return {discordStatus:status,discordCheckedAt:snapshot.fetchedAt,
      ...(r?{discordId:r.id,discordGuildId:snapshot.guildId,discordName:r.username,discordDisplayName:r.displayName}:{})};
  }
  for(const d of diff.known){
    Object.assign(result[d.key],patch(d.remote,d.after));if(d.restored)delete result[d.key].archivedAt;updated++;
  }
  for(const r of diff.unmatched) {
    const choice=decisions[r.id];
    if (!choice || choice==='skip') {deferred++;continue;}
    if (choice==='new') {
      const key=newKey();
      if (!key || Object.hasOwn(result,key)) throw Error('新規登録IDを生成できません');
      result[key]={name:r.displayName,createdAt:snapshot.fetchedAt,...patch(r,'joined')};added++;
    } else {
      if(!eligible.has(choice)||used.has(choice)) throw Error('同じ既存メンバーを複数人に紐付けできません');
      used.add(choice);Object.assign(result[choice],patch(r,'joined'));linked++;
    }
  }
  return {result,updated,linked,added,deferred};
}
