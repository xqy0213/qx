const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(require.resolve('../qidian.js'), 'utf8');
const origin = 'https://h5.if.qidian.com';
const base = origin + '/argus/api/v3/checkin/';
const statusUrl = base + 'getcurrentweekcheckininfo';
const submitUrl = base + 'checkin';
const pageUrl = origin + '/argus/api/v2/video/adv/mainPage';
const rewardUrl = 'https://magev6.if.qidian.com/argus/api/v1/video/adv/finishWatch';
const ua = 'QDReaderiOS/TEST_PRIVATE';
const cookie = 'cmfuToken=TEST_PRIVATE==; ywguid=12345; ywkey=TEST_PRIVATE';
const request = {url:statusUrl, method:'GET', headers:{coOkie:cookie + '; other=ignored', 'user-AGENT':ua, SDKSign:'temporary'}};
const account = () => ({qidian_val:JSON.stringify({cookie,ua})});
const ok = {Result:0, Message:'', Data:{}};
function week(signed, date = 20261222) {
    return {...ok, Data:{UserId:12345, HasCheckIn:signed ? 1 : 0, CheckInInfoOfCurrentWeek:[
        {IsToday:0, CheckInDate:20261221, CheckInStatus:2},
        {IsToday:1, CheckInDate:date, CheckInStatus:signed ? 1 : 0,
            Rewards:[{RewardName:'章节卡碎片',Count:2,RewardSimpleName:'2碎片'}]},
        {IsToday:0, CheckInDate:20261223, CheckInStatus:0}
    ]}};
}
const day = Date.parse('2026-12-22T03:30:00Z');
function page(count=4, time=day) {
    return {...ok,Data:{Guid:'12345', VideoRewardTab:{CurrentTime:time},
        DailyBenefitModule:{Count:46,Process:count,TaskList:Array.from({length:9},(_,i)=>({
            IsFinished:Number(i<count), IsReceived:0, Desc:'惊喜礼包',RewardDesc:'2点币'
        }))},
        UserRewardModule:{RewardCount:'18',ScoreCount:'15',AvailableCount:'12'}}};
}
const reward = (...names)=>({...ok,Data:{RewardList:names.map(Desc=>({Desc}))}});
const observe = (db,response,time=day,headers=request.headers)=>run([],{
    db,req:{method:'POST',url:rewardUrl,headers},response,time
});
const refresh = (db,response)=>run([],{db,req:{...request,url:pageUrl},response});
const clickUrl = 'https://path.book.qq.com/qreport?guid=12345&action=click&pageid=newrewardpage&p5=daily&p6=video';
const adUrl = 'https://ii.gdt.qq.com/gdt_inner_view?ext=m.qidian.QDReaderAppStore';
const click = (db,time=day,url=clickUrl)=>run([],{db,time,req:{method:'POST',url},response:'OK'});
const ad = (db,time=day,ret=102006,url=adUrl)=>run([],{db,time,req:{method:'GET',url},
    response:{ret:0,data:{slot:ret ? {ret} : {ret:0,list:[{}]}}}});
function withExtra(count=9,process=0,received=0) {
    const response=page(count);
    for(const task of response.Data.DailyBenefitModule.TaskList) task.TaskRawId='daily';
    response.Data.VideoRewardTab.TaskList=[
        {TaskRawId:'extra',Title:'完成3个广告任务得奖励',Desc:'+10点章节卡',Process:process,Total:3,IsFinished:0,IsReceived:received},
        {TaskRawId:'outfit',Title:'做任务得白泽宇航员装扮',Process:0,Total:1,IsFinished:0,IsReceived:0}
    ];
    return response;
}
async function run(replies, {db=account(), req, response=week(true),time=day,variables}={}) {
    const calls=[], logs=[], notices=[],links=[];
    let done=0;
    const context = {
        console:{log:line=>logs.push(line)},
        Date:class extends Date {static now(){return time;}},
        $notify:(title,subtitle,message,opts)=>{
            notices.push([title,subtitle,message].join(' '));
            links.push(opts?.['open-url']);
        },
        $done:value=>{assert.deepEqual(Object.keys(value),[]);done++;},
        $prefs:{
            valueForKey:key=>db[key],
            setValueForKey(value,key) {db[key]=value;return true;}
        },
        $task:{fetch:async options=>{
            calls.push(options);
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return reply?.statusCode ? reply : {statusCode:200,body:JSON.stringify(reply)};
        }}
    };
    if (variables) context.$environment={variables};
    if (req) {
        context.$request=req;
        context.$response={statusCode:200,body:JSON.stringify(response),headers:{Date:new Date(time).toUTCString()}};
    }
    await vm.runInNewContext(script,context);
    if (req) assert.equal(calls.length,0);
    assert.equal(done,1);
    const output=logs.concat(notices).join('\n');
    assert.doesNotMatch(output,/TEST_PRIVATE|12345|temporary|private-error/);
    for(const c of calls) {
        assert.ok([statusUrl,submitUrl,pageUrl].includes(c.url));
        if(c.url===pageUrl) assert.equal(c.method,'GET');
        assert.equal(c.opts.redirection,false);
        assert.equal(c.opts['auto-cookie'],false);
        assert.equal(c.headers.Cookie,JSON.parse(db.qidian_val).cookie);
        assert.equal(c.headers['User-Agent'],ua);
        if (c.headers.SDKSign) assert.equal(c.headers.tstamp, 'TEST_TIME');
    }
    return {calls,output,notice:notices.join('\n'),links};
}

