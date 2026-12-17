const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
const script=fs.readFileSync(require('node:path').join(__dirname,'readonly-api.js'),'utf8');
test('客服报销凭证需由主管提交，财务才可核对',async()=>{
 const store=new Map(), path='/api/demo/reimbursements';
 const staff=environment('cs','',undefined,store), supervisor=environment('cs_supervisor','',undefined,store), finance=environment('finance','',undefined,store);
 const snapshot=await finance.json(path);
 const csSnap=await staff.json(path);
 const expenseDate=(await finance.json('/api/finance/payables')).body.expenses[0].business_date;
 const draft={action:'create',claimType:'office',teamId:csSnap.body.teams[0].id,category:'advance',purpose:'演示售后垫付',amount:'10',expenseDate,claimDate:expenseDate,requestKey:'cs-reimbursement-1',proofs:['data:image/png;base64,iVBORw0KGgo=']};
 const created=await staff.json(path,'POST',draft);
 assert.equal(created.status,200);
 const claim=created.body.state.claims.find(row=>row.purpose===draft.purpose);
 assert.equal(claim.stage,'supervisor');
 assert.equal((await finance.json(path)).body.state.claims.length,snapshot.body.state.claims.length);
 const forward={action:'forward',id:claim.id,version:claim.version};
 assert.equal((await staff.json(path,'POST',forward)).status,403);
 assert.equal((await finance.json(path,'POST',{...forward,action:'review',decision:'approved',reason:'核对'})).status,409);
 assert.equal((await supervisor.json(path,'POST',forward)).status,200);
 const forwarded=(await finance.json(path)).body.state.claims.find(row=>row.id===claim.id);
 assert.equal(forwarded.stage,'finance');
 assert.deepEqual(forwarded.proofs,draft.proofs);
 assert.equal((await supervisor.json(path,'POST',forward)).status,409);
});

test('客服主管本人填报费用直达待财务核对，支持关联直播间、撤回与退回重提',async()=>{
 const store=new Map(), path='/api/demo/reimbursements';
 const supervisor=environment('cs_supervisor','',undefined,store), finance=environment('finance','',undefined,store);
 const supSnap=await supervisor.json(path);
 assert.equal(supSnap.status,200);
 assert.ok(Array.isArray(supSnap.body.liveRooms)&&supSnap.body.liveRooms.length>=2);
 const date=supSnap.body.orders[0].businessDate;
 const proof=['data:image/png;base64,iVBORw0KGgo='];

 const created=await supervisor.json(path,'POST',{
  action:'create',
  claimType:'live_room',
  liveRoomId:'一号直播间',
  liveRoomName:'一号直播间',
  category:'temporary',
  purpose:'直播间灯光补光道具采购',
  amount:'128.50',
  expenseDate:date,
  note:'现场耗材补充',
  requestKey:'sup-live-1',
  proofs:proof
 });
 assert.equal(created.status,200);
 const own=created.body.state.claims.find(c=>c.requestKey==='sup-live-1');
 assert.ok(own);
 assert.equal(own.stage,'finance');
 assert.equal(own.status,'pending');
 assert.equal(own.claimType,'live_room');
 assert.equal(own.liveRoomName,'一号直播间');
 assert.equal(own.ownerRole,'cs_supervisor');

 const finView=(await finance.json(path)).body.state.claims.find(c=>c.id===own.id);
 assert.ok(finView);
 assert.equal(finView.liveRoomName,'一号直播间');

 const withdrawn=await supervisor.json(path,'POST',{action:'withdraw',id:own.id,version:own.version});
 assert.equal(withdrawn.status,200);
 assert.equal(withdrawn.body.state.claims.some(c=>c.id===own.id),false);

 const created2=await supervisor.json(path,'POST',{
  action:'create',
  claimType:'live_room',
  liveRoomId:'二号直播间',
  liveRoomName:'二号直播间',
  category:'purchase',
  purpose:'直播间日常耗材',
  amount:'88.00',
  expenseDate:date,
  requestKey:'sup-live-2',
  proofs:proof
 });
 assert.equal(created2.status,200);
 const own2=created2.body.state.claims.find(c=>c.requestKey==='sup-live-2');
 const rejected=await finance.json(path,'POST',{action:'review',id:own2.id,version:own2.version,decision:'rejected',reason:'请补充明细金额说明'});
 assert.equal(rejected.status,200);

 const resubmitted=await supervisor.json(path,'POST',{
  action:'resubmit',
  id:own2.id,
  version:own2.version+1,
  claimType:'live_room',
  liveRoomId:'二号直播间',
  liveRoomName:'二号直播间',
  category:'purchase',
  purpose:'直播间日常耗材（补充胶带与标签纸明细）',
  amount:'86.00',
  expenseDate:date,
  note:'已核减差异',
  requestKey:'sup-live-2-resubmit'
 });
 assert.equal(resubmitted.status,200);
 const updated=resubmitted.body.state.claims.find(c=>c.id===own2.id);
 assert.equal(updated.stage,'finance');
 assert.equal(updated.status,'pending');
 assert.equal(updated.amount,'86.00');
 assert.equal(updated.reviewNote,'');
});

test('财务报销登记核对分次付款独立汇总，不增加运营成本或重复业务成本',async()=>{
 const store=new Map(),f=environment('finance','',undefined,store),boss=environment('boss','',undefined,store),path='/api/demo/reimbursements';
 const expense=(await f.json('/api/finance/payables')).body.expenses.find(e=>e.id==='demo-expense-0'),date=expense.business_date;
 const before=(await boss.json('/api/demo/boss-priority')).body.expenses;
 const input={action:'create',claimant:'演示员工',department:'演示小组',category:'temporary',purpose:'临时支出报销',amount:'100.00',expenseDate:date,claimDate:date,expenseId:'',receiptRef:'REIM-01',note:'测试',requestKey:'reim-key-1'};
 for(const role of ['boss','warehouse','admin','editor','ops']){
  assert.equal((await environment(role).json(path)).status,403);assert.equal((await environment(role).json(path,'POST',input)).status,403);
 }
 assert.equal((await f.json(path,'POST',{...input,amount:'-1'})).status,400);
 assert.equal((await f.json(path,'POST',{...input,expenseDate:'2026-02-30'})).status,400);
 const created=await f.json(path,'POST',input);assert.equal(created.status,200);let claim=created.body.state.claims[0];
 assert.equal((await f.json(path,'POST',input)).body.state.claims.length,1);
 assert.equal((await f.json(path,'POST',{...input,requestKey:'another-key'})).status,400);
 const pay={action:'pay',id:claim.id,version:1,amount:'40.00',date,payee:'演示员工',account:'公司账户',reference:'REIM-PAY-1'};
 assert.equal((await f.json(path,'POST',pay)).status,400);
 let r=await f.json(path,'POST',{action:'review',id:claim.id,version:1,decision:'approved',reason:'凭证已核对'});assert.equal(r.status,200);
 assert.equal((await f.json(path,'POST',pay)).status,409);
 r=await f.json(path,'POST',{...pay,version:2});assert.equal(r.status,200);assert.equal(r.body.state.payments[0].amount,'40.00');
 assert.equal((await f.json(path,'POST',{...pay,version:3,amount:'61.00',reference:'OVER'})).status,400);
 assert.equal((await f.json(path,'POST',{...pay,version:3})).status,400);
 assert.equal((await f.json(path,'POST',{...pay,version:3,reference:'DEMO-SUP-PAY-001'})).status,400);
 r=await f.json(path,'POST',{...pay,version:3,amount:'60.00',reference:'REIM-PAY-2'});assert.equal(r.status,200);
 assert.equal((await environment('finance','',undefined,store).json(path)).body.state.payments.length,2);
 assert.deepEqual((await boss.json('/api/demo/boss-priority')).body.expenses,before);
 const base=(await f.json('/api/finance/payables')).body.summary.costCny;
 r=await f.json(path,'POST',{...input,requestKey:'linked-key',receiptRef:'REIM-LINK-1',expenseId:expense.id,amount:expense.pending_cny});assert.equal(r.status,200);claim=r.body.state.claims.at(-1);
 await f.json(path,'POST',{action:'review',id:claim.id,version:1,decision:'approved',reason:'原费用关联核对'});
 r=await f.json(path,'POST',{...pay,id:claim.id,version:2,amount:expense.pending_cny,reference:'REIM-LINK-PAY'});assert.equal(r.status,200);
 const current=(await f.json('/api/finance/payables')).body;assert.equal(current.summary.costCny,base);assert.equal(current.expenses.find(e=>e.id===expense.id).pending_cny,'0.00');
 assert.equal((await f.json(path,'DELETE')).status,405);assert.equal(f.network()+boss.network(),0);
});
test('库房提交、财务审核分次付款共享台账，关联成本不重复，新成本审核后入账',async()=>{
 const store=new Map(),w=environment('warehouse','',undefined,store),f=environment('finance','',undefined,store),boss=environment('boss','',undefined,store),path='/api/demo/warehouse';
 const initial=(await w.json(path)).body,expense=initial.expenses.find(e=>e.id==='demo-expense-0');
 assert.equal((await w.json('/api/finance')).status,403);assert.equal((await w.json('/api/salaries')).status,403);
 for(const role of ['boss','admin','cs_supervisor','cs','editor','ops'])assert.equal((await environment(role).json(path)).status,403);
 const date=expense.business_date,input={action:'create',orderId:expense.order_id,expenseId:expense.id,category:expense.category,label:expense.label,counterparty:'演示供货方',amount:expense.pending_cny,date,materialRef:'D-001',proof:'P-001',note:'测试库房',requestKey:'request-1'};
 assert.equal((await f.json(path,'POST',input)).status,403);
 assert.equal((await w.json(path,'POST',{...input,amount:'9999'})).status,400);
 const created=await w.json(path,'POST',input);assert.equal(created.status,200);assert.equal(created.body.state.bills.length,1);
 assert.equal((await w.json(path,'POST',input)).body.state.bills.length,1);
 assert.equal((await w.json(path,'POST',{...input,requestKey:'request-duplicate'})).status,400);
 let bill=created.body.state.bills[0];
 assert.equal((await w.json(path,'POST',{action:'review',id:bill.id,version:1,decision:'approved',reason:'核对'})).status,403);
 assert.equal((await f.json(path,'POST',{action:'pay',id:bill.id,version:1,amount:'1.00',date,payee:'供货方',account:'公司',reference:'X'})).status,400);
 let r=await f.json(path,'POST',{action:'review',id:bill.id,version:1,decision:'approved',reason:'已核对原成本'});assert.equal(r.status,200);
 assert.equal((await f.json(path,'POST',{action:'review',id:bill.id,version:1,decision:'approved',reason:'重复'})).status,409);
 const base=(await boss.json('/api/finance/payables')).body.summary.costCny;
 const pay={action:'pay',id:bill.id,version:2,amount:'100.00',date,payee:'供货方',account:'公司账户',reference:'WAREHOUSE-PAY-1'};
 r=await f.json(path,'POST',pay);assert.equal(r.status,200);assert.equal(r.body.state.payments.length,1);
 assert.equal((await f.json(path,'POST',{...pay,version:3,amount:'99999.00',reference:'OVER'})).status,400);
 assert.equal((await f.json(path,'POST',{...pay,version:3})).status,400);
 const current=(await boss.json('/api/finance/payables')).body;assert.equal(current.summary.costCny,base);assert.equal(current.expenses.find(e=>e.id===expense.id).paid_cny,'700.00');
 assert.equal((await w.json(path)).body.state.payments[0].amount,'100.00');
 const newBill=await w.json(path,'POST',{...input,expenseId:'',category:'sourcing',amount:'400.00',proof:'NEW-2',materialRef:'D-002',requestKey:'request-2'});
 bill=newBill.body.state.bills.at(-1);
 assert.equal((await boss.json('/api/finance/payables')).body.summary.costCny,base);
 r=await f.json(path,'POST',{action:'review',id:bill.id,version:1,decision:'approved',reason:'新成本已核对'});assert.equal(r.status,200);
 const cents=v=>Math.round(Number(v)*100);assert.equal(cents((await boss.json('/api/finance/payables')).body.summary.costCny),cents(base)+40000);
 assert.ok((await f.json('/api/order-records/'+expense.order_id)).body.expenses.some(e=>e.id==='warehouse-exp-'+bill.id));
 assert.equal(w.network()+f.network()+boss.network(),0);
});
test('订单跟进仅本组主管可写，保存备注不改变收款，版本冲突与非法日期拒绝',async()=>{
 const storage=new Map(),e=environment('cs_supervisor','',undefined,storage),path='/api/demo/order-followups';
 const before=(await e.json('/api/order-records/demo-order-2')).body;
 const input={orderId:'demo-order-2',version:0,note:'已联系客户，约定再次确认',nextContactOn:''};
 assert.equal((await e.json(path,'POST',{...input,orderId:'demo-order-3'})).status,404);
 for(const role of ['boss','admin','finance','cs','ops','editor']){
  assert.equal((await environment(role).json(path)).status,403);
  assert.equal((await environment(role).json(path,'POST',input)).status,403);
 }
 assert.equal((await e.json(path,'POST',{...input,nextContactOn:'2026-02-30'})).status,400);
 assert.equal((await e.json(path,'POST',{...input,nextContactOn:'2020-01-01'})).status,400);
 assert.equal((await e.json(path,'POST',{...input,note:''})).status,400);
 const saved=await e.json(path,'POST',{...input,paid:'2300.00',status:'settled'});
 assert.equal(saved.status,200);assert.equal(saved.body.records[0].version,1);
 assert.equal((await e.json(path,'POST',input)).status,409);
 const second=await e.json(path,'POST',{...input,version:1,note:'第二次联系'});
 assert.equal(second.body.records[0].version,2);assert.equal(second.body.records[0].history[0].note,input.note);
 assert.equal((await environment('cs_supervisor','',undefined,storage).json(path)).body.records[0].note,'第二次联系');
 const after=(await e.json('/api/order-records/demo-order-2')).body;
 assert.deepEqual(after.payments,before.payments);assert.equal(after.balance,before.balance);
 assert.equal((await e.json(path,'DELETE')).status,405);
 assert.equal(e.network(),0);
});
function environment(role,pathname="",directory,storage=new Map(),adLinks=[]){
 let networkRequests=0;
 const window={location:{origin:'https://fictional.example',search:role?'?role='+role:'',pathname,assign(){}},sessionStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},fetch:async()=>{networkRequests++;throw Error('Unexpected backend network request');}};
 window.CmsBossOverview=require('./boss-overview-metrics.js');
 window.CmsOpsAnalysis=require('./ops-analysis-metrics.js');
 window.CmsLiveRoomOperations=require('./live-room-operations.js');
 window.CmsOpsWorkspace=require('./ops-workspace.js');
 window.CmsBossPriority=require('./boss-priority.js');
 window.CmsWarehouse=require('./warehouse-settlements.js');
 window.CmsReimbursements=require('./reimbursements.js');
 window.CmsEditorHistory=require('./editor-history.js');
 window.CmsSupervisorConsultationCost=require('./supervisor-consultation-cost.js');
 window.CmsSupervisorAdLinks=adLinks;
 window.CmsAssessmentFoundation=require('./assessment-foundation.js');
 window.CmsServiceAccountManagement=require('./service-account-management.js');
 if(directory)window.CmsServiceDirectory=directory;
 vm.runInNewContext(script,{window,document:{addEventListener(){}},URL,URLSearchParams,Response,Date});
 return {fetch:window.fetch,json:async(path,method='GET',body)=>{const response=await window.fetch(path,{method,body:JSON.stringify(body)});return {status:response.status,body:await response.json()};},network:()=>networkRequests};
}

