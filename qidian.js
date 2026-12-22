/*
起点读书 · Quantumult X
启用重写和 MITM，登录起点读书 App，打开「福利中心」刷新一次。
签到并查询福利。广告在 App 内完成，脚本仅读取结算结果。

[rewrite_local]
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v3\/checkin\/getcurrentweekcheckininfo(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v2\/video\/adv\/mainPage(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/magev6\.if\.qidian\.com\/argus\/api\/v1\/video\/adv\/finishWatch(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js

[task_local]
13 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js, tag=起点读书每日福利, enabled=true

[mitm]
hostname = h5.if.qidian.com, magev6.if.qidian.com
*/
const title = '📚 起点读书每日福利';
const key = 'qidian_val';
const welfareKey = 'qidian_welfare';
const origin = 'https://h5.if.qidian.com';
const api = origin + '/argus/api/v3/checkin/';
const weekly = api + 'getcurrentweekcheckininfo';
const submitUrl = api + 'checkin';
const pageUrl = origin + '/argus/api/v2/video/adv/mainPage';
const rewardUrl = 'https://magev6.if.qidian.com/argus/api/v1/video/adv/finishWatch';
const started = Date.now();
const loginHint = '请登录起点读书 App 并刷新福利中心';
const verifyHint = '需要客户端验证，请在起点读书 App 内完成签到';

function log(message) {
    console.log('[' + title + ' +' + (Date.now() - started) + ' ms] ' + message);
}

function header(headers, name) {
    const field = Object.keys(headers || {}).find(k => k.toLowerCase() === name);
    return field ? headers[field] : '';
}

// 仅保留福利中心所用的站点 Cookie。
function sessionCookie(raw) {
    const allowed = ['uuid', 'QDH', 'appId', 'areaId', 'bar', 'cmfuToken', 'mode', 'qid', 'qidth', 'ywguid', 'ywkey'];
    const pairs = String(raw || '').split(';').map(s => s.trim())
        .filter(pair => allowed.includes(pair.split('=', 1)[0]) && /^[^=]+=.+$/.test(pair));
    return pairs.some(pair => /^(cmfuToken|ywkey)=/.test(pair)) ? pairs.join('; ') : '';
}

// 同一次请求的 App 请求头成组保留。部分福利中心请求没有 ibex。
function appHeaders(headers) {
    const fields = {};
    for (const name of ['helios', 'borgus', 'SDKSign', 'tstamp']) {
        const value = header(headers, name.toLowerCase());
        if (!value) return undefined;
        fields[name] = value;
    }
    const ibex = header(headers, 'ibex');
    if (ibex) fields.ibex = ibex;
    return fields;
}

function decode(response) {
    const status = response?.statusCode;
    if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
        throw new Error('登录失效或访问受限，' + loginHint);
    }
    if (status !== 200) throw new Error('请求异常，HTTP ' + status);
    let result;
    try { result = JSON.parse(response.body); }
    catch { throw new Error('返回内容不是 JSON，' + loginHint); }
    const risk = result?.Data?.RiskConf?.BanId;
    if ((risk != null && Number(risk) !== 0) || result?.Result === -91002 ||
        /验证码|安全验证|人机验证/.test(result?.Message || '')) throw new Error(verifyHint);
    if (result?.Result !== 0) {
        const code = Number.isInteger(result?.Result) ? result.Result : '未知';
        throw new Error('接口未通过，Result=' + code + '，' + loginHint);
    }
    return result.Data;
}

// 只处理今天。昨天漏签也不会发起补签、消耗点币或兑换奖励。
function today(data) {
    if (!(Number(data?.UserId) > 0)) throw new Error(loginHint);
    const days = data.CheckInInfoOfCurrentWeek;
    const matches = Array.isArray(days) ? days.filter(item => item?.IsToday === 1) : [];
    const item = matches[0];
    if (matches.length !== 1 || !/^\d{8}$/.test(item.CheckInDate)) {
        throw new Error('无法确定今日签到记录，请在福利中心核实');
    }
    const signed = data.HasCheckIn === 1 && item.CheckInStatus === 1;
    const available = data.HasCheckIn === 0 && [0, 2].includes(item.CheckInStatus);
    if (!signed && !available) throw new Error('今日签到状态不明确，请在福利中心核实');
    return {item, signed, user: data.UserId};
}