test('起点只从福利中心成功返回的登录会话采集，失败不覆盖，不混用残缺的上下文',async()=>{
    const db={};
    await run([],{db,req:{...request,url:'https://other.example/'}});
    assert.equal(db.qidian_val,undefined);
    const result=await run([],{db,req:request});
    assert.equal(result.calls.length,0);
    assert.deepEqual(JSON.parse(db.qidian_val),{cookie,ua});
    await run([],{db,req:{...request,headers:{cookie:'other=1'}},response:{Result:-1}});
    assert.deepEqual(JSON.parse(db.qidian_val),{cookie,ua});
    assert.equal((await run([],{db:{}})).calls.length,0);
});

test('同账号刷新动态 Cookie 和不含 ibex 的请求头时静默更新，切换账号才再次提示',async()=>{
    const db={};
    const capture=(guid,n)=>run([],{db,req:{...request,headers:{...request.headers,
        coOkie:cookie.replace('12345',guid)+'; QDH='+n, helios:'1', borgus:'TEST_PRIVATE', tstamp:'TEST_TIME'
    }}});
    assert.match((await capture('12345',1)).notice,/已更新登录信息/);
    assert.equal((await capture('12345',2)).notice,'');
    const saved=JSON.parse(db.qidian_val);
    assert.match(saved.cookie,/QDH=2/);
    assert.equal(saved.app.SDKSign,'temporary');
    assert.equal(saved.app.ibex,undefined);
    assert.match((await capture('23456',3)).notice,/已更新登录信息/);
});

test('同一会话的 App 请求头成组保存，签到与复查都限定到起点原域名',async()=>{
    const db = {};
    const app = {helios:'1', ibex:'TEST_PRIVATE', borgus:'TEST_PRIVATE', SDKSign:'temporary', tstamp:'TEST_TIME'};
    await run([],{db,req:{...request,headers:{...request.headers,...app,Authorization:'ignored'}}});
    const {calls} = await run([week(false),ok,week(true),page()],{db});
    assert.equal(calls.length,4);
    for(const call of calls) {
        for (const [name,value] of Object.entries(app)) assert.equal(call.headers[name],value);
        assert.equal(call.headers.Authorization,undefined);
    }
    assert.equal(calls[1].headers['Content-Type'],'application/x-www-form-urlencoded');
    assert.equal(calls[1].headers.Origin,origin);
    assert.equal(calls[1].body,'');
});

test('起点已签到只查询，显示今日奖励，不补签昨天',async()=>{
    const {calls,notice}=await run([week(true),page()]);
    assert.deepEqual(calls.map(c=>c.url),[statusUrl,pageUrl]);
    assert.match(notice,/已签到/);
    assert.match(notice,/章节卡碎片.*2/);
});

test('起点未签到仅提交一次，查询确认后再通知',async()=>{
    const {calls,notice}=await run([week(false),ok,week(true),page()]);
    assert.deepEqual(calls.map(c=>[c.method,c.url]),[['GET',statusUrl],['POST',submitUrl],['GET',statusUrl],['GET',pageUrl]]);
    assert.match(notice,/签到成功/);
    assert.ok(!calls[1].body);
});

test('状态不一致、登录失效、跳转和客户端验证时停止且不输出原始响应',async()=>{
    const conflict=week(false);
    conflict.Data.CheckInInfoOfCurrentWeek[1].CheckInStatus=1;
    for(const reply of [conflict,{Result:-1,Message:'private-error'}, {statusCode:302},
        {statusCode:401}, {statusCode:200,body:'<html>private-error</html>'},new Error('private-error'),
        {...ok,Data:{RiskConf:{BanId:5}}}]) {
        const {calls,notice}=await run([reply]);
        assert.equal(calls.length,1);
        assert.ok(notice);
        assert.doesNotMatch(notice,/签到成功/);
    }
});