test('BOSS优先卡片与财务日常费用只读写隔离，私推纳入总业绩且费用与广告分开',async()=>{
 const storage=new Map(),boss=environment('boss','',undefined,storage),finance=environment('finance','',undefined,storage);
 const initial=await boss.json('/api/demo/boss-priority?preset=day');assert.equal(initial.status,200);assert.equal(initial.body.performance.total,'2370.50');assert.equal(initial.body.performance.private,'600.00');
 assert.equal(initial.body.expenses.registered,null);
 const date=initial.body.period.to,input={date,category:'utilities',amount:'100.00',purpose:'办公室电费',operator:'财务',proof:'P-01'};
 assert.equal((await boss.json('/api/demo/daily-expenses','POST',input)).status,403);
 assert.equal((await finance.json('/api/demo/daily-expenses','POST',input)).status,200);
 assert.equal((await boss.json('/api/demo/boss-priority?preset=day')).body.expenses.registered,'100.00');
 for(const role of ['admin','cs','cs_supervisor','ops','editor']){
  assert.equal((await environment(role).json('/api/demo/boss-priority')).status,403);
  assert.equal((await environment(role).json('/api/demo/daily-expenses','POST',input)).status,403);
 }
 assert.equal((await finance.json('/api/demo/boss-priority')).status,403);
 assert.equal((await finance.json('/api/demo/daily-expenses','POST',{...input,category:'salary'})).status,400);
 assert.equal(boss.network()+finance.network(),0);
});

test('拍剪本人历史可读改，拒绝修改其他老师记录及通用管理接口',async()=>{
 const e=environment('editor');
 assert.equal((await e.json('/api/demo/editor-history')).status,403);
 assert.equal((await e.json('/api/demo/editor-identity','POST',{editor:'魏磊'})).status,200);
 const first=(await e.json('/api/demo/editor-history')).body.records;
 assert.ok(first.length&&first.every(record=>record.editorName==='魏磊'));
 const original=first[0];
 const saved=await e.json('/api/demo/editor-history','POST',{id:original.id,version:original.version,businessDate:original.businessDate,lines:original.lines.map((line,i)=>({...line,editCount:i===0?8:line.editCount})),reason:'核验补录',editorName:'尚杰'});
 assert.equal(saved.status,200);assert.equal(saved.body.records[0].editorName,'魏磊');assert.equal(saved.body.records[0].version,2);
 assert.equal(saved.body.records[0].history.at(-1).before.lines[0].editCount,original.lines[0].editCount);
 await e.json('/api/demo/editor-identity','POST',{editor:'尚杰'});
 assert.ok((await e.json('/api/demo/editor-history')).body.records.every(record=>record.editorName==='尚杰'));
 assert.equal((await e.json('/api/demo/editor-history','POST',{id:original.id,version:2,businessDate:original.businessDate,lines:original.lines,reason:'越权'})).status,400);
 for(const role of ['boss','cs','cs_supervisor','ops','admin','finance']){assert.equal((await environment(role).json('/api/demo/editor-history')).status,403);assert.equal((await environment(role).json('/api/demo/editor-identity','POST',{editor:'魏磊'})).status,403);}
 assert.equal((await e.json('/api/demo/editor-history','DELETE')).status,405);
 assert.equal((await e.json('/api/editor-reports','POST',{})).status,403);
 assert.equal(e.network(),0);
});

test('本组区间进粉随日期切换，缺报返回空值', async () => {
  const supervisor = environment('cs_supervisor');
  const date = (await supervisor.json('/api/auth/me')).body.today;
  const previous = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
  const path = '/api/fan-reports/period-summary';
  const daily = (await supervisor.json('/api/fan-reports/summary?date=' + date)).body.teams[0].totalAdded;
  assert.equal((await supervisor.json(path + '?from=' + date + '&to=' + date)).body.totalAdded, daily);
  assert.ok((await supervisor.json(path + '?from=' + previous + '&to=' + date)).body.totalAdded > daily);
  assert.equal((await supervisor.json(path + '?from=2020-01-01&to=2020-01-01')).body.totalAdded, null);
  assert.equal((await environment('cs').json(path + '?from=' + date + '&to=' + date)).status, 403);
});
test('主管咨询成本只读且限本组，未关联不回退公司总数，已关联与运营口径一致',async()=>{
 const path='/api/demo/supervisor-consultation-cost';
 const missing=await environment('cs_supervisor').json(path);
 assert.equal(missing.status,200);assert.equal(missing.body.current.status,'unlinked');assert.equal(missing.body.current.spendUsd,null);
 const linked=environment('cs_supervisor','',undefined,new Map(),[{teamId:'demo-team-a',account:'DEMO-ADS-01',from:'2026-01-01'}]);
 const scoped=await linked.json(path);
 assert.equal(scoped.body.current.spendUsd,'22.20');assert.equal(scoped.body.current.consultCount,5);
 const date=scoped.body.current.date;
 const period=await linked.json(path+'?from='+date+'&to='+date);
 assert.equal(period.status,200);
 assert.deepEqual(period.body.days,[scoped.body.current]);
 const ops=(await environment('ops').json('/api/demo/ops-analysis?account=DEMO-ADS-01')).body;
 assert.equal(scoped.body.current.spendUsd,ops.summary.spendUsd);assert.equal(scoped.body.current.consultCount,ops.summary.consultCount);
 assert.equal(JSON.stringify(scoped.body).includes('DEMO-ADS-02'),false);
 assert.equal((await linked.json(path+'?teamId=demo-team-b')).status,403);
 assert.equal((await linked.json(path+'?date=2026-02-30')).status,400);
 assert.equal((await linked.json(path,'POST',{})).status,403);
 for(const role of ['ops','boss','admin','finance','cs'])assert.equal((await environment(role).json(path)).status,403);
 assert.equal(linked.network(),0);
});

