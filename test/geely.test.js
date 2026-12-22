const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const vm = require('node:vm');

const source = readFileSync(require.resolve('../geely.js'), 'utf8');
const userId = '1234567890123456789';
const account = {token: 'test-token', devicesn: 'test-device', userId};
const id = '2000000000000000001';
const feed = '/api/v2/topicContent/queryMy';
const like = '/api/v2/like/likeOrDisLike/risk';
const sign = '/api/v1/userSign/sign/risk';
const stats = '/api/v1/userSign/getSignMsg';
const energy = '/api/v1/growthSystem/energyBody/summary';
const ok = {code: 'success', message: 'ok'};
const fail = {code: 'fail', message: '失败'};
const page = (likeFlag, total = 1) => ({...ok, data: {total, list: [{id, likeFlag}]}});
const storage = () => ({geely_val: JSON.stringify(account)});

// 只提供 QX 接口，任何未预期请求都会留在 calls 中，禁止访问网络。
async function runQX(replies, {db = storage(), request, random = 0, time = '2026-12-31T16:01:00Z', variables} = {}) {
    const calls = [], logs = [], notifications = [];
    let active = 0, peak = 0, done = 0;
    const math = Object.create(Math);
    math.random = () => random;
    class Clock extends Date {
        static now() { return Date.parse(time); }
    }
    await new Promise(resolve => {
        const context = {
            Math: math, Date: Clock,
            console: {log: (...args) => logs.push(args.join(' '))},
            $prefs: {
                valueForKey: key => db[key],
                setValueForKey(value, key) { db[key] = value; return true; }
            },
            $notify: (...args) => notifications.push(args.join(' ')),
            $task: {fetch: async options => {
                const url = new URL(options.url);
                calls.push({url, headers: options.headers, method: options.method, logAtStart: logs.at(-1),
                    body: options.body && JSON.parse(options.body)});
                peak = Math.max(peak, ++active);
                const reply = replies.shift();
                await Promise.resolve();
                active--;
                if (reply instanceof Error) throw reply;
                return {statusCode: 200, body: JSON.stringify(reply || ok)};
            }},
            setTimeout: (fn, ms) => setTimeout(fn, ms).unref(), clearTimeout,
            $done() { done++; resolve(); }
        };
        if (variables) context.$environment = {variables};
        if (request) context.$request = request;
        vm.runInNewContext(source, context, {timeout: 1000});
    });
    assert.equal(done, 1);
    for (const value of [account.token, account.devicesn, userId, id]) {
        assert.ok(!logs.concat(notifications).join('').includes(value));
    }
    assert.ok(calls.every(c => c.url.origin === 'https://app.geely.com'));
    return {calls, paths: calls.map(c => c.url.pathname), log: logs.join('\n'), peak, notifications};
}

// 原签到用例单独覆盖关闭两项社区任务时的行为。
const run = (replies, options) => runQX(replies, {...options, variables: {publish: '0', comment: '0'}});

test('请求头采集不需要请求体，保留 19 位用户 ID 和版本号', async () => {
    const db = {};
    const headers = {deviceSN: account.devicesn, Token: account.token, GL_USER_ID: userId, AppVersion: '4.3.2'};
    const {calls, log} = await run([], {db, request: {method: 'POST', headers}});
    assert.match(log, /采集登录信息开始.*已获取 Token.*采集登录信息结束/s);
    assert.equal(calls.length, 0);
    assert.deepEqual(JSON.parse(db.geely_val), {...account, appVersion: '4.3.2'});
    const task = await run([page(false)], {db});
    assert.equal(task.calls[0].headers.appVersion, '4.3.2');
});

test('QX 在每个请求发出前打印操作，响应后记录状态和耗时，通知保留摘要', async () => {
    const db = storage();
    const {calls, log, notifications} = await run([page(true), ok, ok, ok], {db});
    assert.match(log, /签到任务开始.*第 1 条.*已点赞.*取消点赞.*重新点赞成功.*签到任务结束.*\d+ ms/s);
    const steps = ['查询我的动态', '取消点赞', '点赞', '签到', '累计签到', '能量体'];
    assert.equal(calls.length, steps.length);
    for (const [i, action] of steps.entries()) {
        assert.ok(calls[i].logAtStart?.includes(action + '开始'));
        assert.ok(log.includes(action + '返回 HTTP 200，code=success'));
    }
    assert.equal(notifications.length, 1);
    assert.doesNotMatch(notifications[0], /HTTP|ms|任务开始/);
    const repeated = await run([], {db});
    assert.match(repeated.log, /今日已签到/);
    assert.equal(repeated.calls.length, 0);
});