function accountId(cookie) {
    return /(?:^|;\s*)ywguid=([1-9]\d*)(?:;|$)/.exec(cookie || '')?.[1];
}

function dateInChina(time) {
    return new Date(time + 8 * 3600000).toISOString().slice(0,10).replace(/-/g, '');
}

function readPref(name) {
    try { return JSON.parse($prefs.valueForKey(name)); } catch {}
}

function dailyRecord(guid, date) {
    const saved = readPref(welfareKey);
    if (guid && saved?.guid === guid && saved.date === date && Array.isArray(saved.events)) return saved;
    return {guid, date, events:[]};
}

function saveRecord(record) {
    if (!record.guid) return;
    const value = JSON.stringify(record);
    if (value !== $prefs.valueForKey(welfareKey) && $prefs.setValueForKey(value, welfareKey) === false) {
        throw new Error('今日福利记录保存失败');
    }
}

function captureLogin() {
    const status = today(decode($response));
    const cookie = sessionCookie(header($request.headers, 'cookie'));
    const ua = header($request.headers, 'user-agent');
    if (!cookie || !ua) throw new Error('登录信息不完整，' + loginHint);
    const previous = readPref(key);
    const value = JSON.stringify({cookie, ua, app:appHeaders($request.headers)});
    if (value !== $prefs.valueForKey(key) && $prefs.setValueForKey(value, key) === false) {
        throw new Error('登录信息保存失败');
    }
    const guid = accountId(cookie);
    const record = dailyRecord(guid, String(status.item.CheckInDate));
    record.checkin = status.signed ? summary('今日已签到', status.item) : '今日未签到';
    saveRecord(record);
    // QDH 等字段刷新频繁，同一账号只更新会话，不重复弹窗。
    if (!previous?.cookie || accountId(previous.cookie) !== guid) return '已更新登录信息';
    log('已刷新福利中心会话');
}

// 结算响应只读。相同奖励可多次获得，用响应时间区分不同次结算。
function captureReward() {
    const list = decode($response)?.RewardList;
    if (!Array.isArray(list)) return log('未收到奖励明细');
    const names = list.map(r => r?.Desc).filter(s => typeof s === 'string' && s.trim())
        .map(s => s.trim().replace(/[\r\n]+/g, ' ').slice(0, 80));
    if (!names.length) return log('奖励明细为空');
    const guid = accountId(header($request.headers, 'cookie'));
    if (!guid) return log('无法识别奖励账号，跳过记录');
    const time = Date.parse(header($response.headers, 'date'));
    const record = dailyRecord(guid, dateInChina(time || started));
    const id = String(time || $request.sessionIndex || Math.floor(started / 1000));
    if (record.events.some(e => e.id === id)) return log('忽略重复结算响应');
    record.events.push({id, names});
    record.pending = true;
    saveRecord(record);
    log('收到奖励：' + names.join('、') + '，等待福利中心刷新进度');
}

function rewardLines(record) {
    let points = 0;
    const counts = new Map();
    for (const event of record.events) {
        for (const name of event.names) {
            const score = /^\+\s*(\d+)\s*积分$/.exec(name);
            if (score) points += Number(score[1]);
            else counts.set(name, (counts.get(name) || 0) + 1);
        }
    }
    const lines = [];
    counts.forEach((count, name) => lines.push('✅ ' + name + ' × ' + count));
    if (points) lines.push('✅ 积分 +' + points);
    return lines;
}

function welfare(data, guid, checkin, expectedDate) {
    if (!guid || data?.Guid !== guid) throw new Error('福利账号不一致，请刷新福利中心');
    const time = data.VideoRewardTab?.CurrentTime;
    const date = Number.isFinite(time) ? dateInChina(time) : expectedDate || dateInChina(started);
    if (expectedDate && date !== expectedDate) throw new Error('福利日期不一致，请刷新福利中心');
    // Count 并非列表长度，任务预告也不能作为已到账奖励。
    const tasks = data.DailyBenefitModule?.TaskList;
    if (!Array.isArray(tasks) || !tasks.length || tasks.some(t => ![0,1].includes(t?.IsFinished))) {
        throw new Error('福利任务列表异常');
    }
    const finished = tasks.filter(t => t.IsFinished === 1).length;
    const remaining = tasks.length - finished;
    const progress = finished + '/' + tasks.length;
    log('激励任务 ' + progress + '，剩余 ' + remaining + ' 个');
    const record = dailyRecord(guid, date);
    const changed = record.pending || (record.progress && record.progress !== progress);
    record.progress = progress;
    record.pending = false;
    if (checkin) record.checkin = checkin;
    saveRecord(record);
    if (!checkin && !changed) return;

    const lines = [record.checkin, '📺 激励任务：' + progress, ...rewardLines(record)];
    if (finished && !record.events.length) lines.push('本机暂无今日激励奖励明细');
    const totals = data.UserRewardModule;
    for (const [field,label] of [['RewardCount','💰 本周收益'],['ScoreCount','本周积分收益'],['AvailableCount','🪙 可用积分']]) {
        const count = totals?.[field];
        lines.push(label + '：' + (/^\d+$/.test(count) ? count : '未获取'));
    }
    lines.push(remaining ? '⏳ 剩余任务：' + remaining + ' 个' : '✅ 激励任务全部完成');
    return lines.filter(Boolean).join('\n');
}