test('四位运营身份、账户范围和反馈按人员隔离，禁止越权及伪造作者', async () => {
 const storage=new Map(),first=environment('ops','',undefined,storage);
 const workspace=(await first.json('/api/demo/ops-workspace')).body;
 assert.deepEqual(workspace.people.map(p=>p.name),['子恒','小蒲','代运营A','代运营B']);
 assert.equal(workspace.accounts.length,2);assert.equal(workspace.loginEnabled,false);
 const today=(await first.json('/api/auth/me')).body.today;
 const input={account:workspace.accounts[0].id,persona:workspace.accounts[0].personas[0],date:today,from:today,to:today,category:'strategy',problem:'测试观察',suggestion:'测试建议',authorId:'forged',authorName:'冒充他人',attachments:[]};
 const saved=await first.json('/api/demo/ops-feedback','POST',input);
 assert.equal(saved.status,200);assert.equal(saved.body.records[0].authorName,'子恒');
 const id=saved.body.records[0].id;
 const second=environment('ops&operator=demo-ops-xiaopu','',undefined,storage);
 assert.equal((await second.json('/api/auth/me')).body.user.displayName,'小蒲');
 assert.equal((await second.json('/api/demo/ops-feedback')).body.records.length,0);
 assert.equal((await second.json('/api/demo/ops-feedback','POST',{kind:'followup',id,status:'done',followup:'越权'})).status,404);
 assert.equal((await second.json('/api/demo/ops-feedback','POST',input)).status,400);
 const rows=(await second.json('/api/ops-reports')).body.reports;
 assert.ok(rows.every(row=>row.userId==='demo-ops-xiaopu'&&row.adAccountRef.startsWith('DEMO-XP-')));
 assert.ok((await second.json('/api/ad-accounts')).body.accounts.every(a=>a.code.startsWith('DEMO-XP-')));
 const returned=environment('ops&operator=demo-ops','',undefined,storage);
 assert.equal((await returned.json('/api/demo/ops-feedback')).body.records.length,1);
 assert.equal((await returned.json('/api/demo/ops-feedback','POST',{kind:'followup',id,status:'done',followup:'已调整素材并观察'})).status,200);
 for(const role of ['boss','admin','finance','cs_supervisor','cs']){
  assert.equal((await environment(role).json('/api/demo/ops-feedback')).status,403);
  assert.equal((await environment(role).json('/api/demo/ops-feedback','POST',input)).status,403);
 }
 assert.equal(returned.network()+second.network()+first.network(),0);
});

test('账号新增与交接只在演示会话内生效，权限与历史归属隔离', async () => {
 const directory={enabled:true,confirmedOn:'2026-11-13',version:'service-directory/v1',people:[{id:'old',name:'原客服'},{id:'next',name:'接手客服'}],team:{id:'scope',name:'本组',roomName:'海外一线',hostName:'主播'},accounts:[{id:'a',registeredHolderId:'old',holderName:'原客服',teamId:'scope',isActive:true,platform:'messenger',accountIdentifier:'10000000001'}]};
 const e=environment('cs_supervisor','',directory),today=(await e.json('/api/auth/me')).body.today;
 const before=(await e.json('/api/orders')).body;
 const created=await e.json('/api/demo/service-directory/manage','POST',{kind:'create',teamId:'scope',employeeId:'next',platform:'whatsapp',identifier:'+8613800000000',effectiveOn:today});
 assert.equal(created.status,200);assert.equal(created.body.directory.accounts.length,2);
 assert.equal((await e.json('/api/cs-accounts')).body.accounts.length,2);
 const moved=await e.json('/api/demo/service-directory/manage','POST',{kind:'handover',teamId:'scope',accountIds:['a'],employeeId:'next',effectiveOn:today,reason:'离职',markLeft:true});
 assert.equal(moved.status,200);assert.equal(moved.body.directory.accounts[0].registeredHolderId,'next');
 assert.equal((await e.json('/api/demo/service-directory')).body.managementHistory.length,2);
 assert.deepEqual((await e.json('/api/orders')).body,before);
 assert.equal(directory.accounts[0].registeredHolderId,'old');
 for(const role of ['cs','boss','finance','ops'])assert.equal((await environment(role,'',directory).json('/api/demo/service-directory/manage','POST',{kind:'reset'})).status,403);
 assert.equal((await e.json('/api/demo/service-directory/manage','POST',{kind:'handover',teamId:'other',effectiveOn:today})).status,400);
 assert.equal((await e.json('/api/demo/service-directory/manage','POST',{kind:'reset'})).body.directory.accounts.length,1);
 assert.equal(e.network(),0);
});

test('客服填报演示提供固定接待账号，不创建客服员工账号且拒绝业务写入和管理读取',async()=>{
 const e=environment('cs');
 assert.equal((await e.json('/api/auth/me')).body.user.role,'cs');
 const accounts=await e.json('/api/cs-accounts');assert.equal(accounts.status,200);assert.equal(accounts.body.accounts.length,3);
 assert.ok(accounts.body.accounts.every(a=>['whatsapp','messenger'].includes(a.platform)));
 for(const path of ['/api/orders','/api/finance','/api/salaries','/api/admin/users'])assert.equal((await e.json(path)).status,403);
 for(const path of ['/api/order-records','/api/fan-reports','/api/order-records/1/expenses'])assert.equal((await e.json(path,'POST',{amount:'600'})).status,403);
 const admin=environment('admin');assert.ok(!(await admin.json('/api/admin/users')).body.users.some(u=>u.role==='cs'&&u.accountKind==='employee'));
 assert.equal(e.network(),0);
});

test('经营看板分开当期开单进度和历史待收款，保持原币且不受结汇影响',async()=>{
 const e=environment('boss'),data=(await e.json('/api/dashboard/live-business')).body;
 assert.equal(data.operations.summary.total,2);
 assert.equal(data.operations.summary.partial,1);assert.equal(data.operations.summary.settled,1);
 assert.equal(data.operations.summary.followupCount,2);
 const pending=data.operations.orders.find(o=>o.id==='demo-order-2');
 assert.equal(pending.balance,'2000.00');assert.equal(pending.currency,'TWD');
 const historical=data.operations.orders.find(o=>o.id==='demo-order-6');
 assert.equal(historical.bookedInPeriod,false);assert.equal(historical.status,'unpaid');
 assert.equal(data.operations.orders.find(o=>o.id==='demo-order-3').status,'settled');
 assert.ok(!data.operations.orders.some(o=>['demo-order-4','demo-order-5'].includes(o.id)));
 const only=(await e.json('/api/dashboard/live-business?room=DEMO-LIVE-02')).body;
 assert.equal(only.operations.summary.total,0);assert.equal(only.operations.summary.followupCount,0);
 assert.equal(only.ads.scope,'company');assert.equal(only.ads.spendUsd,data.ads.spendUsd);
 assert.equal(e.network(),0);
});

test('BOSS 公司待收含私推和历史余额，直播间口径保持独立',async()=>{
 const boss=environment('boss'),live=(await boss.json('/api/dashboard/live-business')).body;
 const route='/api/demo/cash-order-balances?asOf=';
 const current=await boss.json(route+live.period.to);
 assert.equal(current.status,200);
 const byId=Object.fromEntries(current.body.orders.map(o=>[o.id,o]));
 assert.equal(byId['demo-order-7'].roomCode,'客服私推');
 assert.equal(byId['demo-order-7'].balance,'600.00');
 assert.equal(byId['demo-order-6'].balance,'550.00');
 assert.equal(byId['demo-order-2'].balance,'2000.00');
 assert.equal(byId['demo-order-3'].balance,'0.00');
 assert.equal(byId['demo-order-4'],undefined);
 assert.equal(live.operations.orders.some(o=>o.id==='demo-order-7'),false);
 assert.equal((await boss.json(route+'2026-02-30')).status,400);
 assert.equal((await environment('finance').json(route+live.period.to)).status,403);
});

test('按主播筛选不因财务人员费用补入无关直播间，无匹配时返回空看板',async()=>{
 const e=environment('boss');
 const one=(await e.json('/api/dashboard/live-business?host='+encodeURIComponent('甜甜'))).body;
 assert.deepEqual(one.rooms.map(r=>r.key),['DEMO-LIVE-01']);
 assert.ok(one.operations.orders.every(o=>o.hostName==='甜甜'));
 const none=(await e.json('/api/dashboard/live-business?host=NO_MATCH')).body;
 assert.equal(none.rooms.length,0);assert.equal(none.operations.summary.total,0);
 assert.equal(none.operations.orders.length,0);assert.equal(none.ads.spendUsd,'29.20');
});

test('直播间人员成本不按主播、人设或客服维度推测分摊，日期和直播间筛选仍可核算',async()=>{
 const e=environment('boss'),all=(await e.json('/api/dashboard/live-business')).body;
 const option=all.options.find(o=>o.room==='DEMO-LIVE-01');
 for(const key of ['host','persona','operator']){
  assert.ok(option[key]);
  const filtered=(await e.json('/api/dashboard/live-business?'+key+'='+encodeURIComponent(option[key]))).body;
  const room=filtered.rooms.find(r=>r.key==='DEMO-LIVE-01');
  assert.ok(room);
  assert.equal(room.profit.status,'unsupported_scope');
  assert.equal(room.profit.staff.totalCny,null);
  assert.equal(room.profit.liveRoomProfitCny,null);
  assert.equal(room.profit.staff.actorSessionFee.value,null);
 }
 const roomOnly=(await e.json('/api/dashboard/live-business?room=DEMO-LIVE-01')).body;
 assert.equal(roomOnly.rooms[0].profit.staff.totalCny,'240.00');
 assert.equal(roomOnly.rooms[0].profit.liveRoomProfitCny,'230.50');
 assert.equal(e.network(),0);
});

test('P0独立演示首屏与原明细逐笔一致；原币保留；正式后台零请求',async()=>{
 const e=environment('boss'),d=(await e.json('/api/demo/boss-overview')).body;
 const old=(await e.json('/api/dashboard/live-business')).body;
 assert.equal(d.version,'boss-overview-p0/v1');assert.equal(d.metrics.turnover.value,old.totals.performanceCny);assert.equal(d.privatePush.amount,'600.00');assert.equal(d.privatePush.count,1);assert.equal(d.ledger.some(row=>row.bucket==='excludedBooking'&&row.label==='DEMO-P-001'),true);
  assert.equal(d.metrics.receipts.value,'2538.50');assert.equal(d.metrics.visibleCost.value,'325.24');assert.equal(d.metrics.estimatedContribution.value,'2213.26');assert.equal(d.metrics.roi.value,'12.07');
  assert.equal(d.metrics.roi.unit,'倍');
  assert.equal(d.costBreakdown.visibleBusiness.value,'115.00');assert.equal(d.costBreakdown.advertising.value,'210.24');assert.equal(d.costBreakdown.excludedMaterial.value,'1300.00');
  assert.equal(d.receiptSplit.currentBookings.value,'1530.50');assert.equal(d.receiptSplit.historicalOrders.value,'1008.00');
  assert.equal(d.collectionGap.difference,'1248.00');assert.equal(d.collectionGap.paidPerformance,'1290.50');
  assert.equal(d.references.registeredMaterialCost.value,'1300.00');
  assert.ok(d.references.monthToDateRoi && d.references.monthToDateRoi.unit==='倍');
  assert.match(d.metrics.roi.definition,/日 ROI 仅供参考/);
  assert.match(d.metrics.visibleCost.definition,/主播薪酬是否计入原直播间费用：待确认/);
  assert.match(d.metrics.estimatedContribution.definition,/毛利（估）不是公司净利润/);
  assert.match(d.metrics.estimatedContribution.definition,/未扣料成本、提成、代收手续费/);
  assert.equal(d.ledger.filter(r=>r.bucket==='excludedCost').reduce((n,r)=>n+Math.round(Number(r.amount)*100),0),130000);
 assert.equal(d.finalContribution.status,'pending_finance');assert.equal(d.target,null);
 for(const role of ['admin','finance','cs_supervisor'])assert.equal((await environment(role).json('/api/demo/boss-overview')).status,403);
 assert.equal((await e.json('/api/demo/boss-overview','POST',{amount:'1.00'})).status,403);
 for(const q of ['from=2026-02-30&to=2026-03-01','from=2026-01-01','preset=bad','from=2099-01-01&to=2099-01-01'])assert.equal((await e.json('/api/demo/boss-overview?'+q)).status,400);
 assert.equal(e.network(),0);
});