test('提交后未签、验证、跨天或网络异常不误报，不重发',async()=>{
    for (const replies of [[ok,week(false)],[ok,week(true,20261223)],[new Error('private-error')],
        [{...ok,Data:{RiskConf:{BanId:1}}}], [{Result:-91002,Message:'private-error'}]]) {
        const {calls,notice}=await run([week(false),...replies]);
        assert.equal(calls.filter(c=>c.method==='POST').length,1);
        assert.ok(notice);
        assert.doesNotMatch(notice,/签到成功/);
    }
});

test('福利按实际任务列表统计，区分可用积分与本周积分，未捕获的奖励不猜测',async()=>{
    const {notice}=await run([week(true),page()]);
    for(const part of ['激励任务：4/9','剩余任务：5 个','本周收益：18','本周积分收益：15','可用积分：12']) {
        assert.ok(notice.includes(part),notice);
    }
    assert.doesNotMatch(notice,/46|惊喜礼包|2点币|积分 \+15/);
    assert.match((await run([week(true),page(9)])).notice,/全部完成/);
});

test('只观察成功结算，刷新后合并签到与今日奖励，重复响应和刷新不重复计数或通知',async()=>{
    const db={};
    await run([],{db,req:request});
    await refresh(db,page(0));
    for(const [index,name] of ['10-3点订阅券','+5积分','10点章节卡','+10积分'].entries()) {
        const event=()=>observe(db,reward(name),day+index*20000);
        assert.equal((await event()).calls.length,0);
        await event();
        const {notice,calls}=await refresh(db,page(index+1));
        assert.equal(calls.length,0);
        assert.ok(notice.includes(name.startsWith('+')?'积分 +':name),notice);
        assert.match(notice,/章节卡碎片 × 2/);
        assert.equal((await refresh(db,page(index+1))).notice,'');
    }
    const {notice}=await run([week(true),page()],{db});
    assert.match(notice,/10-3点订阅券 × 1/);
    assert.match(notice,/10点章节卡 × 1/);
    assert.match(notice,/积分 \+15\b/);
    assert.doesNotMatch(db.qidian_welfare,/TEST_PRIVATE/);
});

test('不同结算可获同名奖励，忽略失败及未知账号，跨天和换账号不串奖励',async()=>{
    const db=account();
    await observe(db,{...reward('未到账'),Result:-1});
    await observe(db,reward('未到账'),day,{});
    await observe(db,reward('月票','+5积分'));
    await observe(db,reward('月票'),day+20000);
    const {notice}=await run([week(true),page()],{db});
    assert.doesNotMatch(notice,/未到账/);
    assert.match(notice,/月票 × 2/);
    const other=page();
    other.Data.Guid='23456';
    const changed={qidian_val:JSON.stringify({cookie:cookie.replace('12345','23456'),ua}),qidian_welfare:db.qidian_welfare};
    assert.doesNotMatch((await run([week(true),other],{db:changed})).notice,/月票/);
    assert.doesNotMatch((await run([week(true,20261223),page(1,day+86400000)],{db})).notice,/月票/);
});

test('福利查询失败或数据不一致仍保留签到结果，不重试或报告错误进度',async()=>{
    const bad=page();
    bad.Data.DailyBenefitModule.TaskList[0].IsFinished=null;
    const other=page();
    other.Data.Guid='23456';
    for(const reply of [new Error('private-error'),{Result:-1},other,bad,page(1,day+86400000)]) {
        const {notice,calls}=await run([week(true),reply]);
        assert.equal(calls.length,2);
        assert.match(notice,/已签到/);
        assert.match(notice,/福利.*(失败|异常|不一致)/);
        assert.doesNotMatch(notice,/激励任务：\d/);
    }
});

test('额外任务单独跟踪，多次累计中空奖励不算到账，领取后不依赖 IsFinished',async()=>{
    const db=account();
    await refresh(db,withExtra());
    await observe(db,reward());
    const partial=(await refresh(db,withExtra(9,1))).notice;
    assert.match(partial,/完成3个广告任务得奖励.*1\/3/);
    assert.doesNotMatch(partial,/10点章节卡|全部完成/);
    assert.equal((await refresh(db,withExtra(9,1))).notice,'');
    assert.match((await refresh(db,withExtra(9,3))).notice,/3\/3.*待领取/);
    await observe(db,reward('10点章节卡'),day+30000);
    const claimed=(await refresh(db,withExtra(9,3,1))).notice;
    assert.match(claimed,/3\/3.*已领取/);
    assert.match(claimed,/额外任务剩余：1 个/);
    assert.match(claimed,/10点章节卡 × 1/);
    assert.doesNotMatch(claimed,/全部完成/);
    const broken=withExtra(9,3,1);
    broken.Data.VideoRewardTab.TaskList[0].Process=null;
    const summary=(await run([week(true),broken],{db})).notice;
    assert.match(summary,/激励任务：9\/9/);
    assert.match(summary,/额外任务.*未获取/);
});

