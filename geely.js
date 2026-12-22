/*
吉利汽车签到 · Quantumult X / Node.js 18+
QX 重写和定时任务都从 GitHub 加载，无需下载本地副本。合并配置时保留其他 hostname。
启用重写后进入吉利汽车「我的」，若提示缺少用户 ID，再刷新「我的动态」。
青龙环境变量 geely_val={"token":"登录令牌","devicesn":"设备号","userId":"字符串ID","appVersion":"4.0.0"}
版本号可选，QX 从请求头自动更新。每天按北京时间记录进度。

[rewrite_local]
^https?:\/\/app\.geely\.com\/my\/(?:getMyCenterCounts|getActionPost)(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/geely.js
^https:\/\/(?:api-gw-toc|app)\.geely\.com\/api\/v2\/topicContent\/queryMy(?:\?.*)?$ url script-request-header https://raw.githubusercontent.com/xqy0213/qx/master/geely.js

[task_local]
3 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/geely.js, tag=吉利汽车签到, enabled=true

[mitm]
hostname = app.geely.com, api-gw-toc.geely.com
*/
const title = '吉利汽车签到';
const accountKey = 'geely_val';
const isQX = typeof $prefs !== 'undefined';
const isNode = !isQX && typeof module !== 'undefined' && !!module.exports;
const messages = [];
const startedAt = Date.now();
const privateValues = [];

// 只记录业务节点，不输出请求头、请求体或原始响应。接口提示也可能回显账号信息。
function log(message, includeInNotice = false) {
    let text = String(message);
    for (const value of privateValues) {
        if (value) text = text.split(String(value)).join('[隐藏]');
    }
    text = text.replace(/\d{15,}/g, '[隐藏]').replace(/[\r\n]+/g, ' ').slice(0, 240);
    console.log(`[${title} +${Date.now() - startedAt} ms] ${text}`);
    if (includeInNotice) messages.push(text);
}

function report(message) {
    log(message, true);
}

function read(key) {
    let value;
    if (isQX) value = $prefs.valueForKey(key);
    else if (isNode) {
        if (key === accountKey) value = process.env.geely_val || process.env.GEELY_VAL;
        if (!value) value = box()[key];
    } else value = $persistentStore.read(key);
    try { return JSON.parse(value) || {}; } catch { return {}; }
}

function box() {
    const fs = require('fs');
    return fs.existsSync('box.dat') ? JSON.parse(fs.readFileSync('box.dat', 'utf8')) : {};
}

function save(key, data) {
    const value = JSON.stringify(data);
    try {
        if (isQX) return $prefs.setValueForKey(value, key) !== false;
        if (!isNode) return $persistentStore.write(value, key) !== false;
        const store = box();
        store[key] = value;
        require('fs').writeFileSync('box.dat', JSON.stringify(store), {mode: 0o600});
        return true;
    } catch { return false; }
}

