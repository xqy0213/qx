const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../pttime.js'), 'utf8');
const origin = 'https://m.pttime.org';
const url = origin + '/api/attendance';
const names = ['c_secure_uid', 'c_secure_pass', 'c_secure_login', 'c_secure_ssl', 'c_secure_tracker_ssl', 'c_secure_sso', 'logged_in', 'c_lang_folder'];
const pairs = names.map(k => k + '=DEMO_' + k + '==');
const cookie = pairs.join('; ');
const dbFor = () => ({pttime_val: JSON.stringify({cookie, ua: 'QX-Test'})});
const date = ago => new Date(Date.UTC(2027, 0, 2 - ago)).toISOString().slice(0, 10);
function week(missing, cards = 6) {
    return {success: true, data: {sign_card: cards, continuous_days: 3, total_days: 20, missing: [],
        week: Array.from({length: 7}, (_, i) => ({
            date: date(i), signed: !missing.includes(i), is_today: i === 0,
            can_append: i > 0 && missing.includes(i)
        }))}};
}
async function run(replies = [], {db = dbFor(), request, response} = {}) {
    const calls = [], logs = [], notices = [];
    let done = 0;
    const context = {
        console: {log: x => logs.push(x)}, $notify: (...args) => notices.push(args.join(' ')),
        $done() { done++; },
        $prefs: {
            valueForKey: k => db[k],
            setValueForKey: (v, k) => {db[k] = v; return true;},
            removeValueForKey: k => {delete db[k];return true;}
        },
        $task: {fetch: async options => {
            calls.push(options);
            const value = replies.shift();
            if (value instanceof Error) throw value;
            return value?.statusCode ? value : {statusCode: 200, body: JSON.stringify(value)};
        }}
    };
    if (request) context.$request = request;
    if (response) context.$response = response;
    await vm.runInNewContext(code, context);
    assert.equal(done, 1);
    const output = logs.concat(notices).join('\n');
    assert.doesNotMatch(output, /DEMO_|private-body|private-error/);
    for (const call of calls) {
        assert.ok([url, url + '/sign', url + '/append'].includes(call.url));
        assert.equal(call.opts.redirection, false);
        assert.equal(call.opts['auto-cookie'], false);
        assert.equal(call.headers.Cookie, cookie);
        assert.equal(call.headers['User-Agent'], 'QX-Test');
    }
    return {calls, notices, output};
}

test('登录响应解析多条及合并 Set-Cookie，忽略删除项、Expires 逗号及其他 Cookie', async () => {
    const values = ['c_secure_uid=deleted; Max-Age=0', ...pairs.map(p => p + '; Expires=Tue, 30 Dec 2031 00:00:00 GMT; HttpOnly'), 'unrelated=private'];
    for (const set of [values, values.join(', ')]) {
        const db = {};
        const result = await run([], {db, request:{url: origin + '/api/auth/login', method:'POST', headers:{'user-agent':'QX-Test'}, body:'private-body'},
            response:{statusCode:200, headers:{'Set-Cookie':set}}});
        assert.deepEqual(JSON.parse(db.pttime_val), {cookie, ua:'QX-Test'});
        assert.equal(result.calls.length, 0);
    }
});
test('刷新签到页更新登录态，匿名请求不覆盖，其他站点不采集', async () => {
    const db = {};
    const capture = (target, value) => run([], {db, request:{url:target,method:'GET',headers:{cookie:value,'User-Agent':'QX-Test'}}});
    await capture('https://other.example/api/attendance',cookie);
    assert.equal(db.pttime_val, undefined);
    await capture(url+'?v=2',cookie+'; unrelated=private');
    await capture(url,'c_lang_folder=zh');
    assert.deepEqual(JSON.parse(db.pttime_val), {cookie, ua:'QX-Test'});
});
test('跨年七天，今日 POST 无 body，按 1 到 6 补签，最多六次', async () => {
    const missed = [0,1,2,3,4,5,6];
    const replies = Array.from({length:8}, (_,i)=>week(missed.slice(i), i ? 7-i : 6));
    const {calls, output} = await run(replies);
    assert.equal(calls[0].method,'GET');
    assert.equal(calls[1].url,url+'/sign');
    assert.equal(calls[1].method,'POST');
    assert.equal('body' in calls[1],false);
    assert.deepEqual(calls.slice(2).map(c=>c.body),missed.slice(1).map(n=>'ago='+n));
    for(const c of calls.slice(2)){
        assert.equal(c.url,url+'/append');
        assert.equal(c.method,'POST');
        assert.match(c.headers['Content-Type'],/^application\/x-www-form-urlencoded/);
    }
    assert.match(output,/补签成功.*6/);
});
test('今日已签也检查漏签，missing 空数组不妨碍判断，禁补或卡不足跳过', async () => {
    const first = week([1,2,3],1);
    first.data.week[1].can_append = false;
    const {calls,output} = await run([first,week([1,3],0)]);
    assert.deepEqual(calls.map(c=>c.body),[undefined,'ago=2']);
    assert.match(output,/补签卡/);
    assert.equal((await run([week([],3)])).calls.length,1);
    assert.equal((await run([week([3],0)])).calls.length,1);
});
test('写入响应没有周记录时重新查询，最新记录优先，不重复用卡', async () => {
    const {calls} = await run([week([0,1,2]),{success:true},week([1,2]),week([])]);
    assert.deepEqual(calls.map(c=>c.url),[url,url+'/sign',url,url+'/append']);
});
test('登录失效、HTML、网络超时和无效日期不会误签到或继续消耗卡', async () => {
    for (const entry of [{statusCode:302},{statusCode:401},{statusCode:200,body:'<html>login</html>'},new Error('private-error'),{success:false,message:'private-error'}]) {
        const result=await run([entry]);
        assert.equal(result.calls.length,1);
        assert.doesNotMatch(result.output,/签到成功/);
    }
    assert.equal((await run([],{db:{}})).calls.length,0);
    const invalid=week([1,2]);invalid.data.week[1].date=date(8);
    assert.equal((await run([invalid])).calls.length,1);
    assert.equal((await run([week([1,2]),week([1,2])])).calls.length,2);
    assert.equal((await run([week([0,1]),{success:false,message:'private-error'}])).calls.length,2);
});
test('QX 任务与 MITM 配置匹配远程脚本，不拦截签到与补签写请求', () => {
    const readme = fs.readFileSync(require.resolve('../README.md'), 'utf8');
    const config = readme.match(/```ini\r?\n[\s\S]*?```/g)?.find(block => block.includes('pttime.js'));
    assert.ok(config, 'README 缺少 PTTime 配置');
    const lines = config.split(/\r?\n/).filter(line=>line.includes('https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js'));
    assert.equal(lines.length, 3);
    for(const line of lines) assert.ok(code.includes(line));
    const rules = lines.filter(line=>line.includes(' url ')).map(line=>new RegExp(line.split(' ')[0]));
    assert.equal(rules.length,2);
    const matches = path=>rules.some(r=>r.test(origin + '/api/' + path));
    for(const path of ['auth/login','auth/me','attendance?v=2']) assert.ok(matches(path));
    for(const path of ['attendance/sign','attendance/append','auth/logout']) assert.ok(!matches(path));
    assert.match(config,/^hostname = .*m\.pttime\.org/m);
});