test('实际奖励按数量、积分和点币汇总，保留券面额，兼容原有记录',async()=>{
    const db=account();
    db.qidian_welfare=JSON.stringify({date:'20261222',guid:'12345',events:[{id:'old',names:['10点章节卡','+5积分']}]});
    await observe(db,reward('10点章节卡 ×2','+2点币','+10积分','满10点-3点订阅券'));
    await observe(db,reward('+3点币','10点章节卡'));
    const {notice}=await run([week(true),page(9)],{db});
    assert.match(notice,/10点章节卡 × 4/);
    assert.match(notice,/满10点-3点订阅券 × 1/);
    assert.match(notice,/点币 \+5/);
    assert.match(notice,/积分 \+15/);
    assert.match(notice,/今日记录的奖励（3 笔）/);
    assert.doesNotMatch(notice,/疑似直领|广告匹配/);
});

test('可选监听只关联本账号的福利点击和起点广告响应，重复未匹配及结算只记一次',async()=>{
    const db=account();
    await refresh(db,withExtra(7));
    assert.match((await click(db)).output,/每日激励/);
    await ad(db);
    await ad(db);
    await observe(db,reward('+2点币'),day+1000);
    await observe(db,reward('+2点币'),day+1000);
    const {notice}=await refresh(db,withExtra(8));
    assert.match(notice,/疑似直领 1 次/);
    await click(db,day+10000);
    await ad(db,day+11000,0);
    await observe(db,reward('10点章节卡 ×2'),day+26000);
    const final=(await refresh(db,withExtra(9))).notice;
    assert.match(final,/广告匹配 1 次/);
    assert.match(final,/疑似直领 1 次/);
    assert.match((await click(db,day+30000,clickUrl.replace('daily','extra'))).output,/完成3个广告任务得奖励/);
    assert.doesNotMatch(db.qidian_welfare,/https:|qreport|gdt_inner_view|QDReaderAppStore|TEST_PRIVATE/);
});

test('缺失事件、其他页面或账号、非起点广告、过期和匹配结果冲突均不推断直领',async()=>{
    for(const [url,scenario] of [[null], [clickUrl.replace('12345','54321')], [clickUrl.replace('click','impression')],
        [clickUrl.replace('daily','other')], [clickUrl,'late'],[clickUrl,'other'],[clickUrl,'mixed'],[clickUrl,'empty']]) {
        const db=account();
        await refresh(db,withExtra(7));
        if(url) await click(db,day,url);
        if(scenario==='mixed') await ad(db,day,0);
        await ad(db,day,102006,scenario==='other'?adUrl.replace('QDReaderAppStore','other'):adUrl);
        if(scenario==='empty') await observe(db,reward());
        await observe(db,reward('+2点币'),day+(scenario==='late'?60000:1000));
        const {notice}=await refresh(db,withExtra(8));
        assert.doesNotMatch(notice,/疑似直领/);
        assert.match(notice,/点币 \+2/);
    }
});

test('iPhone 提醒只查福利，预告与到账分开，同日不重复，通知不携带登录参数',async()=>{
    const db=account(),variables={mode:'remind'};
    const response=withExtra(7,3);
    response.Data.DailyBenefitModule.TaskList[8].Desc='10点章节卡 ×2';
    const first=await run([response],{db,variables});
    assert.deepEqual(first.calls.map(c=>[c.method,c.url]),[['GET',pageUrl]]);
    assert.match(first.notice,/每日.*7\/9/);
    assert.match(first.notice,/奖励预告/);
    assert.match(first.notice,/第8项.*惊喜礼包/);
    assert.match(first.notice,/第9项.*10点章节卡 ×2/);
    assert.match(first.notice,/待领取/);
    assert.doesNotMatch(first.notice,/2点币|已签到|今日记录的奖励/);
    assert.deepEqual(first.links,['QDReader://h5.if.qidian.com/new/welfareCenter/?_viewmode=0&_smode=1']);
    assert.equal(JSON.parse(db.qidian_welfare).events.length,0);
    assert.equal((await run([response],{db,variables})).notice,'');
    const next=await run([page(1,day+86400000)],{db,variables:{...variables,open:'shortcut'},time:day+86400000});
    assert.equal(decodeURIComponent(next.links[0]),'shortcuts://run-shortcut?name=打开起点福利');
});