test('接口错误和统计超时可定位，服务端回显的账号字段被隐藏', async () => {
    const {log} = await run([page(false), {code:'fail', message:'操作失败 ' + [account.token, account.devicesn, userId, id].join(' ')}]);
    assert.match(log, /点赞返回 HTTP 200，code=fail.*操作失败/s);
    const partial = await run([page(false), ok, ok, new Error('timeout'), {...ok, data:{total: '7'}}]);
    assert.match(partial.log, /累计签到网络异常或超时/);
    assert.match(partial.log, /能量体：7/);
});

test('冷启动无外部依赖，先点赞后签到，统计并发且按北京时间跨月', async () => {
    const db = storage();
    const {calls, paths, peak, log} = await run([page(false), ok, ok,
        {...ok, data: {continuousSignDay: 7}}, {...ok, data: {total: '12.00'}}], {db});
    assert.deepEqual(paths, [feed, like, sign, stats, energy]);
    assert.deepEqual(calls[0].body, {pageSize: 20, contentType: 1, userId, pageNum: 1});
    assert.equal(calls[1].body.flag, 'false');
    assert.equal(calls[1].body.sourceId, id);
    assert.equal(calls[1].body.sourceType, 2);
    assert.deepEqual(calls[3].body, {year: '2027', month: '1'});
    assert.equal(calls[4].method, 'GET');
    assert.equal(peak, 2);
    assert.match(log, /7天/);
    assert.match(log, /能量体：12/);
    assert.deepEqual((await run([], {db})).paths, []);
    assert.equal((await run([page(false)], {db, time: '2027-01-01T16:01:00Z'})).paths[0], feed);
});

test('随机抽到最后一页，取消赞、重新赞和签到的签名逐一对照 Node 标准库', async () => {
    const {calls, paths} = await run([page(false, 41), page(true, 41), ok, ok, ok], {random: 0.9999});
    assert.deepEqual(paths, [feed, feed, like, like, sign, stats, energy]);
    assert.equal(calls[1].body.pageNum, 3);
    assert.deepEqual(calls.slice(2, 4).map(c => c.body.flag), ['true', 'false']);
    for (const {body, headers} of calls.slice(2, 5)) {
        const data = Object.keys(body).sort().map(k => k + '=' + body[k]).join('&');
        const expected = createHash('md5').update(data + "0]3K@'9MK+6Jf").digest('hex');
        assert.equal(headers['X-Data-Sign'], expected);
    }
});

test('列表或点赞失败停止，保留待补赞目标，签到失败不重复点赞', async () => {
    for (const reply of [new Error('offline'), {code:'tokenExpired'}, page(null), {...ok, data:{list:[]}}]) {
        assert.deepEqual((await run([reply])).paths, [feed]);
    }
    assert.deepEqual((await run([page(true), fail])).paths, [feed, like]);
    const db = storage();
    assert.deepEqual((await run([page(true), ok, fail], {db})).paths, [feed, like, like]);
    const retry = await run([ok, fail], {db});
    assert.deepEqual(retry.paths.slice(0, 2), [like, sign]);
    assert.equal(retry.calls[0].body.sourceId, id);
    assert.equal(retry.calls[0].body.flag, 'false');
    assert.equal((await run([ok], {db})).paths[0], sign);
});

test('旧版已赞记录可复用，统计单项超时仍展示另一项', async () => {
    const db = storage();
    db['geely_like_' + userId] = JSON.stringify({day: '2027-01-01'});
    const {paths, log} = await run([ok, new Error('timeout'), {...ok, data:{total: '5'}}], {db});
    assert.deepEqual(paths, [sign, stats, energy]);
    assert.match(log, /能量体：5/);
});

test('进入「我的」提示获取 Token，首次缺少用户 ID 时引导补齐，重复进入也提示', async () => {
    const db = {};
    const headers = {Token: account.token, deviceSN: account.devicesn};
    const mine = {method: 'GET', url: 'https://app.geely.com/my/getMyCenterCounts', headers};
    const first = await run([], {db, request: mine});
    assert.match(first.notifications.join(''), /Token.*我的动态/s);
    const request = {method: 'POST', url: 'https://api-gw-toc.geely.com' + feed, headers: {...headers, gl_user_id: userId}};
    const updated = await run([], {db, request});
    assert.match(updated.notifications.join(''), /Token/);
    const saved = db.geely_val;
    for (const req of [request, mine]) {
        const repeated = await run([], {db, request: req});
        assert.equal(repeated.notifications.length, 1);
        assert.match(repeated.notifications[0], /Token.*未变化/);
        assert.equal(db.geely_val, saved);
        assert.equal(repeated.calls.length, 0);
    }
    assert.equal(JSON.parse(saved).userId, userId);
});