test('投放分析与P0共用日报：29.20/6/4.87/180，余额按账户去重',async()=>{
 const e=environment('boss'),d=(await e.json('/api/demo/ops-analysis')).body;
 assert.equal(d.version,'ops-analysis/v1');assert.equal(d.summary.spendUsd,'29.20');assert.equal(d.summary.consultCount,6);assert.equal(d.summary.consultationCostUsd,'4.87');assert.equal(d.summary.clickCount,180);assert.equal(d.summary.spendCny,'210.24');assert.equal(d.balances.totalUsd,'120.80');assert.equal(d.balances.accounts.length,2);assert.equal(d.groups.length,4);
 const p=(await e.json('/api/demo/boss-overview')).body;
 assert.equal(p.ledger.filter(r=>r.kind==='ad').reduce((n,r)=>n+Math.round(Number(r.amount)*100),0),2920);assert.equal(p.metrics.estimatedContribution.value,'2213.26');
 const f=(await e.json('/api/demo/ops-analysis?platform=Facebook')).body;assert.equal(f.summary.spendUsd,'22.20');assert.equal(f.summary.consultationCostUsd,'4.44');assert.equal(f.balances.totalUsd,'100.80');
 const z=(await e.json('/api/demo/ops-analysis?persona='+encodeURIComponent('演示主页 D'))).body;assert.equal(z.summary.spendUsd,'0.00');assert.equal(z.summary.costStatus,'no_spend');
 const dayMissing=d.trend.days.find(r=>r.recordCount===0);assert.ok(dayMissing);assert.equal(dayMissing.spendUsd,null);
 const dash=(await e.json('/api/dashboard/summary')).body;assert.equal(dash.metrics.opsUsd.endingBalanceUsd,'120.80');
 for(const role of ['admin','finance','cs_supervisor'])assert.equal((await environment(role).json('/api/demo/ops-analysis')).status,403);
 assert.equal((await e.json('/api/demo/ops-analysis','POST',{})).status,403);assert.equal((await e.json('/api/demo/ops-analysis?dimension=constructor')).status,400);assert.equal(e.network(),0);
});
test('财务专项核定与营业额独立；历史未分类收款不冒充售后收入',async()=>{
 const e=environment('boss'),today=(await e.json('/api/auth/me')).body.today;
 const d=(await e.json('/api/dashboard/live-business?from='+today+'&to='+today)).body;
 assert.equal(d.totals.performanceCny,'1770.50');assert.equal(d.paidPerformance.amountCny,'1290.50');
 assert.equal(d.afterSales.recordCount,0);assert.equal(d.afterSales.unclassifiedReceiptCount,3);
 for(const role of ['boss','finance'])assert.equal((await environment(role).json('/api/finance/live-performance')).status,200);
 for(const role of ['admin','cs_supervisor'])assert.equal((await environment(role).json('/api/finance/live-performance')).status,403);
 assert.equal((await environment('finance').json('/api/finance/live-performance','POST',{})).status,403);
 assert.equal(e.network(),0);
});
test('主管首页营业额与BOSS营业额同口径：不含追加收费、扣除跑单与退款标记源单',async()=>{
 const boss=environment('boss'),sup=environment('cs_supervisor'),today=(await boss.json('/api/auth/me')).body.today;
 const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 for(const day of [today,yesterday]){
  const mine=(await sup.json(`/api/orders?from=${day}&to=${day}`)).body,ids=new Set(mine.orders.map(o=>o.id));
  const live=(await boss.json(`/api/dashboard/live-business?from=${day}&to=${day}`)).body;
  const sales=live.events.filter(e=>e.kind==='sale'&&ids.has(e.order_id)&&!e.order.cancelled&&e.order.status!=='refunded');
  const liveExpected=(sales.reduce((n,e)=>n+Math.round(Number(e.amount)*100),0)/100).toFixed(2);
  const privateRows=mine.orders.filter(o=>o.dealChannel==='private'&&!o.cancelled&&o.status!=='refunded');
  const privateExpected=(privateRows.reduce((n,o)=>n+Math.round(Number(o.bookingAmount)*100),0)/100).toFixed(2);
  const combined=((Math.round(Number(liveExpected)*100)+Math.round(Number(privateExpected)*100))/100).toFixed(2);
  assert.equal(live.events.some(e=>e.order_id==='demo-order-7'),false,day);
  assert.equal(mine.totals.turnover,combined,day);assert.equal(mine.totals.turnoverCount,sales.length+privateRows.length,day);
 }
 const t=(await sup.json(`/api/orders?from=${today}&to=${today}`)).body.totals;assert.equal(t.turnover,'2370.50');assert.equal(t.amount,'2570.50');
 const y=(await sup.json(`/api/orders?from=${yesterday}&to=${yesterday}`)).body.totals;assert.deepEqual([y.turnover,y.cancelled,y.turnoverCount],['550.00','330.00',1]);
 const cancelled=(await sup.json('/api/order-records/demo-order-5')).body;assert.equal(cancelled.order.cancelled,true);assert.equal(cancelled.cancellations.length,1);
 assert.equal((await sup.json('/api/order-records/demo-order-6/cancellations','POST',{version:1,reason:'演示'})).status,403);
 assert.equal(sup.network(),0);assert.equal(boss.network(),0);
});
test('线索演示按接待账号与承接日期隔离，旧客今日明确需求仍归原批次',async()=>{
 const boss=environment('boss'),today=(await boss.json('/api/auth/me')).body.today;
 const a=(await boss.json('/api/fan-leads?from='+today+'&to='+today)).body;
 assert.equal(a.leads.length,12);assert.equal(a.leads.filter(l=>l.qualifiedOn===l.receivedOn).length,4);assert.equal(a.reports.reduce((n,r)=>n+r.addedCount,0),12);
 const sup=(await environment('cs_supervisor').json('/api/fan-leads')).body;assert.equal(sup.leads.length,7);assert.ok(sup.leads.every(l=>l.wechatId==='Messenger · demo.messenger.01'));
 assert.equal((await environment('admin').json('/api/fan-leads')).status,403);assert.equal((await environment('finance').json('/api/fan-leads')).status,403);
 assert.equal((await boss.json('/api/fan-leads','POST',{})).status,403);assert.equal(boss.network(),0);
 const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10),old=(await boss.json('/api/fan-leads?from='+yesterday+'&to='+yesterday)).body;
 assert.equal(old.leads.length,4);assert.equal(old.leads.filter(l=>l.qualifiedOn===today).length,1);
});
test('public preview identities are fictional and business access follows the preview role',async()=>{
 for(const role of ['boss','admin','cs_supervisor','finance']){const e=environment(role);const me=await e.json('/api/auth/me');assert.equal(me.body.user.role,role);assert.ok(me.body.user.username.startsWith('demo_'));assert.equal(e.network(),0);}
 const admin=environment('admin');assert.equal((await admin.json('/api/admin/users')).status,200);
 for(const path of ['/api/orders','/api/fan-reports/summary','/api/dashboard/summary','/api/salaries'])assert.equal((await admin.json(path)).status,403);
});
test('supervisor sees one fictional group and cannot query another fictional account',async()=>{
 const e=environment('cs_supervisor');const orders=await e.json('/api/orders');assert.equal(orders.body.orders.length,6);assert.ok(orders.body.orders.every(row=>row.userId==='demo-wechat-1'||row.teamId==='demo-team-c'));const histT3=orders.body.orders.find(row=>row.orderRef==='DEMO-C-001');assert.equal(histT3.teamIsActive,false);assert.deepEqual(orders.body.totals,{amount:'5650.50',refunds:'0.00',cancelled:'330.00',turnover:'5120.50',turnoverCount:5});const pushed=orders.body.orders.find(row=>row.orderRef==='DEMO-P-001');assert.equal(pushed.dealChannel,'private');assert.equal(pushed.bookingAmount,'600.00');assert.equal(pushed.liveRoomCode,'');
 assert.deepEqual((await e.json('/api/orders?userId=demo-wechat-2')).body.orders,[]);assert.equal((await e.json('/api/cs-accounts')).body.accounts.length,2);const fans=(await e.json('/api/fan-reports/summary')).body.teams;assert.equal(fans.length,1);assert.equal(fans[0].expectedCount,2);assert.equal(fans[0].reportedCount,1);assert.deepEqual(fans[0].missing.map(m=>m.displayName),['Messenger · demo.messenger.03']);assert.equal(fans[0].totalAdded,7);assert.equal((await e.json('/api/admin/users')).status,403);
});
test('BOSS filters dates/statuses and uses the latest monthly snapshot rather than summing snapshots',async()=>{
 const e=environment('boss');const meta=(await e.json('/api/auth/me')).body;const today=meta.today;
 const day=(await e.json('/api/dashboard/summary')).body;assert.deepEqual(day.period,{from:today,to:today});assert.equal(day.metrics.revenue,'2150.50');assert.equal(day.metrics.refunds,'180.00');
 const from=today.slice(0,7)+'-01';const period=(await e.json('/api/dashboard/summary?from='+from+'&to='+today)).body;assert.equal(period.metrics.msMonth,216);assert.equal(period.metrics.wsMonth,83);
 const filtered=(await e.json('/api/orders?status=refunded')).body;assert.equal(filtered.orders.length,1);assert.deepEqual(filtered.totals,{amount:'180.00',refunds:'180.00',cancelled:'0.00',turnover:'0.00',turnoverCount:0});
});
test('all preview writes are refused and never contact the actual backend',async()=>{
 for(const role of ['admin','boss','cs_supervisor','finance']){const e=environment(role);for(const path of ['/api/orders','/api/cs-accounts/registration-codes','/api/admin/users','/api/modules','/api/admin/settings','/api/finance/settlements','/api/order-records']){assert.equal((await e.json(path,'POST',{role:'boss',amount:'999.00'})).status,403);}assert.equal(e.network(),0);}
});
test('finance preview separates customer credit from settlement and reads order costs for commission',async()=>{
 const finance=environment('finance'),result=await finance.json('/api/finance');assert.equal(result.status,200);assert.equal(result.body.summary.totalCny,'1613.90');assert.deepEqual(result.body.summary.pending,{CNY:'0.00',TWD:'1200.00',USD:'90.00'});assert.equal((await finance.json('/api/order-records/demo-order-1')).status,200);assert.equal((await finance.json('/api/orders')).status,200);assert.equal((await finance.json('/api/admin/users')).status,403);
 const boss=environment('boss'),d=(await boss.json('/api/order-records/demo-order-3')).body;assert.equal(d.balance,'0.00');assert.equal(d.payments[0].pendingAmount,'90.00');assert.equal((await environment('cs_supervisor').json('/api/order-records/demo-order-3')).status,404);assert.equal(finance.network(),0);
});
test('fictional CSV export honors the selected group and account without a server',async()=>{
 const e=environment('cs_supervisor');const response=await e.fetch('/api/fan-reports/export');assert.equal(response.status,200);const text=await response.text();assert.ok(text.includes('Messenger · demo.messenger.01'));assert.ok(!text.includes('WhatsApp · +999000000002'));assert.equal(e.network(),0);
});
test('fictional payroll: finance and BOSS read the same payslips; others refused; writes refused',async()=>{
 const finance=environment('finance'),boss=environment('boss');const month=(await finance.json('/api/auth/me')).body.today.slice(0,7);
 const a=(await finance.json('/api/salaries/payroll?month='+month)).body,b=(await boss.json('/api/salaries/payroll?month='+month)).body;
 assert.deepEqual(a,b);assert.equal(a.totals.base,'16000.00');assert.equal(a.totals.net,'12480.50');assert.equal(a.totals.negativeCount,1);assert.equal(a.totals.lockedCount,1);
 const ops=a.employees.find(e=>e.userId==='demo-ops');assert.equal(ops.net,'7180.50');assert.equal(ops.status,'locked');
 const ed=a.employees.find(e=>e.userId==='demo-editor');assert.equal(ed.bonus,'300.00');assert.equal(ed.items.filter(i=>i.voided).length,1);
 assert.equal(a.employees.find(e=>e.userId==='demo-cs_supervisor').net,'-200.00');
 assert.equal((await finance.json('/api/salaries/payroll?month=bad')).status,400);
 assert.equal((await finance.json('/api/salaries/summary')).body.totalAllocated.length>0,true);
 for(const role of ['admin','cs_supervisor']){const e=environment(role);for(const path of ['/api/salaries','/api/salaries/payroll?month='+month,'/api/salaries/employees'])assert.equal((await e.json(path)).status,403);}
 for(const path of ['/api/salaries/payroll/items','/api/salaries/payroll/months/lock','/api/salaries'])assert.equal((await finance.json(path,'POST',{amount:'1.00'})).status,403);
 const dash=(await boss.json('/api/dashboard/summary?from='+month+'-01&to='+month+'-01')).body;assert.equal(dash.overallSalary.payrollItemsIncluded,false);
 assert.equal(finance.network()+boss.network(),0);
});
test('BOSS display inputs: effective order amount, missing reporters and payroll status split stay consistent',async()=>{
 const e=environment('boss');const d=(await e.json('/api/dashboard/summary')).body;
 const c=v=>Math.round(Number(v)*100);assert.equal(c(d.metrics.revenue)-c(d.metrics.refunds),197050);assert.equal(d.metrics.orderCount,2);
 const fans=(await e.json('/api/fan-reports/summary')).body.teams;assert.equal(fans.reduce((n,t)=>n+t.missingCount,0),1);assert.equal(fans.reduce((n,t)=>n+t.expectedCount,0),3);
 assert.equal(d.metrics.fanAddedTotal,12);
 const month=(await e.json('/api/auth/me')).body.today.slice(0,7);const p=(await e.json('/api/salaries/payroll?month='+month)).body;
 const sum=s=>p.employees.filter(x=>x.status===s).reduce((n,x)=>n+c(x.net),0);assert.equal(sum('locked'),718050);assert.equal(sum('draft'),530000);assert.equal(sum('locked')+sum('draft'),c(p.totals.net));
 assert.equal(e.network(),0);
});
test('P1 fictional 7-day fan series: per business day, gap day is null, today partial, BOSS only',async()=>{
 const e=environment('boss');const today=(await e.json('/api/auth/me')).body.today;
 const r=await e.json('/api/dashboard/series?to='+today+'&days=7');assert.equal(r.status,200);
 assert.equal(r.body.days.length,7);assert.equal(r.body.days.at(-1).date,today);assert.equal(r.body.days.at(-1).partial,true);
 assert.deepEqual(r.body.days.map(d=>d.fanAdded),[4,5,null,6,8,4,12]);
 assert.equal(r.body.days.at(-1).fanAdded,(await e.json('/api/dashboard/summary')).body.metrics.fanAddedTotal);
 assert.equal(r.body.days.filter(d=>d.partial).length,1);
 for(const q of ['days=0','days=32','days=x','to=2026-13-01'])assert.equal((await e.json('/api/dashboard/series?'+q)).status,400);
 for(const role of ['admin','cs_supervisor','finance'])assert.equal((await environment(role).json('/api/dashboard/series')).status,403);
 const from=today.slice(0,7)+'-01';const m=(await e.json('/api/dashboard/summary?from='+from+'&to='+today)).body.metrics;assert.equal(m.msMonth,216);assert.equal(m.wsMonth,83);
 assert.equal(e.network(),0);
});
test('P1 supervisor four-state inputs: states never exceed 加粉总数, the gap is left for the grey 未分类 segment',async()=>{
 const t=(await environment('cs_supervisor').json('/api/fan-reports/summary')).body.teams[0];
 const states=t.commReplied+t.commReadNoReply+t.commUnread+t.commInvalid;assert.equal(t.totalAdded,7);assert.equal(states,6);assert.ok(states<=t.totalAdded);
});