test('已完成任务静默，额外任务仍有进度时提醒，账号或日期异常不发送旧进度',async()=>{
    const variables={mode:'remind'};
    const complete=withExtra(9,3,1);
    complete.Data.VideoRewardTab.TaskList.pop();
    assert.equal((await run([complete],{variables})).notice,'');
    assert.equal((await run([page(9)],{variables})).notice,'');
    const extra=await run([withExtra(9,1)],{variables});
    assert.match(extra.notice,/1\/3/);
    assert.match(extra.notice,/10点章节卡/);
    assert.doesNotMatch(extra.notice,/已领取/);
    const wrong=withExtra(1);
    wrong.Data.Guid='23456';
    for(const response of [wrong,page(4,day-86400000)]) {
        assert.doesNotMatch((await run([response],{variables})).notice,/奖励预告|4\/9|1\/9/);
    }
    assert.equal((await run([week(false)],{variables:{mode:'typo'}})).calls.length,0);
});

test('复查只对近期未刷新结算发起一次 GET，刷新过、无任务、跨天和过期均不请求',async()=>{
    const db=account(),variables={mode:'review'};
    const review=(time=day+120000)=>run([withExtra(8)],{db,variables,time});
    assert.equal((await review()).calls.length,0);
    await refresh(db,withExtra(7));
    await observe(db,reward('+2点币'));
    const checked=await review();
    assert.deepEqual(checked.calls.map(c=>[c.method,c.url]),[['GET',pageUrl]]);
    assert.match(checked.notice,/点币 \+2/);
    assert.match(checked.notice,/8\/9/);
    assert.equal((await review()).calls.length,0);
    await observe(db,reward('10点章节卡'),day+240000);
    await refresh(db,withExtra(9));
    assert.equal((await review(day+300000)).calls.length,0);
    await observe(db,reward(),day+310000);
    assert.equal((await review(day+360000)).calls.length,1);
    await observe(db,reward(),day+400000);
    assert.equal((await review(day+2000000)).calls.length,0);
    assert.equal((await review(day+86400000)).calls.length,0);
});

test('复查失败后保留奖励，等待 App 刷新，不循环重试或反复弹窗',async()=>{
    const db=account(),options={db,variables:{mode:'review'},time:day+30000};
    await observe(db,reward('月票'));
    const fail=await run([new Error('private-error')],options);
    assert.equal(fail.calls.length,1);
    assert.equal(fail.notice,'');
    assert.equal((await run([],options)).calls.length,0);
    assert.match((await refresh(db,page(2))).notice,/月票 × 1/);
});

test('README 与起点脚本配置一致，包含可选诊断，不拦截签到',()=>{
    const readme=fs.readFileSync(require.resolve('../README.md'),'utf8');
    const config=readme.match(/```ini\r?\n[\s\S]*?```/g)?.find(block=>block.includes('qidian.js'));
    assert.ok(config);
    const rules=config.split(/\r?\n/).filter(line=>line.includes('qidian.js'));
    assert.equal(rules.length,8);
    assert.ok(rules.every(rule=>script.includes(rule)));
    const regex=new RegExp(rules[0].split(' ')[0]);
    assert.ok(regex.test(statusUrl));
    assert.ok(regex.test(statusUrl+'?v=1'));
    assert.ok(!regex.test(submitUrl));
    assert.ok(!regex.test(statusUrl.replace('h5.if.qidian.com','example.com')));
    assert.ok(new RegExp(rules[1].split(' ')[0]).test(pageUrl));
    assert.ok(new RegExp(rules[2].split(' ')[0]).test(rewardUrl));
    assert.ok(new RegExp(rules[3].split(' ')[0]).test(clickUrl));
    assert.ok(new RegExp(rules[4].split(' ')[0]).test(adUrl));
    assert.match(rules[5],/^13 0 \* \* \* .*qidian\.js, tag=起点读书每日福利, enabled=true$/);
    assert.match(rules[6],/^0 20 .*qidian\.js#mode=remind,/);
    assert.match(rules[7],/^0,5,10,15,20,25,30,35,40,45,50,55 .*qidian\.js#mode=review,/);
    assert.match(config,/^hostname = h5\.if\.qidian\.com, magev6\.if\.qidian\.com, path\.book\.qq\.com, ii\.gdt\.qq\.com\r?$/m);
});