function capture() {
    if ($request.method === 'OPTIONS') return log('跳过 OPTIONS 请求');
    log(/\/my\//.test($request.url || '') ? '命中「我的」重写' : '命中「我的动态」重写');
    const headers = {};
    for (const name of Object.keys($request.headers || {})) {
        headers[name.toLowerCase()] = $request.headers[name];
    }
    const {token, devicesn} = headers;
    if (!token || !devicesn) throw new Error('未获取到登录信息，请重新登录');
    const prev = read(accountKey);
    const same = prev.token === token && prev.devicesn === devicesn;
    const userId = headers.gl_user_id || (same ? prev.userId : undefined);
    const appVersion = headers.appversion || headers.gl_app_version || (same ? prev.appVersion : undefined);
    const unchanged = same && userId === prev.userId && appVersion === prev.appVersion;
    if (!unchanged && !save(accountKey, {token, devicesn, userId, appVersion})) {
        throw new Error('登录信息保存失败');
    }
    // 每次命中都反馈采集结果，避免重复写入或在通知中显示实际凭据。
    report(unchanged ? '已获取 Token，登录信息未变化' : '已获取 Token，登录信息已保存');
    if (typeof userId !== 'string' || !/^\d+$/.test(userId)) {
        report('缺少用户 ID，请打开「我的动态」下拉刷新一次');
    }
}

// QX 直接使用内置网络接口和超时。Node 使用原生 fetch，无需安装依赖。
async function request(options, action) {
    const start = Date.now();
    log(action + '开始 ' + options.method);
    let response;
    try {
        if (isQX) response = await $task.fetch(options);
        else if (isNode) {
            const {url, ...init} = options;
            const res = await fetch(url, {...init, signal: AbortSignal.timeout(10000), redirect: 'error'});
            response = {statusCode: res.status, body: await res.text()};
        } else {
            response = await new Promise((resolve, reject) => {
                $httpClient[options.method.toLowerCase()](options, (err, res, body) =>
                    err ? reject(err) : resolve({statusCode: res.status, body}));
            });
        }
    } catch { throw new Error(`${action}网络异常或超时，耗时 ${Date.now() - start} ms`); }
    const status = `${action}返回 HTTP ${response.statusCode}，`;
    const elapsed = `耗时 ${Date.now() - start} ms`;
    if (response.statusCode >= 400) throw new Error(status + elapsed);
    try {
        const result = JSON.parse(response.body);
        if (result?.code != null) {
            log(`${status}code=${result.code}，${elapsed}`);
            return result;
        }
    } catch {}
    throw new Error(status + '响应格式异常，' + elapsed);
}

function createApi({token, devicesn, appVersion = '4.0.0'}) {
    const headers = {
        token, deviceSN: devicesn, appVersion, platform: 'iOS',
        'User-Agent': `GLMainProject/${appVersion} (iPhone; iOS 17.6.1; Scale/2.00)`
    };
    const security = JSON.stringify({appVersion, deviceUUID: devicesn, geelyDeviceId: devicesn});

    function call(action, path, data, extra) {
        const options = {url: 'https://app.geely.com' + path, method: 'GET', headers: {...headers, ...extra}};
        if (data) {
            options.method = 'POST';
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(data);
        }
        return request(options, action);
    }

    function signed(action, path, params) {
        const data = {...params, cId: 'BLqo2nmmoPgGuJtFDWlUjRI2b1b', ts: String(Math.floor(Date.now() / 1000))};
        const query = Object.keys(data).sort().map(k => k + '=' + data[k]).join('&');
        const input = query + "0]3K@'9MK+6Jf";
        const sign = isNode ? require('crypto').createHash('md5').update(input).digest('hex') : md5Ascii(input);
        return call(action, path, data, {'X-Data-Sign': sign, sweet_security_info: security});
    }
    return {call, signed};
}

function requireSuccess(result, action) {
    if (result.code !== 'success') throw new Error(action + '失败：' + (result.message || result.code));
}

async function randomPost(api, userId) {
    const pageSize = 20;
    async function queryPage(pageNum) {
        const result = await api.call('查询我的动态', '/api/v2/topicContent/queryMy',
            {pageSize, contentType: 1, userId, pageNum});
        requireSuccess(result, '查询我的动态');
        log(`动态第 ${pageNum} 页，共 ${result.data?.total ?? '未知'} 条，本页 ${result.data?.list?.length ?? 0} 条`);
        return result.data;
    }
    const first = await queryPage(1);
    if (!first?.list?.length) throw new Error('我的动态为空，本次未签到');
    // 从全部动态均匀抽取，目标不在第一页时才追加一次查询。
    const index = Math.floor(Math.random() * (Number(first.total) || first.list.length));
    const page = index < pageSize ? first : await queryPage(Math.floor(index / pageSize) + 1);
    const post = page?.list?.[index % pageSize];
    if (typeof post?.id !== 'string' || !/^\d+$/.test(post.id) || typeof post.likeFlag !== 'boolean') {
        throw new Error('无法确认动态 ID 或点赞状态，本次未签到');
    }
    log(`随机选中第 ${index + 1} 条动态，${post.likeFlag ? '已点赞，先取消再点赞' : '未点赞'}`);
    return post;
}

async function likeBeforeSign(api, userId, key, state, today) {
    if (state.day === today) {
        report('点赞：今日已完成');
        return;
    }
    const pending = state.pendingDay === today && typeof state.pending === 'string' && /^\d+$/.test(state.pending);
    if (pending) log('发现待补赞记录，跳过抽取和取消，直接补赞');
    const post = pending ? {id: state.pending, likeFlag: false} : await randomPost(api, userId);
    privateValues.push(post.id);
    // flag 是点击前的状态，必须是字符串。取消和重新点赞严格串行。
    async function changeLike(liked) {
        const action = liked ? '取消点赞' : '点赞';
        const result = await api.signed(action, '/api/v2/like/likeOrDisLike/risk',
            {sourceId: post.id, sourceType: 2, flag: String(liked)});
        requireSuccess(result, action);
    }
    if (post.likeFlag) {
        await changeLike(true);
        if (!save(key, {pending: post.id, pendingDay: today})) report('无法记录待补赞的动态');
    }
    await changeLike(false);
    if (!save(key, {day: today})) report('无法保存点赞记录');
    report(post.likeFlag || pending ? '重新点赞成功' : '点赞成功');
}

async function main() {
    const account = read(accountKey);
    privateValues.push(account.token, account.devicesn, account.userId);
    if (!account.token || !account.devicesn) throw new Error('请重新获取登录信息');
    const {userId} = account;
    if (typeof userId !== 'string' || !/^\d+$/.test(userId)) {
        throw new Error('缺少字符串 userId，请启用重写并刷新「我的动态」，青龙请补充 geely_val');
    }

    const date = new Date(Date.now() + 8 * 3600000);
    const today = date.toISOString().slice(0, 10);
    log(`登录信息完整，北京日期 ${today}，App 版本 ${account.appVersion || '4.0.0'}`);
    const key = 'geely_like_' + userId;
    const state = read(key);
    if (state.signedDay === today) {
        report('今日已签到，无需重复操作');
        return;
    }
    const api = createApi(account);
    await likeBeforeSign(api, userId, key, state, today);
    const result = await api.signed('签到', '/api/v1/userSign/sign/risk');
    report('签到：' + (result.message || result.code));
    if (result.code !== 'success' && !/^(您|您今日|今日|今天)?已签到/.test(result.message || '')) return;
    if (!save(key, {day: today, signedDay: today})) report('无法保存签到记录');

    // 两项统计互不依赖，单项超时不影响另一项或签到结果。
    function statError(error) {
        log(error.message);
        return null;
    }
    const [days, energy] = await Promise.all([
        api.call('累计签到', '/api/v1/userSign/getSignMsg', {
            year: String(date.getUTCFullYear()), month: String(date.getUTCMonth() + 1)
        }, {'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/ios/geelyApp'}).catch(statError),
        api.call('能量体', '/api/v1/growthSystem/energyBody/summary').catch(statError)
    ]);
    if (days?.code === 'success' && days.data?.continuousSignDay != null) report('累计签到：' + days.data.continuousSignDay + '天');
    if (energy?.code === 'success' && energy.data?.total != null) report('能量体：' + Number(energy.data.total));
}

// 仅处理上述协议的 ASCII 字段。按 MD5 标准分块，免下载和执行外部脚本。
function md5Ascii(input) {
    const words = new Uint32Array(Math.ceil((input.length + 9) / 64) * 16);
    for (let i = 0; i < input.length; i++) words[i >> 2] |= input.charCodeAt(i) << ((i % 4) * 8);
    words[input.length >> 2] |= 0x80 << ((input.length % 4) * 8);
    words[words.length - 2] = input.length * 8;
    const shifts = [7,12,17,22, 5,9,14,20, 4,11,16,23, 6,10,15,21];
    let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476;
    for (let offset = 0; offset < words.length; offset += 16) {
        let a = h0, b = h1, c = h2, d = h3;
        for (let i = 0; i < 64; i++) {
            let f, g;
            if (i < 16) { f = (b & c) | (~b & d); g = i; }
            else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
            else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
            else { f = c ^ (b | ~d); g = (7 * i) % 16; }
            const k = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000);
            const sum = (a + f + k + words[offset + g]) | 0;
            const shift = shifts[(i >> 4) * 4 + (i % 4)];
            const next = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
            a = d; d = c; c = b; b = next;
        }
        h0 = (h0 + a) | 0;
        h1 = (h1 + b) | 0;
        h2 = (h2 + c) | 0;
        h3 = (h3 + d) | 0;
    }
    let hex = '';
    for (const word of [h0, h1, h2, h3]) {
        for (let i = 0; i < 32; i += 8) hex += ((word >>> i) & 255).toString(16).padStart(2, '0');
    }
    return hex;
}

async function notify() {
    if (!messages.length) return;
    const text = messages.join('\n');
    if (isQX) return $notify(title, '', text);
    if (!isNode) return $notification.post(title, '', text);
    for (const file of ['./sendNotify', './utils/sendNotify']) {
        let sender;
        try { sender = require(file); } catch { continue; }
        await sender.sendNotify(title, text);
        break;
    }
}

(async () => {
    const capturing = typeof $request !== 'undefined';
    const task = capturing ? '采集登录信息' : '签到任务';
    log(task + '开始');
    try {
        if (capturing) capture();
        else await main();
    } catch (e) {
        report(e.message || '签到任务异常');
        if (isNode) process.exitCode = 1;
    }
    try { await notify(); }
    finally {
        log(`${task}结束，总耗时 ${Date.now() - startedAt} ms`);
        if (!isNode) $done({});
    }
})();
