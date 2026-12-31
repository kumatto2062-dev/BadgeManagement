import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze,prepare,canonical,qualifiesBadge,kickCandidate,isUnknownBadge,canArchive,prepareArchive,isArchived} from '../reconcile.js';
const guild='123456789012345678',a='223456789012345678',b='323456789012345678',c='423456789012345678',d='523456789012345678';
const mk=(id,name)=>({id,username:name,displayName:name});
const existing={old1:{name:'IRIAM名A',discordStatus:'joined',discordId:a,discordGuildId:guild,discordName:'old',discordDisplayName:'old',note:'保持'},old2:{name:'招待前の人',discordStatus:'invited'},old3:{name:'退会していない記録',discordStatus:'joined'},old4:{name:'退出者',discordStatus:'joined',discordGuildId:guild,discordId:b}};
const snap={guildId:guild,fetchedAt:Date.now(),members:[mk(a,'新しい表示名'),mk(c,'招待前の人'),mk(d,'新規')]};
test('差分・未紐付けを区別し、未紐付け既存を退出扱いしない',()=>{
 const x=analyze(existing,snap);
 assert.deepEqual(x.known.map(r=>[r.key,r.after]),[['old1','joined'],['old4','left']]);
 assert.deepEqual(x.unmatched.map(r=>r.id),[c,d]);
 assert.deepEqual(x.unlinked.map(r=>r.key),['old2','old3']);
});
test('既存ID、名前、追加のフィールド、既存月別履歴を保持。確認した行だけ新規追加',()=>{
 const before=structuredClone({members:existing,badges:{'2026-11':{old1:5,old2:3,old4:2},'2026-12':{old3:4}}});
 const out=prepare(before.members,snap,{[c]:'old2',[d]:'new'},()=>'-new');
 assert.equal(out.result.old1.name,'IRIAM名A');assert.equal(out.result.old1.note,'保持');
 assert.equal(out.result.old4.discordStatus,'left');assert.equal(out.result.old3.discordStatus,'joined');
 assert.equal(out.result.old2.discordId,c);assert.equal(out.result.old2.name,'招待前の人');
 assert.equal(out.result['-new'].discordId,d);
 assert.equal(out.updated,2);assert.equal(out.linked,1);assert.equal(out.added,1);
 assert.deepEqual(before.members,existing);assert.deepEqual(before.badges,{'2026-11':{old1:5,old2:3,old4:2},'2026-12':{old3:4}});
 assert.equal(analyze(out.result,snap).known.length,0);assert.equal(analyze(out.result,snap).unmatched.length,0);
});
test('名前一致でも無断で紐付けず未選択なら保留、重複紐付け拒否',()=>{
 const p=prepare(existing,snap,{},()=>'-new');assert.equal(p.deferred,2);assert.deepEqual(p.result.old2,existing.old2);
 assert.throws(()=>prepare(existing,snap,{[c]:'old2',[d]:'old2'},()=>'-new'),/複数人/);
 assert.throws(()=>prepare(existing,snap,{[c]:'old1'},()=>'-new'),/複数人/);
});
test('サーバー間違い・重複ID・部分応答は保存を拒否',()=>{
 assert.throws(()=>analyze(existing,{...snap,guildId:b}),/別サーバー/);
 assert.throws(()=>analyze({...existing,dup:{...existing.old1}},snap),/重複/);
 assert.throws(()=>analyze(existing,{...snap,members:[mk(a,'x'),mk(a,'y')]}),/不正/);
 assert.throws(()=>analyze(existing,{...snap,members:undefined}),/不正/);
});
test('同時更新検知用の正規化',()=>{assert.equal(canonical({a:1,b:2}),canonical({b:2,a:1}));assert.notEqual(canonical(existing),canonical({...existing,old1:{...existing.old1,name:'変更'}}));});

test('管理対象外IDは未登録にも退出にもならず、既存レコードを保護',()=>{
 const excludedSnap={...snap,excludedIds:[a,c],members:[mk(a,'対象外'),mk(c,'対象外の新規'),mk(d,'管理対象')]};
 const out=analyze(existing,excludedSnap);
 assert.deepEqual(out.unmatched.map(r=>r.id),[d]);
 assert.deepEqual(out.known.map(r=>r.key),['old4']);
 const p=prepare(existing,excludedSnap,{[c]:'new',[d]:'new'},()=>'-new');
 assert.deepEqual(p.result.old1,existing.old1);
 assert.equal(Object.values(p.result).some(m=>m.discordId===c),false);
 assert.equal(p.added,1);assert.equal(p.result['-new'].discordId,d);
 assert.throws(()=>analyze(existing,{...snap,excludedIds:['wrong']}),/管理対象外/);
});


test("星2以上だけ集計し、星1・星なし・未入力は対象外",()=>{
  for(const n of [2,3,4,5,"2"])assert.equal(qualifiesBadge(n),true);
  for(const n of [0,1,undefined,null,"",6,-1,2.5])assert.equal(qualifiesBadge(n),false);
});

test("候補は参加中の★1と明示的な0のみ、空欄は未確認",()=>{
 const m={discordStatus:"joined"};
 for(const n of [0,1,"0","1"])assert(kickCandidate(m,n));
 for(const n of [undefined,null,"",2,3,4,5])assert(!kickCandidate(m,n));
 for(const n of [undefined,null,"",6])assert(isUnknownBadge(n));
 for(const status of ["invited","left","not_invited"])assert(!kickCandidate({discordStatus:status},1));
 assert(!kickCandidate({...m,archivedAt:1},0));
});
test("退出済みの選択者のみ整理してキーと履歴を保持・再参加で同一レコード復帰",()=>{
 const out=prepare(existing,snap,{},()=>"-new").result;
 const checked={...snap,fetchedAt:Date.now()};
 assert(canArchive(out.old4));
 const archived=prepareArchive(out,checked,["old4"]);
 assert(isArchived(archived.old4));assert.equal(archived.old4.name,out.old4.name);
 assert.equal(archived.old4.discordId,b);assert.deepEqual(archived.old1,out.old1);
 assert(!isArchived(out.old4));assert(!canArchive(archived.old4));
 const back={...checked,members:[...checked.members,mk(b,"戻った方")]};
 const diff=analyze(archived,back);
 assert(diff.known.find(m=>m.key==="old4").restored);
 const result=prepare(archived,back,{},()=>"-new").result;
 assert(!isArchived(result.old4));assert.equal(result.old4.discordStatus,"joined");
 assert.equal(result.old4.name,out.old4.name);assert.equal(result.old4.discordId,b);
 assert.throws(()=>prepareArchive(out,back,["old4"]),/参加状況/);
 assert.throws(()=>prepareArchive(out,checked,["old1"]),/参加状況/);
 assert.throws(()=>prepareArchive(out,checked,["old3"]),/参加状況/);
 assert.throws(()=>prepareArchive(out,{...checked,excludedIds:[b]},["old4"]),/参加状況/);
 assert.throws(()=>prepareArchive(out,{...checked,fetchedAt:Date.now()-660000},["old4"]),/古い/);
 assert.throws(()=>prepareArchive(out,{...checked,guildId:c},["old4"]),/別サーバー/);
});