test('production fixture has three teachers and multiple personas without duplicating inventory',async()=>{
 const e=environment('boss'),rows=(await e.json('/api/editor-reports')).body.reports;
 assert.deepEqual([...new Set(rows.map(r=>r.editorName))],['魏磊','尚杰','十七']);
 for(const name of ['魏磊','尚杰','十七'])assert.equal(new Set(rows.filter(r=>r.editorName===name).map(r=>r.personaName)).size,2);
 assert.equal(rows.reduce((n,r)=>n+r.inventorySnapshot,0),18);
 assert.equal((await e.json('/api/dashboard/summary')).body.metrics.endingInventory,18);
});
test('sourcing charge, procurement payable, customer balance and actual supplier payment stay independent',async()=>{
 const e=environment('boss'),d=(await e.json('/api/order-records/demo-order-2')).body;
 assert.equal(d.charges[0].amount_cny,'200.00');assert.equal(d.expenses.find(x=>x.category==='sourcing').amount_cny,'250.00');assert.equal(d.details.customerDue,'3200.00');assert.equal(d.balance,'2000.00');
 for(const key of ['personaCode','liveRoomCode','hostName','customerCode','operatorName'])assert.ok(d.details[key]);
 const p=(await environment('finance').json('/api/finance/payables')).body;
 assert.equal(p.summary.costCny,'2045.00');assert.equal(p.summary.paidCny,'600.00');assert.equal(p.summary.pendingCny,'1445.00');
 assert.equal((await environment('cs_supervisor').json('/api/finance/payables')).status,403);assert.equal((await environment('admin').json('/api/ad-accounts')).status,403);
 const a=(await e.json('/api/ad-accounts')).body;assert.equal(a.summary.paidCny,'360.00');assert.equal(a.summary.spentUsd,'29.20');assert.equal(a.summary.balanceUsd,'120.80');
 for(const role of ['boss','finance'])for(const path of ['/api/finance/payables/payments','/api/ad-accounts/topups'])assert.equal((await environment(role).json(path,'POST',{})).status,403);
 assert.equal(e.network(),0);
});

test('BOSS business home counts a prior-day order charge and shipping on their own occurrence dates',async()=>{
 const e=environment('boss'),d=(await e.json('/api/dashboard/live-business')).body;
 assert.equal(d.totals.newSalesCny,'1770.50');assert.equal(d.totals.additionalCny,'300.00');assert.equal(d.totals.performanceCny,'1770.50');assert.equal(d.totals.expenseCny,'1415.00');assert.equal(d.totals.supplierPaidCny,'600.00');assert.equal(d.totals.newOrderCount,2);
 assert.equal(d.totals.excludedSourceCny,'180.00');assert.equal(d.totals.companyReceivedCny,'1613.90');assert.deepEqual(d.totals.customerReceipts,{CNY:'1290.50',TWD:'1200.00',USD:'140.00'});
 assert.equal(d.ads.spendUsd,'29.20');assert.equal(d.legacyCost.count,1);
 const prior=d.rooms.find(r=>r.key==='DEMO-LIVE-02');assert.equal(prior.totals.performanceCny,'0.00');assert.equal(prior.totals.expenseCny,'15.00');assert.equal(prior.totals.newOrderCount,0);
 assert.equal(d.rooms.find(r=>r.key==='DEMO-LIVE-01').personas.length,1);
 const sum=key=>d.rooms.reduce((n,r)=>n+Math.round(Number(r.totals[key])*100),0);assert.equal(sum('performanceCny'),177050);assert.equal(sum('expenseCny'),141500);
 assert.equal(e.network(),0);
});
test('直播间毛利优先开单卡料本、缺省回退供货款；跑单料本不计入且不改经营总览毛利（估）',async()=>{
 const e=environment('boss'),d=(await e.json('/api/dashboard/live-business')).body;
 assert.equal(d.profitMethod,'turnover_minus_material_and_entered_staff_costs');
 assert.equal(d.totals.performanceCny,'1770.50');assert.equal(d.totals.expenseCny,'1415.00');
 const a=d.rooms.find(r=>r.key==='DEMO-LIVE-01'),b=d.rooms.find(r=>r.key==='DEMO-LIVE-02');
 assert.equal(a.totals.performanceCny,'1770.50');
 assert.equal(a.profit.materialCostCny,'1300.00');
 assert.equal(a.profit.materialCostSources.orderCardCny,'900.00');
 assert.equal(a.profit.materialCostSources.expenseFallbackCny,'400.00');
 assert.equal(a.profit.staff.hostCommission.value,'120.00');
 assert.equal(a.profit.staff.assistantCommission.value,'40.00');
 assert.equal(a.profit.staff.actorSessionFee.value,'80.00');
 assert.equal(a.profit.staff.totalCny,'240.00');
 assert.equal(a.profit.liveRoomProfitCny,'230.50');
 assert.equal(a.profit.status,'ok');
 assert.equal(b.totals.performanceCny,'0.00');
 assert.equal(b.profit.materialCostCny,'0.00');
 assert.equal(b.profit.staff.actorSessionFee.value,'60.00');
 assert.equal(b.profit.staff.hostCommission.status,'pending_finance');
 assert.equal(b.profit.staff.assistantCommission.status,'pending_finance');
 assert.equal(b.profit.staff.totalCny,null);
 assert.equal(b.profit.liveRoomProfitCny,null);
 assert.equal(b.profit.status,'pending_finance');
 const card=(await e.json('/api/order-records/demo-order-1')).body;
 assert.equal(card.order.material_cost_cny,'900.00');
 assert.equal(card.order.material_lot_no,'D367-32');
 const fallback=(await e.json('/api/order-records/demo-order-2')).body;
 assert.equal(fallback.order.material_cost_cny,null);
 assert.equal(fallback.order.material_lot_no,null);
 const listed=(await e.json('/api/orders?from=2020-01-01')).body.orders.find(o=>o.id==='demo-order-1');
 assert.equal(listed.materialCost,'900.00');
 assert.equal(listed.materialLotNo,'D367-32');
 const cancelled=(await e.json('/api/order-records/demo-order-5')).body;
 assert.equal(cancelled.order.cancelled,true);
 assert.equal(cancelled.order.material_cost_cny,'200.00');
 assert.equal(cancelled.order.material_lot_no,'D218-07');
 const date=(await e.json('/api/auth/me')).body.today,prior=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const y=(await e.json('/api/dashboard/live-business?from='+prior+'&to='+prior)).body;
 const y1=y.rooms.find(r=>r.key==='DEMO-LIVE-01');
 assert.equal(y1.profit.materialCostCny,'0.00');
 assert.equal(y1.profit.materialCostSources.excludedCancelledCny,'200.00');
 const overview=(await e.json('/api/demo/boss-overview')).body;
 assert.equal(overview.metrics.estimatedContribution.value,'2213.26');
 assert.equal(overview.finalContribution.status,'pending_finance');
 assert.equal(e.network(),0);
});
test('live-room filters leave company advertising scoped to the same dates; other roles cannot read the home endpoint',async()=>{
 const e=environment('boss'),r=(await e.json('/api/dashboard/live-business?room=DEMO-LIVE-02&host='+encodeURIComponent('文强'))).body;
 assert.equal(r.totals.performanceCny,'0.00');assert.equal(r.totals.expenseCny,'15.00');assert.equal(r.ads.spendUsd,'29.20');assert.equal(r.rooms.length,1);
 const date=(await e.json('/api/auth/me')).body.today,prior=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const p=(await e.json('/api/dashboard/live-business?from='+prior+'&to='+prior+'&room=DEMO-LIVE-02')).body;assert.equal(p.totals.performanceCny,'850.00');assert.equal(p.totals.expenseCny,'630.00');assert.equal(p.ads.spendUsd,'30.00');
 for(const role of ['admin','finance','cs_supervisor'])assert.equal((await environment(role).json('/api/dashboard/live-business')).status,403);
 assert.equal((await e.json('/api/dashboard/live-business?from=bad')).status,400);
});
test('同一引流人设可来自不同承接小组和直播间，不构造固定人设直播间关系',async()=>{
 const e=environment('boss'),rows=(await e.json('/api/orders?from=2020-01-01')).body.orders;
 const source=rows.filter(o=>o.personaCode==='DEMO-P-A');assert.equal(new Set(source.map(o=>o.liveRoomCode)).size,2);assert.equal(new Set(source.map(o=>o.userId)).size,2);
});