test('吉利「我的」和「我的动态」重写与 00:03 定时任务使用同一 GitHub 远程脚本', () => {
    const readme = readFileSync(require.resolve('../README.md'), 'utf8');
    const config = readme.match(/```ini\r?\n[\s\S]*?```/g)?.find(block => block.includes('geely.js'));
    assert.ok(config, 'README 缺少吉利汽车配置');
    const remote = 'https://raw.githubusercontent.com/xqy0213/qx/master/geely.js';
    const rule = config.split(/\r?\n/).find(line => line.endsWith(' url script-request-header ' + remote));
    assert.ok(rule && source.includes(rule));
    const regex = new RegExp(rule.split(' ')[0]);
    assert.ok(regex.test('https://api-gw-toc.geely.com' + feed));
    assert.ok(regex.test('https://app.geely.com' + feed + '?v=2'));
    assert.ok(!regex.test('https://app.geely.com' + like));
    const mine = config.split(/\r?\n/).find(line => line.endsWith(' url script-response-body ' + remote));
    assert.ok(mine && source.includes(mine));
    const matchMine = new RegExp(mine.split(' ')[0]);
    assert.ok(matchMine.test('https://app.geely.com/my/getMyCenterCounts'));
    assert.ok(matchMine.test('https://app.geely.com/my/getActionPost?foo=1'));
    assert.ok(!matchMine.test('https://app.geely.com/my/getActionPostExtra'));
    assert.ok(!matchMine.test('https://app.geely.com' + sign));
    const task = '3 0 * * * ' + remote + ', tag=吉利汽车签到, enabled=true';
    for (const example of [config, source]) {
        assert.deepEqual(example.split(/\r?\n/).filter(line => line.includes('tag=吉利汽车签到')), [task]);
    }
    assert.match(config, /^hostname = .*api-gw-toc\.geely\.com/m);
});

test('青龙复用现有环境变量和 box.dat，成功后不重复签到', async () => {
    const calls = [], notifications = [];
    let saved = JSON.stringify({other: 'unchanged'});
    const context = {
        process: {env: {GEELY_VAL: JSON.stringify({...account, publish:false, comment:false})}},
        module: {exports: {}}, AbortSignal, console: {log() {}},
        require: name => {
            if (name === 'crypto') return require('node:crypto');
            if (name === './sendNotify') return {sendNotify: (_, message) => notifications.push(message)};
            if (name === 'fs') return {
                existsSync: () => true, readFileSync: () => saved,
                writeFileSync: (_, data) => { saved = data; }
            };
            throw Error('不应加载 ' + name);
        },
        fetch: async url => {
            const path = new URL(url).pathname;
            calls.push(path);
            return {status: 200, text: async () => JSON.stringify(path === feed ? page(false) : ok)};
        }
    };
    await vm.runInNewContext(source, {...context});
    await vm.runInNewContext(source, {...context});
    assert.deepEqual(calls, [feed, like, sign, stats, energy]);
    assert.equal(JSON.parse(saved).other, 'unchanged');
    assert.ok(!saved.includes(account.token));
    assert.equal(notifications.length, 2);
    assert.match(notifications[1], /今日已签到/);
    assert.equal(context.process.exitCode, undefined);
});

const clockApi = '/api/v1/api/close/currentTime';
const publish = '/api/v3/topicContent/create/risk';
const comment = '/api/v2/comment/publisherComment/risk';
const server = {...ok, data: String(Date.parse('2026-12-31T16:01:03Z') / 1000)};
const posted = {...ok, data:'2000000000000000002'};
const old = {id, userId, contentType:1, auditStatus:2, machineAuditStatus:1, isVisible:true,
    publishTimestamp:String(Date.parse('2026-12-31T15:59:59Z')), content:'签到'};
const history = (list, total=list.length) => ({...ok, data:{total,list}});
const signed = () => ({...storage(), ['geely_like_' + userId]:JSON.stringify({signedDay:'2027-01-01',day:'2027-01-01'})});

