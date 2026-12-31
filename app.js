import{initializeApp}from"https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import{getDatabase,ref,push,set,update,remove,onValue,get,runTransaction}from"https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import{getAuth,signInWithEmailAndPassword,onAuthStateChanged,signOut,setPersistence,browserSessionPersistence}from"https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import{config}from"./config.js";
import{analyze,prepare,canonical,exclusionSet,qualifiesBadge,isArchived,hasNoBadge,kickCandidate,isUnknownBadge,canArchive,prepareArchive,statuses as labels}from"./reconcile.js";
const app=initializeApp(config.firebase),db=getDatabase(app),auth=getAuth(app);
await setPersistence(auth,browserSessionPersistence);
const $=id=>document.getElementById(id);
let activeView="input",activeSide="kick";
function switchView(view){
 if(!["sync","input","archive"].includes(view))return;
 activeView=view;
 document.querySelectorAll("[data-page]").forEach(el=>el.hidden=el.dataset.page!==view);
 document.querySelectorAll("[data-view]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.view===view)));
}
function switchSide(side){
 activeSide=side;
 $("candidatePanel").hidden=side!=="kick";$("qualifiedPanel").hidden=side!=="qualified";
 document.querySelectorAll("[data-side]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.side===side)));
}
$("mobileSideToggle").onclick=()=>{
 const wrap=document.querySelector(".side-wrap"),open=wrap.dataset.open!=="true";
 wrap.dataset.open=String(open);$("mobileSideToggle").setAttribute("aria-expanded",String(open));
};
$("toggleAdd").onclick=()=>{const panel=$("manualAdd"),open=panel.hidden;panel.hidden=!open;$("toggleAdd").setAttribute("aria-expanded",String(open));if(open)$("nameInput").focus();};
$("clearSearch").onclick=()=>{$("searchInput").value="";render();$("searchInput").focus();};
document.addEventListener("click",e=>{
 const tab=e.target.closest("[data-view],[data-go-view]"),side=e.target.closest("[data-side]"),filter=e.target.closest("[data-filter]"),person=e.target.closest("[data-focus-member]");
 if(person){const m=memberMap[person.dataset.focusMember];if(!m)return;switchView("input");$("filter").value="all";$("searchInput").value=m.discordId||m.name;render();$("memberList").scrollIntoView({block:"start",behavior:"smooth"});return;}
 if(tab){switchView(tab.dataset.view||tab.dataset.goView);return;}
 if(side){switchSide(side.dataset.side);return;}
 if(filter){switchView("input");$("filter").value=filter.dataset.filter;$("searchInput").value="";render();}
});
let excludedIds=new Set(),archiveSelection=new Set();
let month=localMonth(),memberMap={},badges={},stopMembers=null,stopBadges=null,ready=false,badgeReady=false,authorized=false,stage=null,busy=false,authGeneration=0;
function localMonth(){const d=new Date(),y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,"0");return `${y}-${m}`;}
function monthText(v){const[y,m]=v.split("-");return `${y}年 ${Number(m)}月`;}
function shift(v,n){const[y,m]=v.split("-").map(Number),d=new Date(y,m-1+n,1);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;}
function esc(v){return String(v??'').replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));}
function notice(message,isError=false){const el=$("toast");el.textContent=message;el.className=`toast show${isError?" error":""}`;clearTimeout(notice.timer);notice.timer=setTimeout(()=>el.className="toast",3800);}
function state(message,error=false){$("syncState").textContent=message;$("syncState").className="sync "+(error?"error":"online");}
function failed(error){console.error(error);notice("通信・保存に失敗しました。接続とDatabaseルールを確認してください",true);state("同期エラー",true);}
async function api(path){
  if(!auth.currentUser)throw Error("管理者ログインが必要です");
  const base=config.apiBase.trim().replace(/\/$/,'');
  if(!base)throw Error("BadgeManagement専用WorkerのURLをconfig.jsに設定してください");
  const token=await auth.currentUser.getIdToken();
  const r=await fetch(base+path,{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.timeout(90000)});
  let data;try{data=await r.json()}catch{throw Error("WorkerのURLとデプロイ状況を確認してください");}
  if(!r.ok)throw Error(data.error||"APIエラー");return data;
}
function canEdit(){return authorized&&ready&&badgeReady&&!busy;}
function refreshButtons(){
  $("collect").disabled=!canEdit();
  $("apply").disabled=!canEdit()||!stage;
  $("cancel").disabled=busy;$("newRemaining").disabled=busy;$("matchNames").disabled=busy;
  $("logout").disabled=busy;
  $("addForm").querySelector("button").disabled=!canEdit();
  $("memberList").querySelectorAll("button,select").forEach(x=>x.disabled=!canEdit());
  $("reviewList").querySelectorAll("select").forEach(x=>x.disabled=busy);
  const allowArchive=canEdit()&&!stage;
  $("archiveList").querySelectorAll("input").forEach(x=>x.disabled=!allowArchive);
  $("selectArchive").disabled=!allowArchive||!$("archiveList").querySelector("input");
  $("clearArchive").disabled=!allowArchive||!archiveSelection.size;
  $("archiveSelected").disabled=!allowArchive||!archiveSelection.size;
  $("archiveSelected").textContent="選択した人を一覧から除外（"+archiveSelection.size+"名）";
  $("jumpKick").disabled=!badgeReady;$("jumpMissing").disabled=!badgeReady;
  $("prevMonth").disabled=$("nextMonth").disabled=$("currentMonth").disabled=busy;
}
function resetReview(){stage=null;$("syncNavLabel").textContent="参加状況を更新";$("review").hidden=true;$("reviewList").replaceChildren();$("reviewMessage").textContent="";refreshButtons();}
function stop(){stopMembers?.();stopBadges?.();stopMembers=stopBadges=null;memberMap={};badges={};excludedIds=new Set();archiveSelection.clear();ready=false;badgeReady=false;resetReview();}
function subscribeMonth(){
  stopBadges?.();badges={};badgeReady=false;render();
  const target=month;stopBadges=onValue(ref(db,`badges/${target}`),snap=>{if(month===target&&authorized){badges=snap.val()||{};badgeReady=true;render();}},e=>{badgeReady=false;refreshButtons();failed(e);});
}
function subscribe(){
  stopMembers=onValue(ref(db,"members"),snap=>{
    if(!authorized)return;memberMap=snap.val()||{};ready=true;state("● リアルタイム同期中");
    if(stage&&canonical(memberMap)!==stage.baseline)$("reviewMessage").textContent="名簿が更新されました。保存せず取得し直してください。";
    if(!stage)$("collectStatus").textContent="準備完了";
    render();
  },e=>{ready=false;refreshButtons();failed(e);});
  subscribeMonth();
}
function render(){
  $("monthLabel").textContent=$("inviteMonth").textContent=monthText(month);
  const allMembers=Object.entries(memberMap).map(([id,v])=>({...v,id})).filter(m=>!excludedIds.has(m.discordId)).sort((a,b)=>String(a.name).localeCompare(String(b.name),"ja"));
  const members=allMembers.filter(m=>!isArchived(m)),archived=allMembers.filter(isArchived);
  const candidates=badgeReady?members.filter(m=>kickCandidate(m,badges[m.id])):[];
  const unknown=badgeReady?members.filter(m=>m.discordStatus==="joined"&&isUnknownBadge(badges[m.id])):[];
  const left=members.filter(m=>canArchive(m,excludedIds));
  $("kickMonth").textContent=monthText(month);$("kickCount").textContent=candidates.length;
  $("unconfirmedCount").textContent=unknown.length;
  $("kickList").innerHTML=!badgeReady?'<p class="candidate-empty">星数を読み込み中…</p>':candidates.length?candidates.map(m=>`<button type="button" class="candidate-name" data-focus-member="${esc(m.id)}" aria-label="${esc(m.name)}さんの入力欄を表示"><div><b>${esc(m.name)}</b>${m.discordId?'<small>Discord：'+esc(m.discordDisplayName||m.discordName)+'</small>':'<small>未紐付け・本人確認</small>'}</div><div class="target-score"><span>${hasNoBadge(badges[m.id])?"なし":"★1"}</span><small class="candidate-enter">入力欄へ ›</small></div></button>`).join(""):'<p class="candidate-empty">確認済みの候補者はいません。</p>';
  $("archiveCount").textContent=left.length;
  $("candidateTotal").textContent=candidates.length;$("mobileCandidateCount").textContent="候補 "+candidates.length+"名";
  const countJoined=members.filter(m=>m.discordStatus==="joined").length;
  const checked=badgeReady?countJoined-unknown.length:0;
  $("checkedJoined").textContent=checked;$("allJoined").textContent=countJoined;
  $("inputProgress").max=Math.max(1,countJoined);$("inputProgress").value=checked;
  $("inputNavLabel").textContent=badgeReady?"未確認 "+unknown.length+"名":"星数を読み込み中";
  $("archiveNavLabel").textContent="整理対象 "+left.length+"名";
  $("syncNavLabel").textContent=stage?"差分の確認待ち":"参加状況を更新";
  archiveSelection=new Set([...archiveSelection].filter(id=>left.some(m=>m.id===id)));
  $("archiveList").innerHTML=left.length?left.map(m=>`<label class="archive-person"><input type="checkbox" data-archive="${esc(m.id)}" ${archiveSelection.has(m.id)?"checked":""}><div><b>${esc(m.name)}</b><small>${esc(m.discordDisplayName)}（@${esc(m.discordName)}）</small></div></label>`).join(""):'<p class="candidate-empty">整理できる退出済みメンバーはいません。参加状態を取得してください。</p>';
  const q=$("searchInput").value.trim().toLowerCase(),filter=$("filter").value;
  const qualified=members.filter(m=>qualifiesBadge(badges[m.id])),joined=members.filter(m=>m.discordStatus==="joined").length;
  const filtered=(filter==="archived"?archived:members).filter(m=>{
    if(q&&![m.name,m.discordName,m.discordDisplayName,m.discordId].join(" ").toLowerCase().includes(q))return false;
    return filter==="archived"||filter==="kick"&&kickCandidate(m,badges[m.id])||filter==="unchecked"&&m.discordStatus==="joined"&&isUnknownBadge(badges[m.id])||filter==="all"||filter==="unlinked"&&!m.discordId||filter==="qualified"&&qualifiesBadge(badges[m.id])||filter==="missing"&&isUnknownBadge(badges[m.id])||m.discordStatus===filter;
  });
  $("filteredCount").textContent=filtered.length+"名を表示";
  document.querySelectorAll("[data-filter]").forEach(el=>el.setAttribute("aria-pressed",String(el.dataset.filter===filter)));
  $("memberCount").textContent=members.length;$("qualifiedCount").textContent=qualified.length;$("joinedCount").textContent=joined;$("inviteCount").textContent=qualified.length;$("joinedSide").textContent=joined;$("leftSide").textContent=members.filter(m=>m.discordStatus==="left").length;
  $("memberList").innerHTML=filtered.length?filtered.map(m=>{
    const s=badges[m.id],st=Object.hasOwn(labels,m.discordStatus)?m.discordStatus:"not_invited";
    const archive=isArchived(m),candidate=badgeReady&&kickCandidate(m,s);
    if(archive)return `<div class="member-row"><div><div class="member-name">${esc(m.name)}</div><span class="status-chip status-archived">整理済み・履歴</span></div><div class="discord-info">${isUnknownBadge(s)?"星数：未確認":hasNoBadge(s)?"星数：なし":"星数：★"+esc(s)}</div><div class="discord-info">再参加時に取得・差分保存で復帰</div></div>`;
    return `<div class="member-row${candidate?" kick-row":""}"><div class="identity"><div class="member-name">${esc(m.name)}</div><span class="status-chip status-${st}">${labels[st]}${m.discordId?" · 自動取得":" · 手動"}</span>${m.discordId?`<div class="discord-info">${esc(m.discordDisplayName)}（@${esc(m.discordName)}）</div>`:'<div class="discord-info">Discord ID未紐付け</div>'}<div class="badge-state ${candidate?"danger-text":isUnknownBadge(s)?"unknown-text":""}">${isUnknownBadge(s)?"未確認":hasNoBadge(s)?"なし":'★'+esc(s)}${candidate?" · キック候補":""}</div></div><div class="stars">${[0,1,2,3,4,5].map(n=>`<button class="star ${n===0?"none ":""}${(n===0?hasNoBadge(s):Number(s)===n)?"active":""}" data-star="${n}" data-id="${esc(m.id)}" aria-pressed="${n===0?hasNoBadge(s):Number(s)===n}" aria-label="${esc(m.name)}さんを${n===0?"バッジなし": "星"+n}に設定">${n===0?"なし":"★"+n}</button>`).join("")}</div><details class="row-details"><summary>詳細</summary><div class="member-actions">${m.discordId?`<small class="discord-info">Discord ID：${esc(m.discordId)}</small>`:""}${m.discordId?'':`<select data-status data-id="${esc(m.id)}">${Object.entries(labels).map(([v,l])=>`<option value="${v}" ${v===st?"selected":""}>${l}</option>`).join("")}</select><button class="delete" data-delete="${esc(m.id)}" data-name="${esc(m.name)}" aria-label="削除">♲</button>`}<button class="secondary" data-rename="${esc(m.id)}">名前編集</button>${m.discordId?`<button class="secondary" data-unlink="${esc(m.id)}">紐付け解除</button>`:""}</div></details></div>`;
  }).join(""):`<div class="empty">${members.length?"該当する名前がありません":"登録メンバーはいません"}</div>`;
  $("inviteList").innerHTML=qualified.length?qualified.map(m=>`<div class="invite-person"><div><strong>${esc(m.name)}</strong><small>${esc(labels[m.discordStatus]||"未招待")}</small></div><b>★ ${esc(badges[m.id])}</b></div>`).join(""):'<div class="invite-empty">星2以上の方はまだいません</div>';
  refreshButtons();
}
function node(tag,t,cls){const el=document.createElement(tag);if(t!==undefined)el.textContent=t;if(cls)el.className=cls;return el;}
function renderReview(){
  const d=stage.diff,list=$("reviewList");list.replaceChildren();
  $("diffCount").textContent=d.known.length;$("unmatchedCount").textContent=d.unmatched.length;$("unlinkedCount").textContent=d.unlinked.length;$("sameCount").textContent=d.unchanged;
  if(d.known.length){list.append(node("h3","既存の紐付け済みメンバーの差分"));for(const m of d.known){
    const row=node("div",undefined,"review-row");
    row.append(node("strong",m.name),node("span",m.restored?"再参加 → 名簿に復帰":m.previous!==m.after?` ${labels[m.previous]||"不明"} → ${labels[m.after]}`:"Discord表示名の変更","tag-change"));list.append(row);
  }}
  if(d.unmatched.length){list.append(node("h3","未紐付けのDiscord参加者（紐付け先を選択）"));for(const r of d.unmatched){
    const row=node("div",undefined,"review-row"),label=node("div");
    label.append(node("strong",r.displayName),node("small",`@${r.username} ・ ${r.id}`));
    const select=node("select");select.dataset.remote=r.id;select.setAttribute("aria-label",r.displayName+"の紐付け先");
    const options=[["","保留（未選択）"],["new","新規登録"]];
    const candidates=d.unlinked.slice().sort((a,b)=>Number(b.name===r.displayName)-Number(a.name===r.displayName)||a.name.localeCompare(b.name,"ja"));
    for(const m of candidates)options.push([m.key,`既存：${m.name} ${m.name===r.displayName?"（名前一致）":""}`]);
    for(const [value,label]of options){const option=node("option",label);option.value=value;select.append(option);}
    select.value=stage.decisions[r.id]||"";select.onchange=()=>{stage.decisions[r.id]=select.value;updateChoices();};
    row.append(label,select);list.append(row);
  }}
  if(!d.known.length&&!d.unmatched.length)list.append(node("p","変更対象はありません。"));
  $("review").hidden=false;$("syncNavLabel").textContent="差分の確認待ち";updateChoices();refreshButtons();
}
function updateChoices(){
  const selected=new Set(Object.values(stage.decisions).filter(v=>v&&v!=="new"));
  for(const s of $("reviewList").querySelectorAll("select")){
    for(const opt of s.options)opt.disabled=!!opt.value&&opt.value!=="new"&&selected.has(opt.value)&&opt.value!==s.value;
  }
  const count=Object.values(stage.decisions).filter(Boolean).length;
  $("reviewMessage").textContent=`選択済み：${count} / ${stage.diff.unmatched.length}人。未選択は保存対象外。`;
}
async function run(fn){if(busy)return;busy=true;refreshButtons();try{await fn();}catch(e){notice(e.message||"処理に失敗しました",true);$("collectStatus").textContent=e.message||"処理に失敗しました";}finally{busy=false;refreshButtons();}}
$("loginForm").onsubmit=async e=>{e.preventDefault();$("loginMessage").textContent="ログイン中…";try{await signInWithEmailAndPassword(auth,$("email").value,$("password").value);$("password").value="";}catch{$("loginMessage").textContent="ログインできませんでした。認証設定、メールアドレス、パスワードを確認してください。";}};
onAuthStateChanged(auth,async u=>{
  const gen=++authGeneration;authorized=false;stop();$("workspace").hidden=true;$("loginPanel").hidden=false;$("logout").hidden=true;
  if(!u){state("ログイン待ち");return;}
  try{const me=await api("/api/me");if(gen!==authGeneration)return;excludedIds=exclusionSet(me.excludedIds);authorized=true;$("loginPanel").hidden=true;$("workspace").hidden=false;$("logout").hidden=false;state("接続中…");subscribe();}
  catch(e){if(gen!==authGeneration)return;$("loginMessage").textContent=e.message;state("認証エラー",true);await signOut(auth);}
});
$("logout").onclick=()=>run(()=>signOut(auth));
$("collect").onclick=()=>run(async()=>{
  resetReview();$("collectStatus").textContent="Discord参加者を取得中…";
  const snap=await api("/api/members");
  if(!authorized||!ready)throw Error("名簿の読み込みが完了していません");
  const base=structuredClone(memberMap),diff=analyze(base,snap);
  excludedIds=exclusionSet(snap.excludedIds);render();
  stage={snapshot:snap,base,baseline:canonical(base),diff,decisions:{}};
  $("collectStatus").textContent=`取得完了：${snap.members.filter(m=>!excludedIds.has(m.id)).length}人${snap.excludedCount>0?`（管理対象外${snap.excludedCount}人を除外）`:""} ／ ${new Date(snap.fetchedAt).toLocaleString("ja-JP")}`;
  renderReview();
});
$("matchNames").onclick=()=>{
  if(!stage||busy)return;
  const d=stage.diff;
  const used=new Set(Object.values(stage.decisions));
  let count=0;
  for(const r of d.unmatched){
    if(stage.decisions[r.id])continue;
    const matches=d.unlinked.filter(m=>m.name===r.displayName);
    if(matches.length===1&&d.unmatched.filter(o=>o.displayName===r.displayName).length===1&&!used.has(matches[0].key)){
      stage.decisions[r.id]=matches[0].key;used.add(matches[0].key);count++;
    }
  }
  renderReview();
  $("reviewMessage").textContent=count+"人の同名候補を選択しました。必ず本人か確認してから保存してください。";
};
$("newRemaining").onclick=()=>{
  if(!stage||busy)return;
  if(!confirm("未選択の参加者をすべて新規登録候補にします。以前から登録済みの人は、先に既存名簿へ紐付けてください。"))return;
  for(const r of stage.diff.unmatched)if(!stage.decisions[r.id])stage.decisions[r.id]="new";
  renderReview();
};
$("cancel").onclick=()=>{resetReview();$("collectStatus").textContent="取り込みをキャンセルしました（保存なし）";};
$("apply").onclick=()=>run(async()=>{
  if(!stage||!authorized||!ready)return;
  const s=stage;
  if(Date.now()-s.snapshot.fetchedAt>10*60*1000)throw Error("取得結果が10分以上前です。取得し直してください");
  if(canonical(memberMap)!==s.baseline)throw Error("名簿が変更されました。参加者を取得し直してください");
  const p=prepare(s.base,s.snapshot,s.decisions,()=>push(ref(db,"members")).key);
  if(!p.updated&&!p.linked&&!p.added){notice("保存対象はありません");return;}
  if(!confirm(`既存の更新：${p.updated}人、紐付け：${p.linked}人、新規登録：${p.added}人、保留：${p.deferred}人。星数の履歴は変更しません。保存しますか？`))return;
  const saved=await runTransaction(ref(db,"members"),live=>canonical(live||{})===s.baseline?p.result:undefined,{applyLocally:false});
  if(!saved.committed)throw Error("別の端末で名簿が更新されました。取得し直してください");
  resetReview();$("collectStatus").textContent=`保存完了：更新${p.updated}・紐付け${p.linked}・新規${p.added}人`;notice("名簿の差分を保存しました");
});
$("prevMonth").onclick=()=>{month=shift(month,-1);subscribeMonth();};$("nextMonth").onclick=()=>{month=shift(month,1);subscribeMonth();};$("currentMonth").onclick=()=>{month=localMonth();subscribeMonth();};
$("searchInput").oninput=render;$("filter").onchange=render;
function jumpFilter(value){switchView("input");$("searchInput").value="";$("filter").value=value;render();$("memberList").scrollIntoView({block:"start",behavior:"smooth"});}
$("jumpKick").onclick=()=>jumpFilter("kick");
$("jumpMissing").onclick=()=>jumpFilter("unchecked");
$("showArchived").onclick=()=>jumpFilter("archived");
$("archiveList").onchange=e=>{const input=e.target.closest("[data-archive]");if(!input||!canEdit()||stage)return;if(input.checked)archiveSelection.add(input.dataset.archive);else archiveSelection.delete(input.dataset.archive);refreshButtons();};
$("selectArchive").onclick=()=>{if(!canEdit()||stage)return;archiveSelection=new Set(Object.entries(memberMap).filter(([,m])=>canArchive(m,excludedIds)).map(([id])=>id));render();};
$("clearArchive").onclick=()=>{archiveSelection.clear();render();};
$("archiveSelected").onclick=()=>run(async()=>{
  if(!authorized||!ready||!badgeReady||stage||!archiveSelection.size)return;
  const keys=[...archiveSelection],base=structuredClone(memberMap),baseline=canonical(base),gen=authGeneration;
  $("archiveMessage").textContent="Discordの現在の参加状態を再確認中…";
  try{
    const snap=await api("/api/members");
    if(!authorized||gen!==authGeneration||!ready||canonical(memberMap)!==baseline)throw Error("名簿が変更されました。取得し直してください");
    const result=prepareArchive(base,snap,keys);
    if(!confirm(keys.length+"名を通常の名簿から除外しますか？\n"+keys.map(id=>base[id].name).join("、")+"\n過去の星数は保持します。Discordからのキックは行いません。")){$("archiveMessage").textContent="キャンセルしました（保存なし）";return;}
    const saved=await runTransaction(ref(db,"members"),live=>canonical(live||{})===baseline?result:undefined,{applyLocally:false});
    if(!saved.committed)throw Error("別の端末で名簿が更新されました。取得し直してください");
    archiveSelection.clear();render();$("archiveMessage").textContent=keys.length+"名を整理しました。月別履歴は保持しています。";notice("退出済みメンバーを整理しました");
  }catch(e){$("archiveMessage").textContent=e.message;throw e;}
});
$("addForm").onsubmit=async e=>{e.preventDefault();if(!canEdit())return;const name=$("nameInput").value.trim();if(!name)return;if(Object.values(memberMap).some(m=>m.name===name)){notice("同じ名前がすでに登録されています",true);return;}try{await set(push(ref(db,"members")),{name,discordStatus:"not_invited",createdAt:Date.now()});$("nameInput").value="";notice(name+"さんを登録しました");}catch(e){failed(e);}};
$("memberList").onclick=async e=>{
  if(!canEdit())return;const star=e.target.closest("[data-star]"),del=e.target.closest("[data-delete]"),rename=e.target.closest("[data-rename]"),unlink=e.target.closest("[data-unlink]");
  try{
    if(star){const id=star.dataset.id,value=Number(star.dataset.star),target=ref(db,`badges/${month}/${id}`);if(value===0?hasNoBadge(badges[id]):Number(badges[id])===value)await remove(target);else await set(target,value);}
    if(rename){const id=rename.dataset.rename;const name=prompt("名簿の表示名を入力してください",memberMap[id]?.name||"")?.trim();if(name&&name.length<=80)await update(ref(db,`members/${id}`),{name,updatedAt:Date.now()});}
    if(unlink){
      const id=unlink.dataset.unlink,expected=memberMap[id]?.discordId;
      if(!expected||!confirm("Discordとの紐付けだけを解除します。名前・星数・現在の参加状況は残り、参加状況は手動扱いになります。よろしいですか？"))return;
      const r=await runTransaction(ref(db,`members/${id}`),live=>{
        if(!live||live.discordId!==expected)return;
        const next={...live};for(const k of ["discordId","discordGuildId","discordName","discordDisplayName","discordCheckedAt"])delete next[k];return next;
      },{applyLocally:false});
      if(!r.committed)throw Error("別の端末で名簿が変更されました");
      notice("紐付けを解除しました（星数・名前は保持）");
    }
    if(del){
      const id=del.dataset.delete;if(memberMap[id]?.discordId)return;
      if(!confirm(del.dataset.name+"さんを全ての月の記録から削除しますか？ この操作は元に戻せません。"))return;
      const snap=await get(ref(db,"badges")),all=snap.val()||{},changes={[`members/${id}`]:null};
      for(const key of Object.keys(all))if(all[key]?.[id]!==undefined)changes[`badges/${key}/${id}`]=null;
      await update(ref(db),changes);notice("登録を削除しました");
    }
  }catch(e){failed(e);}
};
$("memberList").onchange=async e=>{if(!canEdit())return;const select=e.target.closest("[data-status]");if(!select||memberMap[select.dataset.id]?.discordId)return;try{await update(ref(db,`members/${select.dataset.id}`),{discordStatus:select.value,updatedAt:Date.now()});}catch(e){failed(e);}};
render();