function capture() {
    const url = $request.url.split('?')[0];
    if ($request.method === 'GET' && url === weekly) return captureLogin();
    if ($request.method === 'GET' && url === pageUrl) {
        return welfare(decode($response), accountId(header($request.headers, 'cookie')));
    }
    if ($request.method === 'POST' && url === rewardUrl) return captureReward();
}

async function request(session, url) {
    const submit = url === submitUrl;
    const action = submit ? '提交签到' : url === pageUrl ? '查询激励任务和收益' : '查询本周签到记录';
    const options = {
        url,
        method: submit ? 'POST' : 'GET',
        opts: {redirection: false, 'auto-cookie': false},
        headers: {
            ...session.app, Cookie: session.cookie, 'User-Agent': session.ua, Accept: 'application/json, text/plain, */*',
            Referer: origin + '/new/welfareCenter/?_viewmode=0&_smode=1'
        }
    };
    if (submit) {
        options.headers.Origin = origin;
        options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
        options.body = '';
    }
    const start = Date.now();
    log(action + '开始 ' + options.method);
    let response;
    try { response = await $task.fetch(options); }
    catch { throw new Error(action + '网络异常或超时'); }
    log(action + '返回 HTTP ' + response.statusCode + '，耗时 ' + (Date.now() - start) + ' ms');
    return decode(response);
}

function summary(label, item) {
    const rewards = Array.isArray(item.Rewards) ? item.Rewards : [];
    const names = rewards.filter(r => typeof r?.RewardName === 'string' && Number.isFinite(r.Count))
        .map(r => r.RewardName + ' × ' + r.Count);
    return '✅ ' + label + (names.length ? '\n🎁 ' + names.join('、') : '');
}

async function checkinToday(auth) {
    const before = today(await request(auth, weekly));
    log('站点日期 ' + before.item.CheckInDate + (before.signed ? '，已签到' : '，未签到'));
    if (before.signed) return {label:'今日已签到', item:before.item};

    // POST 成功只代表已提交，必须用同一账号、同一天的最新记录复核。
    try {
        await request(auth, submitUrl);
        const after = today(await request(auth, weekly));
        if (after.user === before.user && after.item.CheckInDate === before.item.CheckInDate && after.signed) {
            return {label:'签到成功', item:after.item};
        }
    } catch (err) {
        throw new Error(err.message + '，本次结果未确认，未自动重试');
    }
    throw new Error('签到结果未确认，请在福利中心核实，未自动重试');
}

async function main() {
    const session = readPref(key);
    const cookie = sessionCookie(session?.cookie);
    if (!cookie || !session.ua) throw new Error(loginHint);
    const auth = {cookie, ua:session.ua, app:appHeaders(session.app)};
    const {label, item} = await checkinToday(auth);
    const checkin = summary(label, item);
    try {
        return welfare(await request(auth, pageUrl), accountId(cookie), checkin, String(item.CheckInDate));
    } catch (err) {
        return checkin + '\n福利查询失败，' + err.message;
    }
}

(async () => {
    const rewrite = typeof $request !== 'undefined';
    log(rewrite ? '读取福利中心响应' : '签到任务开始');
    let message;
    try {
        message = rewrite ? capture() : await main();
    } catch (err) {
        message = err.message || '执行异常';
    }
    try {
        if (message) {
            log(message);
            $notify(title, '', message);
        }
    } finally {
        log('任务结束');
        $done({});
    }
})();
