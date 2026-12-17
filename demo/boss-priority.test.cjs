const {test}=require('node:test'),assert=require('node:assert/strict');
const {build,dayDetail,expense}=require('./boss-priority.js');
const date='2026-11-16';
const base={from:date,to:date,people:[{id:'a',name:'客服',room:'overseas-one',team:'秋菊组'},{id:'new',name:'新客服',room:'overseas-one',team:'秋菊组'}],orders:[{date,room:'overseas-one',employeeId:'a',amount:'1000.00',channel:'live'},{date,room:'overseas-one',employeeId:'a',amount:'500.00',channel:'private'},{date,room:'overseas-one',employeeId:'a',amount:'900.00',channel:'live',cancelled:true},{date,room:'unassigned',employeeId:'',amount:'100.00',channel:'live'},{date,room:'overseas-one',employeeId:'a',amount:'200.00',status:'refunded'}],fans:[{date,employeeId:'a',total:7,effective:5,invalid:null,pendingInvalid:1}],expenses:[]};
test('总业绩包含私推，跑单退款排除，房间合计一致且二线不借用一线',()=>{
 const result=build(base);assert.equal(result.performance.total,'1600.00');assert.equal(result.performance.private,'500.00');
 assert.equal(result.rooms.reduce((n,r)=>n+Number(r.total),0),1600);
 const one=result.rooms.find(r=>r.id==='overseas-one');assert.equal(one.total,'1500.00');assert.equal(one.privateShare,33.33);
 assert.equal(one.members[0].total,'1500.00');assert.equal(one.members[0].fans,7);assert.equal(one.members[0].invalid,null);
 assert.equal(one.members[1].fans,null);assert.equal(one.members[1].privateShare,null);
 const two=result.rooms.find(r=>r.id==='overseas-two');assert.equal(two.status,'pending');assert.equal(two.members.length,0);
 assert.equal(result.days.reduce((n,row)=>n+Number(row.total||0),0),Number(result.performance.total));
});
test('首页总业绩趋势包含私推，冲抵为零，未填报断点不作零',()=>{
 const data=build({...base,from:'2026-11-14',orders:[{date:'2026-11-15',amount:'500.00',channel:'private',room:'overseas-one',employeeId:'a'},{date:'2026-11-16',amount:'100.00',channel:'live',cancelled:true}]});
 assert.deepEqual(data.days.map(row=>row.total),[null,'500.00','0.00']);
 assert.ok(data.days.every(row=>row.operatingCost===null));
});
test('日常费用只计已登记范围，未录入不当0，工资不重复估算',()=>{
 const row=expense({date,category:'rent',amount:'1000',purpose:'办公室',operator:'财务'},date,'财务','e');
 const result=build({...base,expenses:[row,{...row,id:'old',date:'2026-11-15',amount:'400.00'},{...row,id:'void',amount:'200.00',voided:true}]});
 assert.equal(result.expenses.registered,'1000.00');assert.equal(result.expenses.categories.find(r=>r.key==='salary').status,'pending_payroll');assert.equal(result.expenses.categories.find(r=>r.key==='utilities').amount,null);
 assert.equal(build(base).expenses.registered,null);
 for(const patch of [{category:'salary'},{category:'ads'},{category:'goods'},{amount:'-1'},{date:'2026-02-30'},{purpose:''}])assert.throws(()=>expense({date,category:'rent',amount:'1',purpose:'租金',operator:'财务',...patch},date,'财务','e'));
});
test('口径 A 经营毛利、7 日趋势自动展开及直播间渠道毛利严格自洽',()=>{
 const result=build({
  from:date,to:date,people:base.people,
  orders:[
   {id:'o1',date,room:'overseas-one',employeeId:'a',amount:'1000.00',materialCost:'600.00',channel:'live'},
   {id:'o2',date,room:'overseas-one',employeeId:'a',amount:'500.00',materialCost:null,channel:'private'}
  ],
  fans:[{date,employeeId:'a',total:10,effective:6,invalid:null,pendingInvalid:1}],
  expenses:[expense({date,category:'rent',amount:'100.00',purpose:'房租',operator:'财务'},date,'财务','e1')],
  reimbursements:[{id:'r1',date,amount:'50.00',status:'approved',postedExpenseId:''}],
  orderExpenses:[{orderId:'o1',date,category:'shipping',amount:'20.00',room:'overseas-one',channel:'live'}],
  settlementFees:[{date,amount:'10.00',currency:'CNY',fxRate:null}],
  adSpends:[{date,spendUsd:'10.00'}],
  fxUsdRate:7.24
 });
 // 有效业绩 1500.00, 料本 600.00 (缺本价 1 单), 售后 20.00, 扣点 10.00, 投流 72.40 => 毛利 797.60
 assert.equal(result.performance.total,'1500.00');
 assert.equal(result.performance.avgOrder,'750.00');
 assert.equal(result.grossProfit.amount,'797.60');
 assert.equal(result.grossProfit.missingMaterialCostCount,1);
 assert.equal(result.grossProfit.adSpendCny,'72.40');
 // 运营成本 = 100.00 + 50.00 = 150.00; 预估净利 = 797.60 - 150.00 = 647.60
 assert.equal(result.expenses.recordedSubtotal,'150.00');
 assert.equal(result.structure.estimatedNetProfit,'647.60');
 assert.equal(result.structure.includesPayroll,false);
 // 今日选中自动返回 7 天趋势
 assert.equal(result.trend.length,7);
 assert.equal(result.trend[6].date,date);
 assert.equal(result.trend[6].operatingCost,'150.00');
 // 渠道毛利总和严格等于全局毛利
 const channelGpSum=result.channelProfits.reduce((s,c)=>s+Math.round(Number(c.grossProfit)*100),0);
 assert.equal(channelGpSum,79760);
});
test('一期环比 comparison（日/周/月/自定义）、7日 sparkline 与小组毛利率自洽',()=>{
 const teams=[{id:'t1',name:'客服一组',isActive:true},{id:'t2',name:'客服二组',isActive:true}];
 const dayResult=build({
  from:'2026-12-16',to:'2026-12-16',preset:'day',teams,selectedTeamId:'t1',
  orders:[
   {id:'curr1',date:'2026-12-16',teamId:'t1',room:'overseas-one',employeeId:'a',amount:'1000.00',materialCost:'400.00',channel:'live'},
   {id:'curr2',date:'2026-12-16',teamId:'t2',room:'overseas-one',employeeId:'a',amount:'500.00',materialCost:'200.00',channel:'live'},
   {id:'prev1',date:'2026-12-15',teamId:'t1',room:'overseas-one',employeeId:'a',amount:'800.00',materialCost:'300.00',channel:'live'}
  ],
  adSpends:[{date:'2026-12-16',spendUsd:'10.00'},{date:'2026-12-15',spendUsd:'20.00'}],
  expenses:[
   expense({date:'2026-12-16',category:'rent',amount:'100.00',purpose:'房租',operator:'财务'},'2026-12-16','财务','e1'),
   expense({date:'2026-12-15',category:'rent',amount:'80.00',purpose:'房租',operator:'财务'},'2026-12-16','财务','e2')
  ],
  reimbursements:[{id:'r1',date:'2026-12-16',amount:'50.00',status:'approved',postedExpenseId:'',teamId:'t1'}],
  fxUsdRate:7.24
 });
 assert.equal(dayResult.comparison.label,'较昨日同期');
 assert.deepEqual(dayResult.comparison.period,{from:'2026-12-15',to:'2026-12-15'});
 assert.equal(dayResult.comparison.performance,'800.00');
 assert.equal(dayResult.comparison.adSpendUsd,'20.00');
 assert.equal(dayResult.comparison.adSpendCny,'144.80');
 assert.equal(dayResult.comparison.grossProfit,'355.20');
 assert.equal(dayResult.comparison.operatingCost,'80.00');
 assert.equal(dayResult.comparison.hasPerformance,true);
 assert.equal(dayResult.comparison.hasAdSpend,true);
 assert.equal(dayResult.comparison.hasOperatingCost,true);
 assert.equal(dayResult.sparkline.length,7);
 assert.equal(dayResult.sparkline[0].date,'2026-12-10');
 assert.equal(dayResult.sparkline[6].date,'2026-12-16');
 assert.equal(dayResult.prevTrend.length,7);
 assert.equal(dayResult.prevTrend[0].date,'2026-12-03');
 assert.equal(dayResult.prevTrend[6].date,'2026-12-09');
 assert.equal(dayResult.teamBreakdown.find(t=>t.id==='t1').grossMargin,55);
 assert.equal(dayResult.teamBreakdown.find(t=>t.id==='t2').grossMargin,60);

 const custom2Day=build({
  from:'2026-12-15',to:'2026-12-16',preset:'custom',teams,
  orders:[
   {id:'c1',date:'2026-12-16',teamId:'t1',room:'overseas-one',employeeId:'a',amount:'500.00',materialCost:'200.00',channel:'live'},
   {id:'p1',date:'2026-12-13',teamId:'t1',room:'overseas-one',employeeId:'a',amount:'300.00',materialCost:'100.00',channel:'live'}
  ]
 });
 assert.equal(custom2Day.comparison.label,'较上期');
 assert.deepEqual(custom2Day.comparison.period,{from:'2026-12-13',to:'2026-12-14'});
 assert.equal(custom2Day.comparison.performance,'300.00');
 assert.equal(custom2Day.prevTrend.length,2);
 assert.equal(custom2Day.prevTrend[0].date,'2026-12-13');
 assert.equal(custom2Day.prevTrend[0].total,'300.00');
 assert.equal(custom2Day.sparkline.length,7);

 const monthClamp=build({from:'2026-03-01',to:'2026-03-31',preset:'month'});
 assert.equal(monthClamp.comparison.label,'较上月同期');
 assert.deepEqual(monthClamp.comparison.period,{from:'2026-02-01',to:'2026-02-28'});
 assert.equal(monthClamp.comparison.hasPerformance,false);
 assert.equal(monthClamp.sparkline.length,7);

 const weekComp=build({from:'2026-12-14',to:'2026-12-16',preset:'week'});
 assert.equal(weekComp.comparison.label,'较上周同期');
 assert.deepEqual(weekComp.comparison.period,{from:'2026-12-07',to:'2026-12-09'});
});
test('三期当日明细 dayDetail 返回 orders/ads/opsRecords 及单日口径一致',()=>{
 const detail=dayDetail({
  date:'2026-12-15',
  teams:[{id:'t1',name:'客服一组'},{id:'t2',name:'客服二组'}],
  orders:[
   {id:'o1',orderRef:'LZ-01',customerLabel:'甲',date:'2026-12-15',amount:'1000.00',materialCost:'400.00',channel:'live',room:'overseas-one',teamId:'t1',operatorName:'小敏'},
   {id:'o2',orderRef:'ST-02',customerLabel:'乙',date:'2026-12-15',amount:'500.00',materialCost:null,channel:'private',room:'unassigned',teamId:'t2',operatorName:'阿杰'},
   {id:'o3',orderRef:'LZ-03',customerLabel:'丙',date:'2026-12-15',amount:'300.00',materialCost:'100.00',channel:'live',room:'overseas-one',teamId:'t1',cancelled:true}
  ],
  orderExpenses:[{orderId:'o1',date:'2026-12-15',category:'shipping',amount:'50.00'}],
  adSpends:[{id:'ad1',date:'2026-12-15',platform:'Facebook',adAccountRef:'FB-01',personaName:'人设A',spendUsd:'20.00',consultCount:4,balanceUsd:'25.00'}],
  expenses:[expense({date:'2026-12-15',category:'rent',amount:'100.00',purpose:'房租',operator:'财务'},'2026-12-16','财务','e1')],
  reimbursements:[{id:'r1',date:'2026-12-15',amount:'60.00',status:'approved',postedExpenseId:'',teamId:'t1',purpose:'道具',claimant:'小敏'}],
  fxUsdRate:7.24
 });
 assert.equal(detail.version,'boss-day-detail/v1');
 assert.equal(detail.summary.orderCount,2);
 assert.equal(detail.summary.total,'1500.00');
 assert.equal(detail.summary.missingMaterialCostCount,1);
 assert.equal(detail.summary.adSpendCny,'144.80');
 assert.equal(detail.summary.operatingCost,'160.00');
 assert.equal(detail.orders.find(o=>o.id==='o1').grossProfit,'550.00');
 assert.equal(detail.orders.find(o=>o.id==='o2').missingMaterialCost,true);
 assert.equal(detail.ads[0].cplUsd,'5.00');
 assert.equal(detail.opsRecords.length,2);
 const t1Only=dayDetail({date:'2026-12-15',teams:[{id:'t1',name:'客服一组'}],orders:[{id:'o1',orderRef:'LZ-01',date:'2026-12-15',amount:'1000.00',materialCost:'400.00',teamId:'t1'},{id:'o2',orderRef:'ST-02',date:'2026-12-15',amount:'500.00',teamId:'t2'}],selectedTeamId:'t1'});
 assert.equal(t1Only.isTeamScoped,true);
 assert.equal(t1Only.summary.total,'1000.00');
});