test('拍剪填报演示只选择预置拍剪师，拒绝读取和保存管理数据',async()=>{
 const e=environment('editor');
 const me=await e.json('/api/auth/me');
 assert.equal(me.body.user.role,'editor');
 assert.equal(me.body.user.displayName,'演示·沈川');
 for(const path of ['/api/editor-reports','/api/orders','/api/admin/users','/api/salaries'])assert.equal((await e.json(path)).status,403);
 assert.equal((await e.json('/api/editor-reports','PUT',{editorName:'demo'})).status,403);
 assert.equal(e.network(),0);
});

test('客服工作台与入场直链自动选用客服演示身份，且不开放写入',async()=>{
 for(const pathname of ['/fill','/fill/','/fill/cs','/fill/cs/','/fill/attendance','/fill/attendance/']){
  const e=environment(null,pathname);
  assert.equal((await e.json('/api/auth/me')).body.user.role,'cs');
  assert.equal((await e.json('/api/cs-accounts')).status,200);
  assert.equal((await e.json('/api/finance')).status,403);
  assert.equal((await e.json('/api/attendance','POST',{count:12})).status,403);
  assert.equal(e.network(),0);
 }
 const editor=environment(null,'/fill/editor');
 assert.equal((await editor.json('/api/auth/me')).body.user.role,'editor');
 const ops=environment(null,'/fill/ops');
 assert.equal((await ops.json('/api/auth/me')).body.user.role,'ops');
});


test('运营演示入口读取本人投放和广告台账，拒绝其他业务与所有写入',async()=>{
 const e=environment('ops');
 const me=await e.json('/api/auth/me');
 assert.equal(me.body.user.role,'ops');assert.equal(me.body.user.displayName,'子恒');
 const reports=await e.json('/api/ops-reports');assert.equal(reports.status,200);
 assert.ok(reports.body.reports.length>0);assert.ok(reports.body.reports.every(r=>r.userId===me.body.user.id));
 const analysis=await e.json('/api/demo/ops-analysis');assert.equal(analysis.status,200);
 assert.equal(analysis.body.summary.spendUsd,'29.20');assert.equal(analysis.body.summary.consultCount,6);assert.equal(analysis.body.summary.clickCount,180);
 assert.equal((await e.json('/api/ad-accounts')).body.summary.balanceUsd,'120.80');
 for(const p of ['/api/orders','/api/order-records/demo-order-1','/api/finance','/api/salaries','/api/admin/users','/api/cs-accounts','/api/cs-accounts/teams','/api/fan-reports/summary','/api/fan-reports/export','/api/dashboard/live-business','/api/editor-reports','/api/demo/boss-overview'])assert.equal((await e.json(p)).status,403,p);
 for(const [p,method] of [['/api/ops-reports','PUT'],['/api/ad-accounts','POST'],['/api/ad-accounts/topups','POST']])assert.equal((await e.json(p,method,{amount:'10.00'})).status,403);
 const users=(await environment('admin').json('/api/admin/users')).body.users;
 assert.equal(users.filter(u=>u.id==='demo-ops').length,1);
 assert.equal(e.network(),0);
});

test('运营演示支持会话内新增和修改广告户名称，且非运营角色被拒绝',async()=>{
 const e=environment('ops');
 const before=await e.json('/api/ad-accounts');
 assert.equal(before.status,200);
 const first=before.body.accounts[0];
 const created=await e.json('/api/demo/ops-ad-accounts','POST',{action:'create',code:'DEMO-ADS-NEW',name:'新投放测试户',openedOn:first.opened_on,openingUsd:'50.00'});
 assert.equal(created.status,200);
 assert.equal(created.body.code,'DEMO-ADS-NEW');
 assert.equal((await e.json('/api/demo/ops-ad-accounts','POST',{action:'create',code:'DEMO-ADS-NEW',name:'重复编号',openedOn:first.opened_on,openingUsd:'0.00'})).status,409);
 const renamed=await e.json('/api/demo/ops-ad-accounts','POST',{action:'rename',code:first.code,name:'改名后主广告户'});
 assert.equal(renamed.status,200);
 assert.equal((await e.json('/api/demo/ops-ad-accounts','POST',{action:'rename',code:'NOT-EXIST',name:'不存在'})).status,404);
 const after=await e.json('/api/ad-accounts');
 assert.equal(after.status,200);
 assert.equal(after.body.accounts.find(a=>a.code===first.code).name,'改名后主广告户');
 assert.equal(after.body.accounts.find(a=>a.code==='DEMO-ADS-NEW').balance_usd,'50.00');
 assert.equal(after.body.summary.balanceUsd,'170.80');
 for(const role of ['boss','finance','admin','cs','cs_supervisor','editor','warehouse']){
  assert.equal((await environment(role).json('/api/demo/ops-ad-accounts','POST',{action:'create',code:'X-1',name:'越权'})).status,403);
 }
 assert.equal(e.network(),0);
});

test('演示发布页在桌面按钮与手机菜单均提供运营入口',()=>{
 const pack=fs.readFileSync(require('node:path').join(__dirname,'../scripts/package-role-demo.cjs'),'utf8');
 assert.match(pack,/<button type="button" data-demo-role="ops">运营端<\/button>/);
 assert.match(pack,/<option value="ops">运营端<\/option>/);
});


test("assessment foundation is scoped by role and keeps sealed staff", async () => {
  const supervisor = environment("cs_supervisor");
  const review = await supervisor.json("/api/assessment/foundation");
  assert.equal(review.status, 200);
  assert.equal(review.body.version, "assessment-foundation/v1");
  assert.equal(review.body.view, "review");
  assert.equal(review.body.holderCheck.every((row) => row.matched), true);
  assert.equal(review.body.employees.some((row) => row.id === "demo-staff-yi"), false);
  const former = review.body.leads.find((row) => row.id === "seal-lead-1");
  assert.equal(former.employeeId, "demo-staff-former");
  assert.equal(review.body.attendance.find((row) => row.id === "seal-attendance-former").orderedCustomerIds.length, 3);
  assert.equal(review.body.attendance.find((row) => row.id === "seal-attendance-jia").orderLink, "unlinked");
  const jiaReplied = review.body.leads.filter((row) => row.employeeId === "demo-staff-jia" && row.contact === "replied");
  assert.equal(jiaReplied.length, 21);
  assert.equal(jiaReplied.filter((row) => row.qualified).length, 10);
  assert.equal(review.body.leads.some((row) => row.employeeId === "demo-staff-yi"), false);
  const boss = await environment("boss").json("/api/assessment/foundation");
  assert.equal(boss.body.leads.filter((row) => row.employeeId === "demo-staff-yi" && row.contact === "replied").length, 3);
  assert.equal(boss.body.orders.some((row) => row.employeeId === "demo-staff-jia"), true);
  assert.equal(boss.body.orders.some((row) => row.accountId === "demo-wechat-2"), true);
  assert.deepEqual(boss.body.teams.map((row) => row.name).sort(), ["演示一组", "演示二组"]);
  assert.deepEqual(review.body.teams.map((row) => row.name), ["演示一组"]);
  const admin = await environment("admin").json("/api/assessment/foundation");
  assert.equal(admin.body.view, "directory");
  assert.equal(admin.body.leads, undefined);
  assert.equal(admin.body.attendance, undefined);
  assert.equal(admin.body.orders, undefined);
  const ops = await environment("ops").json("/api/assessment/foundation");
  assert.equal(ops.body.view, "invalid");
  assert.equal(ops.body.employees, undefined);
  assert.deepEqual(ops.body.invalid, []);
  assert.deepEqual(ops.body.sourceAds, []);
  assert.equal(ops.body.sourceAds.length, 0);
  assert.equal(ops.body.sourceAds.some((row) => row.adAccountId === "9001"), false);
  const capture = await environment("cs").json("/api/assessment/foundation");
  assert.equal(capture.status, 200);
  assert.equal(capture.body.view, "capture");
  assert.equal(capture.body.leads, undefined);
  assert.equal((await environment("cs").json("/api/orders")).status, 403);
  for (const role of ["finance", "editor"]) assert.equal((await environment(role).json("/api/assessment/foundation")).status, 403);
  assert.equal((await environment("boss").json("/api/assessment/foundation", "POST", { employeeId: "x" })).status, 403);
});

test('客服四类历史只返回所选账号；主管限本组；其他岗位与写入均拒绝',async()=>{
 const cs=environment('cs'),supervisor=environment('cs_supervisor');
 assert.equal((await cs.json('/api/demo/report-history')).status,400);
 for(const kind of ['fans','orders','after-sales','attendance']){
  const result=await cs.json('/api/demo/report-history?kind='+kind+'&accountId=demo-wechat-1');
  assert.equal(result.status,200,kind);
  assert.equal(result.body.canPreviewCorrections,false);
  assert.ok(result.body.records.length>0,kind);
  assert.ok(result.body.records.every(row=>row.accountId==='demo-wechat-1'&&row.kind===kind));
  const group=await supervisor.json('/api/demo/report-history?kind='+kind);
  assert.equal(group.body.canPreviewCorrections,true);
  assert.ok(group.body.records.every(row=>row.accountId!=='demo-wechat-2'));
  for(const row of result.body.records){
   assert.equal(row.fields.some(field=>/settled|pending|fee_percent|net_cny|material_cost|supplier/i.test(field.key)),false);
  }
 }
 assert.equal((await supervisor.json('/api/demo/report-history?accountId=demo-wechat-2')).status,404);
 assert.equal((await cs.json('/api/demo/report-history?accountId=unknown')).status,404);
 for(const role of ['admin','boss','finance','ops','editor'])assert.equal((await environment(role).json('/api/demo/report-history?accountId=demo-wechat-1')).status,403);
 for(const role of ['cs','cs_supervisor'])for(const method of ['POST','PATCH','DELETE'])assert.equal((await environment(role).json('/api/demo/report-history',method,{enteredCount:999})).status,403);
 assert.equal(cs.network(),0);assert.equal(supervisor.network(),0);
});