test('默认签到后发布用车话题并评论本人的旧动态，中文签名匹配标准库，重跑无重复请求', async () => {
    const db = storage();
    const {paths,calls,log} = await runQX([page(false),ok,ok,server,posted,history([old]),ok,ok,ok], {db});
    assert.deepEqual(paths,[feed,like,sign,clockApi,publish,feed,comment,stats,energy]);
    const post = calls[4].body, reply = calls[6].body;
    assert.equal(post.contentType,1);
    assert.match(post.content,/？/);
    assert.equal(reply.id,id);
    assert.equal(reply.type,'2');
    assert.equal(reply.parentId,'');
    assert.match(reply.content,/[一-龥]/);
    for(const {body,headers} of [calls[4],calls[6]]) {
        assert.equal(body.ts,server.data);
        const query=Object.keys(body).sort().filter(k=>body[k]!=='').map(k=>k+'='+body[k]).join('&');
        assert.equal(headers['X-Data-Sign'],createHash('md5').update(query+"0]3K@'9MK+6Jf").digest('hex'));
        assert.ok(!log.includes(body.content));
    }
    assert.deepEqual((await runQX([],{db})).paths,[]);
});

test('审核中、不可见、非本人、当天、非动态、状态缺失都不评论，能翻页找到合格记录', async () => {
    const bad = [{isVisible:false},{auditStatus:4},{auditStatus:1},{machineAuditStatus:0},
        {auditStatus:undefined},{machineAuditStatus:undefined},{isVisible:undefined},{userId:'99999'},
        {publishTimestamp:'bad'},{publishTimestamp:String(Date.parse('2026-12-31T16:00:00Z'))},
        {contentType:2}].map((p,i)=>({...old,...p,id:String(100+i)}));
    const variables = {publish:'0'};
    const none = await runQX([server,history(bad)],{db:signed(),variables});
    assert.deepEqual(none.paths,[clockApi,feed]);
    assert.match(none.log,/跳过评论/);
    const next = await runQX([server,history(bad,21),history([old],21),ok],{db:signed(),variables});
    assert.deepEqual(next.paths,[clockApi,feed,feed,comment]);
    assert.equal(next.calls[2].body.pageNum,2);
    assert.equal(next.calls[3].body.id,id);
});

test('评论随机选择合格历史动态，排除刚发布的 ID，发布和评论独立补跑', async () => {
    const db = signed();
    const first = await runQX([server,posted],{db,variables:{comment:'false'}});
    assert.deepEqual(first.paths,[clockApi,publish]);
    const list = history([old,{...old,id:'3333',content:'停车'},{...old,id:posted.data}]);
    const second = await runQX([server,list,ok],{db,random:0.99});
    assert.deepEqual(second.paths,[clockApi,feed,comment]);
    assert.equal(second.calls[2].body.id,'3333');
    assert.match(second.calls[2].body.content,/车位|停车/);
});

test('签到失败禁止发言，发布超时不重发，明确失败的评论可以单独重跑', async () => {
    assert.deepEqual((await runQX([page(false),ok,fail])).paths,[feed,like,sign]);
    const db=signed();
    const first=await runQX([server,new Error('timeout'),history([old]),fail],{db});
    assert.deepEqual(first.paths,[clockApi,publish,feed,comment]);
    assert.match(first.log,/未确认/);
    const retry=await runQX([server,history([old]),ok],{db});
    assert.deepEqual(retry.paths,[clockApi,feed,comment]);
    assert.match(retry.log,/待确认|未确认/);
});

test('服务器日期不匹配时不发言，社区接口异常不阻断签到统计', async () => {
    const result = await runQX([page(false),ok,ok,{...server,data:'1700000000'},ok,ok]);
    assert.deepEqual(result.paths,[feed,like,sign,clockApi,stats,energy]);
    assert.match(result.log,/服务器日期/);
    const db = signed();
    const retry = await runQX([server,posted,history([old]),ok],{db});
    assert.deepEqual(retry.paths,[clockApi,publish,feed,comment]);
});

test('签到接口提示今天已签到时仍能执行社区任务，评论超时后不会重复发言', async () => {
    const db = storage();
    const result = await runQX([page(false),ok,{code:'fail',message:'您已签到，请勿重复操作！'},
        server,posted,history([old]),new Error('timeout'),ok,ok],{db});
    assert.deepEqual(result.paths,[feed,like,sign,clockApi,publish,feed,comment,stats,energy]);
    assert.match(result.log,/评论动态.*未确认/);
    assert.deepEqual((await runQX([],{db})).paths,[]);
});