test('历史按业务日期筛选；未填报为空，交接前后归属不同员工',async()=>{
 const supervisor=environment('cs_supervisor');
 const all=await supervisor.json('/api/demo/report-history?kind=attendance&accountId=demo-wechat-3');
 const former=all.body.records.find(row=>row.employeeCode==='CS-DEMO-00');
 const current=all.body.records.find(row=>row.employeeCode==='CS-DEMO-03');
 assert.ok(former);assert.ok(current);
 const day=await supervisor.json('/api/demo/report-history?kind=attendance&accountId=demo-wechat-3&from='+former.businessDate+'&to='+former.businessDate);
 assert.equal(day.body.records.length,1);assert.equal(day.body.records[0].employeeCode,'CS-DEMO-00');
 const empty=await supervisor.json('/api/demo/report-history?kind=orders&accountId=demo-wechat-3');
 assert.deepEqual(empty.body.records,[]);
 for(const query of ['kind=unknown','from=2026-02-30','from=2026-11-10&to=2026-10-01','from=2020-01-01'])assert.equal((await supervisor.json('/api/demo/report-history?'+query)).status,400);
});

test('登记名册仅供客服、主管和管理员；真实登记账号没有虚构历史或考核',async()=>{
 const account={id:'registered-whatsapp-1',holderName:'虚构名册客服',wechatId:'WhatsApp · +999000000011',teamName:'秋菊组'};
 const directory={enabled:true,version:'service-directory/v1',team:{id:'registered-team-qiuju',name:'秋菊组'},accounts:[account],people:[{id:'registered-person',name:'虚构名册客服'}]};
 for(const role of ['cs','cs_supervisor','admin']){
  const result=await environment(role,'',directory).json('/api/demo/service-directory');
  assert.equal(result.status,200);assert.equal(result.body.accounts.length,1);
  const listed=await environment(role,'',directory).json('/api/cs-accounts');assert.equal(listed.body.accounts[0].id,account.id);
  const groups=await environment(role,'',directory).json('/api/cs-accounts/teams');if(role==='cs')assert.equal(groups.status,403);else assert.equal(groups.body.teams[0].name,'秋菊组');
 }
 for(const role of ['boss','finance','ops','editor'])assert.equal((await environment(role,'',directory).json('/api/demo/service-directory')).status,403);
 for(const role of ['cs','cs_supervisor']){
  const env=environment(role,'',directory);
  for(const kind of ['fans','orders','after-sales','attendance']){
   const history=await env.json('/api/demo/report-history?kind='+kind+'&accountId='+account.id);
   assert.equal(history.status,200);assert.deepEqual(history.body.records,[]);
  }
  const foundation=await env.json('/api/assessment/foundation');
  assert.equal((foundation.body.leads||[]).some(row=>row.accountId===account.id),false);
  assert.equal((foundation.body.attendance||[]).some(row=>row.accountId===account.id),false);
  assert.equal((await env.json('/api/demo/service-directory','POST',directory)).status,403);
  assert.equal(env.network(),0);
 }
 assert.deepEqual((await environment('cs').json('/api/demo/service-directory')).body,{enabled:false});
});

test('演示主管可批准和解除本组手机绑定，其他角色无权操作', async () => {
  const supervisor = environment('cs_supervisor');
  const path = '/api/cs-device-bindings';
  const [row] = (await supervisor.json(path)).body.bindings;
  const approval = path + '/' + row.accountId + '/approve';
  const input = { bindingId: row.id };
  assert.equal(row.state, 'pending');
  assert.equal((await environment('cs').json(approval, 'POST', input)).status, 403);
  assert.equal((await supervisor.json(path + '/outside/approve', 'POST', input)).status, 403);
  assert.equal((await supervisor.json(approval, 'POST', input)).status, 200);
  assert.equal((await supervisor.json(path)).body.bindings[0].state, 'approved');
  assert.equal((await supervisor.json(approval, 'POST', input)).status, 409);
  assert.equal((await supervisor.json(path + '/' + row.accountId + '/unbind', 'POST', {})).status, 200);
  assert.equal((await supervisor.json(path)).body.bindings.length, 0);
  assert.equal(supervisor.network(), 0);
});

test('本组主管可在当前标签页更正直播间并保持订单明细',async()=>{
 const store=new Map(),sup=environment('cs_supervisor','',undefined,store);
 const path='/api/order-records/demo-order-6';
 const before=(await sup.json(path)).body;
 const payload={liveRoomCode:'二号直播间',reason:'核对原始开单卡',version:before.details.version};
 assert.equal((await environment('boss').json(path+'/live-room','POST',payload)).status,403);
 assert.equal((await sup.json('/api/order-records/demo-order-3/live-room','POST',payload)).status,404);
 assert.equal((await sup.json('/api/order-records/demo-order-2/live-room','POST',payload)).status,409);
 assert.equal((await sup.json(path+'/live-room','POST',{...payload,reason:''})).status,400);
 assert.equal((await sup.json(path+'/live-room','POST',payload)).status,200);
 assert.equal((await sup.json(path+'/live-room','POST',payload)).status,409);
 const after=(await environment('cs_supervisor','',undefined,store).json(path)).body;
 assert.equal(after.details.liveRoomCode,'二号直播间');
 assert.equal(after.details.hostName,'文强');
 assert.equal(after.details.version,before.details.version+1);
 assert.deepEqual(after.items,before.items);
 assert.deepEqual(after.attachments,before.attachments);
 assert.equal(after.order.amount,before.order.amount);
 assert.equal((await environment('cs_supervisor').json(path)).body.details.liveRoomCode,before.details.liveRoomCode);
 assert.equal(sup.network(),0);
});

test('客服演示只读获取拍剪人设选项',async()=>{
 const cs=environment('cs');
 const result=await cs.json('/api/order-records/persona-options');
 assert.equal(result.status,200);
 assert.ok(result.body.personas.includes('演示人设 A'));
 assert.equal((await cs.json('/api/order-records/demo-order-1')).status,403);
});

test('报销三分类：业务类确认入订单成本，未开单福利品可转绑新订单，办公类不影响订单成本', async () => {
  const store = new Map(), path = '/api/demo/reimbursements';
  const staff = environment('cs', '', undefined, store);
  const supervisor = environment('cs_supervisor', '', undefined, store);
  const finance = environment('finance', '', undefined, store);
  const csSnap = await staff.json(path);
  assert.equal(csSnap.status, 200);
  const teamId = csSnap.body.teams[0].id;
  const order = csSnap.body.orders[0];
  assert.ok(teamId && order);
  const date = order.businessDate;
  const proof = ['data:image/png;base64,iVBORw0KGgo='];

  const badBiz = await staff.json(path, 'POST', { action: 'create', claimType: 'business', teamId, category: 'advance', purpose: '漏选订单测试', amount: '20', expenseDate: date, claimDate: date, requestKey: 'cls-bad-1', proofs: proof });
  assert.equal(badBiz.status, 400);

  const beforePayables = (await finance.json('/api/finance/payables')).body.summary.costCny;
  const beforeOrder = (await supervisor.json(`/api/order-records/${order.id}`)).body.expenses.length;
  const bizCreate = await staff.json(path, 'POST', { action: 'create', claimType: 'business', teamId, orderId: order.id, category: 'advance', purpose: '客户抛光垫付', amount: '35.00', expenseDate: date, claimDate: date, requestKey: 'cls-biz-1', proofs: proof });
  assert.equal(bizCreate.status, 200);
  const bizClaim = bizCreate.body.state.claims.find(c => c.requestKey === 'cls-biz-1');
  assert.equal(bizClaim.claimType, 'business');
  assert.equal((await supervisor.json(path, 'POST', { action: 'forward', id: bizClaim.id, version: bizClaim.version })).status, 200);
  const bizReview = await finance.json(path, 'POST', { action: 'review', id: bizClaim.id, version: bizClaim.version + 1, decision: 'approved', reason: '核对无误' });
  assert.equal(bizReview.status, 200);
  assert.ok(bizReview.body.state.claims.find(c => c.id === bizClaim.id).postedExpenseId);
  assert.equal((await supervisor.json(`/api/order-records/${order.id}`)).body.expenses.length, beforeOrder + 1);
  assert.equal((await finance.json('/api/finance/payables')).body.summary.costCny, beforePayables);

  const welCreate = await staff.json(path, 'POST', { action: 'create', claimType: 'welfare', welfareCustomer: '潜在客户A', teamId, category: 'advance', purpose: '福利手串邮费', amount: '18.00', expenseDate: date, claimDate: date, requestKey: 'cls-wel-1', proofs: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='] });
  assert.equal(welCreate.status, 200);
  const welClaim = welCreate.body.state.claims.find(c => c.requestKey === 'cls-wel-1');
  assert.equal(welClaim.claimType, 'welfare');
  assert.equal((await supervisor.json(path, 'POST', { action: 'forward', id: welClaim.id, version: welClaim.version })).status, 200);
  assert.equal((await finance.json(path, 'POST', { action: 'review', id: welClaim.id, version: welClaim.version + 1, decision: 'approved', reason: '同意福利品' })).status, 200);
  const bound = await staff.json(path, 'POST', { action: 'bindOrder', id: welClaim.id, version: welClaim.version + 2, orderId: order.id });
  assert.equal(bound.status, 200);
  const updatedWel = bound.body.state.claims.find(c => c.id === welClaim.id);
  assert.equal(updatedWel.claimType, 'business');
  assert.equal(updatedWel.orderId, order.id);
  assert.equal((await supervisor.json(`/api/order-records/${order.id}`)).body.expenses.length, beforeOrder + 2);

  const offCreate = await finance.json(path, 'POST', { action: 'create', claimType: 'office', claimant: '行政', department: '综合部', category: 'purchase', purpose: '打印纸', amount: '50.00', expenseDate: date, claimDate: date, receiptRef: 'OFF-001', requestKey: 'cls-off-1' });
  assert.equal(offCreate.status, 200);
  const offClaim = offCreate.body.state.claims.find(c => c.requestKey === 'cls-off-1');
  assert.equal(offClaim.claimType, 'office');
  assert.equal((await finance.json(path, 'POST', { action: 'review', id: offClaim.id, version: offClaim.version, decision: 'approved', reason: '办公采购核对' })).status, 200);
  assert.equal((await supervisor.json(`/api/order-records/${order.id}`)).body.expenses.length, beforeOrder + 2);
});

test('库房只读订单核对接口仅向库房/财务开放 GET，严禁写操作与跨范围订单访问', async () => {
  const store = new Map(), w = environment('warehouse', '', undefined, store), f = environment('finance', '', undefined, store);
  const res = await w.json('/api/demo/warehouse/orders/demo-order-1');
  assert.equal(res.status, 200);
  assert.equal(res.body.order.orderRef, 'DEMO-A-001');
  assert.equal(res.body.summary.orderTotalCny, '1290.50');
  assert.equal(res.body.items.length, 2);
  assert.equal(res.body.cardAttachments.length, 1);
  assert.equal((await f.json('/api/demo/warehouse/orders/demo-order-3')).status, 200);
  assert.equal((await f.json('/api/demo/warehouse/orders/demo-order-3')).body.shippingAttachments.length, 1);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    assert.equal((await w.json('/api/demo/warehouse/orders/demo-order-1', method, { note: 'forbidden' })).status, 403);
  }
  for (const role of ['boss', 'admin', 'cs_supervisor', 'cs', 'editor', 'ops']) {
    assert.equal((await environment(role, '', undefined, store).json('/api/demo/warehouse/orders/demo-order-1')).status, 403);
  }
  assert.equal((await w.json('/api/demo/warehouse/orders/demo-order-4')).status, 404);
  assert.equal(w.network() + f.network(), 0);
});

test('演示转单在财务单列且不增加收款，并同步库房尾款口径', async () => {
  const store = new Map();
  const finance = environment('finance', '', undefined, store);
  const before = (await finance.json('/api/finance')).body;
  store.set('cms-demo-customer-crm-v1', JSON.stringify({
    customers: [{ id: 'deposit-customer', name: '演练客户' }],
    orders: [{
      id: 'deposit-target', customerId: 'deposit-customer', channel: 'private', materialCents: 150000,
      feeCents: 0, businessDate: '2026-12-07', depositTransferInMinor: 100000, receipts: [],
      items: [{ id: 'deposit-target-item', kind: 'material', priceCny: '1500.00', buyingFeeCny: '0.00' }]
    }],
    depositTransfers: [{
      id: 'demo-transfer-record', createdOn: '2026-12-07', sourceId: 'deposit-source', targetId: 'deposit-target',
      amountMinor: 100000, currency: 'CNY'
    }]
  }));
  const after = (await finance.json('/api/finance')).body;
  assert.deepEqual(after.summary, before.summary);
  assert.deepEqual(after.payments, before.payments);
  assert.deepEqual(after.depositTransfers, [{
    id: 'demo-transfer-record', date: '2026-12-07', kind: 'transfer', sourceOrderRef: 'deposit-source',
    targetOrderRef: 'deposit-target', amount: '1000.00', currency: 'CNY'
  }]);
  assert.equal((await finance.json('/api/demo/warehouse/orders/deposit-target')).status, 404);
  const shipped = JSON.parse(store.get('cms-demo-customer-crm-v1'));
  shipped.orders[0].items[0].kind = 'finished';
  shipped.orders[0].shippedOn = '2026-12-07';
  store.set('cms-demo-customer-crm-v1', JSON.stringify(shipped));
  const detail = await finance.json('/api/demo/warehouse/orders/deposit-target');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.summary.customerPaid, '1000.00');
  assert.equal(detail.body.summary.customerBalance, '500.00');
  assert.equal(detail.body.statusFacts.hasSplitPayment, true);
});

test('库房待核价多件商品自动兜底整单原图，兼容历史单件绑定与一单一图新单', async () => {
  const store = new Map();
  const warehouse = environment('warehouse', '', undefined, store);
  const csSupervisor = environment('cs_supervisor', '', undefined, store);

  // 1) demo-order-1 历史单仅第一件绑定 demo-card-0，第二件应兜底读取同单原图
  const initialWh = (await warehouse.json('/api/demo/warehouse')).body;
  const order1Queue = initialWh.queue.filter(q => q.orderId === 'demo-order-1');
  assert.equal(order1Queue.length, 2);
  assert.equal(order1Queue[0].attachmentId, 'demo-card-0');
  assert.equal(order1Queue[1].attachmentId, 'demo-card-0');
  assert.ok(order1Queue[1].attachmentUrl && order1Queue[1].attachmentUrl.startsWith('data:image/svg+xml'));

  // 2) demo-order-7 (DEMO-P-001) 私推单详情与库房渠道识别
  const pOrder = (await csSupervisor.json('/api/order-records/demo-order-7')).body;
  assert.equal(pOrder.details.dealChannel, 'private');
  assert.equal(pOrder.attachments.length, 1);
  assert.equal(pOrder.attachments[0].item_id, null);

  // 3) 一单一图多件商品 CRM 新单（含 ST- 私推单），在全款结清后 2 件商品都能从整单原图出图
  const fakePhoto = 'data:image/png;base64,iVBORw0KGgo=';
  store.set('cms-demo-customer-crm-v1', JSON.stringify({
    customers: [{ id: 'multi-cust', name: '多件拼图客户' }],
    orders: [{
      id: 'ST-20261209-001',
      customerId: 'multi-cust',
      employeeName: '演示客服甲',
      channel: 'private',
      materialCents: 200000,
      feeCents: 0,
      businessDate: '2026-12-09',
      customerCurrency: 'CNY',
      customerDueMinor: 200000,
      cardPhotos: [fakePhoto],
      receipts: [{ id: 'r-full', date: '2026-12-09', amountMinor: 200000, purpose: 'full', channel: '支付宝', reference: '', verifyStatus: 'confirmed' }],
      items: [
        { id: 'ST-20261209-001-i1', kind: 'material', materialRef: 'M-01', priceCny: '1200', buyingFeeCny: '0.00' },
        { id: 'ST-20261209-001-i2', kind: 'material', materialRef: 'M-02', priceCny: '800', buyingFeeCny: '0.00' }
      ]
    }]
  }));

  const whAfter = (await warehouse.json('/api/demo/warehouse')).body;
  const stQueue = whAfter.queue.filter(q => q.orderId === 'ST-20261209-001');
  assert.equal(stQueue.length, 2);
  assert.equal(stQueue[0].dealChannel, 'private');
  assert.equal(stQueue[1].dealChannel, 'private');
  assert.equal(stQueue[0].attachmentUrl, fakePhoto);
  assert.equal(stQueue[1].attachmentUrl, fakePhoto);

  const stDetail = (await warehouse.json('/api/demo/warehouse/orders/ST-20261209-001')).body;
  assert.equal(stDetail.order.dealChannel, 'private');
  assert.equal(stDetail.summary.orderTotalCny, '2000.00');
  assert.equal(stDetail.summary.basePriceCny, '2000.00');
  assert.equal(stDetail.items.length, 2);
  assert.equal(stDetail.cardAttachments.length, 1);
  assert.equal(stDetail.cardAttachments[0].itemId, null);
  assert.equal(stDetail.cardAttachments[0].url, fakePhoto);
});

test('客服小组软停用/恢复启用、反向校验及 BOSS 经营对比历史兜底正确', async () => {
  const store = new Map();
  const admin = environment('admin', '', undefined, store);
  const initialTeams = await admin.json('/api/admin/teams');
  assert.equal(initialTeams.status, 200);
  const t3 = initialTeams.body.teams.find(t => t.id === 'demo-team-c');
  const zw = initialTeams.body.teams.find(t => t.id === 'demo-team-zw');
  assert.ok(t3 && zw);
  assert.equal(t3.isActive, false);
  assert.equal(t3.activeMemberCount, 0);
  assert.equal(t3.totalMemberCount, 1);
  assert.equal(zw.isActive, false);
  assert.equal(zw.activeMemberCount, 0);
  assert.equal(zw.totalMemberCount, 1);

  // 反向校验 1：演示二组下仍有 1 名在职客服「演示客服乙」，停用应返回 409 拦截
  const blockedB = await admin.json('/api/admin/teams/demo-team-b/status', 'PATCH', { isActive: false });
  assert.equal(blockedB.status, 409);
  assert.ok(blockedB.body.error.includes('在职员工'));
  assert.ok(blockedB.body.error.includes('演示客服乙'));

  // 客服下单小组只返回启用中小组（隐藏客服三组与志伟组）
  const cs = environment('cs', '', undefined, store);
  const perfBefore = await cs.json('/api/order-records/performance-teams?date=' + new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
  assert.equal(perfBefore.status, 200);
  assert.equal(perfBefore.body.teams.some(t => t.id === 'demo-team-c'), false);
  assert.equal(perfBefore.body.teams.some(t => t.id === 'demo-team-zw'), false);

  // 恢复启用志伟组与客服三组后可在客服开单小组中看到，再次停用应顺利通过
  const enabledZw = await admin.json('/api/admin/teams/demo-team-zw/status', 'PATCH', { isActive: true });
  assert.equal(enabledZw.status, 200);
  assert.equal(enabledZw.body.team.isActive, true);
  const enabledT3 = await admin.json('/api/admin/teams/demo-team-c/status', 'PATCH', { isActive: true });
  assert.equal(enabledT3.status, 200);
  assert.equal(enabledT3.body.team.isActive, true);
  const csAfterEnable = environment('cs', '', undefined, store);
  const perfAfterEnable = await csAfterEnable.json('/api/order-records/performance-teams?date=' + new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10));
  assert.equal(perfAfterEnable.body.teams.some(t => t.id === 'demo-team-zw'), true);
  assert.equal(perfAfterEnable.body.teams.some(t => t.id === 'demo-team-c'), true);

  const disabledZw = await admin.json('/api/admin/teams/demo-team-zw/status', 'PATCH', { isActive: false });
  assert.equal(disabledZw.status, 200);
  assert.equal(disabledZw.body.team.isActive, false);
  const disabledT3 = await admin.json('/api/admin/teams/demo-team-c/status', 'PATCH', { isActive: false });
  assert.equal(disabledT3.status, 200);
  assert.equal(disabledT3.body.team.isActive, false);

  // 有 2 名在职员工的小组也同样拦截停用
  const blockedA = await admin.json('/api/admin/teams/demo-team-a/status', 'PATCH', { isActive: false });
  assert.equal(blockedA.status, 409);
  assert.ok(blockedA.body.error.includes('2 名在职员工'));

  // BOSS 看板：teams 标记志伟组为停用；今日（0 数据）明细隐藏客服三组与志伟组；历史区间（「全部小组」）完整计入 2200 元与 4 进粉并显示已停用行
  const boss = environment('boss', '', undefined, store);
  const todayStr = (await boss.json('/api/auth/me')).body.today;
  const shiftIso = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const bossToday = await boss.json(`/api/demo/boss-priority?from=${todayStr}&to=${todayStr}`);
  assert.equal(bossToday.status, 200);
  assert.equal(bossToday.body.teams.find(t => t.id === 'demo-team-zw')?.isActive, false);
  assert.equal(bossToday.body.teamBreakdown.some(r => r.id === 'demo-team-c'), false);
  assert.equal(bossToday.body.teamBreakdown.some(r => r.id === 'demo-team-zw'), false);

  const histFrom = shiftIso(todayStr, -10);
  const bossHist = await boss.json(`/api/demo/boss-priority?from=${histFrom}&to=${todayStr}`);
  assert.equal(bossHist.status, 200);
  const histT3Row = bossHist.body.teamBreakdown.find(r => r.id === 'demo-team-c');
  assert.ok(histT3Row);
  assert.equal(histT3Row.isActive, false);
  assert.equal(histT3Row.orderCount, 1);
  assert.equal(histT3Row.turnover, '2200.00');
  assert.equal(histT3Row.fans, 4);

  const t3OrderDetail = await boss.json('/api/order-records/demo-order-hist-t3');
  assert.equal(t3OrderDetail.status, 200);
  assert.equal(t3OrderDetail.body.order.performance_team_name, '客服三组');
  assert.equal(t3OrderDetail.body.order.performance_team_is_active, false);
});
