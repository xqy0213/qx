/*
起点读书 · Quantumult X
启用重写和 MITM，登录起点读书 App，打开「福利中心」刷新一次。
签到并查询福利。广告在 App 内完成，脚本仅读取结算结果。

[rewrite_local]
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v3\/checkin\/getcurrentweekcheckininfo(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v2\/video\/adv\/mainPage(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/magev6\.if\.qidian\.com\/argus\/api\/v1\/video\/adv\/finishWatch(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
# 可选：以下两条仅用于区分广告匹配和疑似直领
^https:\/\/path\.book\.qq\.com\/qreport\?.*pageid=newrewardpage(?:&.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/ii\.gdt\.qq\.com\/gdt_inner_view\?.*m\.qidian\.QDReaderAppStore.*$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js

[task_local]
13 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js, tag=起点读书每日福利, enabled=true
# 可选：每日一次剩余任务提醒、结算后缺少页面刷新时复查
0 20 * * * https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js#mode=remind, tag=起点福利提醒, enabled=true
0,5,10,15,20,25,30,35,40,45,50,55 * * * * https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js#mode=review, tag=起点奖励复查, enabled=true

[mitm]
hostname = h5.if.qidian.com, magev6.if.qidian.com, path.book.qq.com, ii.gdt.qq.com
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
const clickUrl = 'https://path.book.qq.com/qreport';
const adUrl = 'https://ii.gdt.qq.com/gdt_inner_view';
const started = Date.now();
const settings = typeof $environment === 'undefined' ? {} : $environment.variables || {};
const openUrl = settings.open === 'shortcut'
    ? 'shortcuts://run-shortcut?name=' + encodeURIComponent('打开起点福利')
    : 'QDReader://h5.if.qidian.com/new/welfareCenter/?_viewmode=0&_smode=1';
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

function responseTime() {
    return Date.parse(header($response.headers, 'date')) || started;
}

// 可选诊断只读现有响应。仅关联当前账号、当天福利页列出的任务，不保存请求地址。
function captureClick() {
    const query = $request.url.split('?')[1] || '';
    function param(key) {
        const value = query.split('&').find(s => s.startsWith(key + '='));
        return value ? decodeURIComponent(value.slice(key.length + 1)) : '';
    }
    if (param('action') !== 'click' || param('pageid') !== 'newrewardpage' || param('p6') !== 'video') return;
    const record = readPref(welfareKey);
    const time = responseTime();
    if (!record || record.guid !== param('guid') || record.date !== dateInChina(time)) return;
    const target = param('p5');
    const task = record.targets?.find(t => t.id === target);
    if (!task) {
        delete record.click;
        saveRecord(record);
        return;
    }
    record.click = {time};
    saveRecord(record);
    log('点击任务：' + task.title);
}

function captureAd() {
    if (!$request.url.includes('m.qidian.QDReaderAppStore')) return;
    const record = readPref(welfareKey);
    const click = record?.click;
    const time = responseTime();
    if (!click || time < click.time || time - click.time > 5000 || record.date !== dateInChina(time)) return;
    const result = JSON.parse($response.body);
    const slots = Object.values(result?.data || {});
    if (result?.ret !== 0 || slots.length !== 1) return;
    const slot = slots[0];
    if (slot?.ret === 0 && Array.isArray(slot.list) && slot.list.length) {
        click.matched = true;
        log('本次任务匹配到广告');
    } else if (slot?.ret === 102006) {
        click.unmatched = true;
        log('本次未匹配到广告，等待实际结算');
    } else return;
    saveRecord(record);
}

// 同一次点击可收到多次广告响应。时间窗仅用于排除过期事件，不能用耗时判定奖励。
function rewardSource(click, time) {
    if (!click || time < click.time || time - click.time > 300000) return;
    if (click.matched && click.unmatched) return;
    if (click.matched) return 'matched';
    if (click.unmatched && time - click.time <= 5000) return 'direct';
}

function captureReward() {
    const guid = accountId(header($request.headers, 'cookie'));
    if (!guid) return log('无法识别奖励账号，跳过记录');
    const serverTime = Date.parse(header($response.headers, 'date'));
    const time = serverTime || started;
    const record = dailyRecord(guid, dateInChina(time));
    const id = String(serverTime || $request.sessionIndex || Math.floor(time / 1000));
    const source = rewardSource(record.click, time);
    try {
        const list = decode($response)?.RewardList;
        if (!Array.isArray(list)) return log('未收到奖励明细');
        const names = list.map(r => r?.Desc).filter(s => typeof s === 'string' && s.trim())
            .map(s => s.trim().replace(/[\r\n]+/g, ' ').slice(0, 80));
        // HTTP Date 只有秒级精度，同秒不同奖励分别计入。
        if (record.events.some(e => e.id === id && JSON.stringify(e.names) === JSON.stringify(names))) {
            return log('忽略重复结算响应');
        }
        record.reviewAt = time;
        if (!names.length) return log('本次结算无奖励明细，等待福利页更新累计进度');
        record.events.push({id, names, source});
        record.pending = true;
        log('收到奖励：' + names.join('、') + '，等待福利中心刷新进度');
    } finally {
        delete record.click;
        saveRecord(record);
    }
}

function rewardLines(record) {
    const amounts = {积分:0, 点币:0};
    const counts = new Map();
    for (const event of record.events) {
        for (const text of event.names) {
            const quantity = /\s*×\s*([1-9]\d{0,5})$/.exec(text);
            const count = quantity ? Number(quantity[1]) : 1;
            const name = quantity ? text.slice(0, quantity.index) : text;
            const score = /^\+\s*(\d+)\s*(积分|点币)$/.exec(name);
            if (score) amounts[score[2]] += Number(score[1]) * count;
            else counts.set(name, (counts.get(name) || 0) + count);
        }
    }
    const lines = [];
    const matched = record.events.filter(e => e.source === 'matched').length;
    const direct = record.events.filter(e => e.source === 'direct').length;
    if (matched || direct) {
        const parts = [];
        if (matched) parts.push('广告匹配 ' + matched + ' 次');
        if (direct) parts.push('疑似直领 ' + direct + ' 次');
        lines.push('已识别领奖：' + parts.join('，'));
    }
    counts.forEach((count, name) => lines.push('✅ ' + name + ' × ' + count));
    for (const unit of Object.keys(amounts)) {
        if (amounts[unit]) lines.push('✅ ' + unit + ' +' + amounts[unit]);
    }
    return lines;
}

// 额外任务的进度和领取状态独立于每日列表，已领时 IsFinished 仍可能为 0。
function extraTasks(tasks) {
    if (tasks == null || (Array.isArray(tasks) && !tasks.length)) return [];
    if (!Array.isArray(tasks) || tasks.some(t => !Number.isInteger(t?.Total) || t.Total <= 0 ||
        !Number.isInteger(t.Process) || t.Process < 0 || t.Process > t.Total || ![0,1].includes(t.IsReceived))) {
        return null;
    }
    return tasks.map((t,i) => ({
        id:t.TaskRawId,
        preview:typeof t.Desc === 'string' ? t.Desc.trim().replace(/^\+/, '').slice(0,40) : '',
        title:typeof t.Title === 'string' && t.Title.trim() ? t.Title.trim().slice(0,40) : '任务 ' + (i + 1),
        progress:t.Process + '/' + t.Total,
        status:t.IsReceived ? '已领取' : t.Process === t.Total ? '待领取' : '进行中'
    }));
}

// 预告只用于提醒。惊喜礼包不使用 RewardDesc 猜测金额。
function reminder(record, tasks, progress, extra) {
    if (record.reminded) return log('今日已经提醒过');
    const lines = [];
    tasks.forEach((task,i) => {
        if (task.IsFinished === 1) return;
        const name = typeof task.Desc === 'string' ? task.Desc.trim().slice(0,40) : '';
        lines.push('第' + (i + 1) + '项 · ' + (name || '奖励待揭晓'));
    });
    const remaining = lines.length;
    for (const task of extra || []) {
        if (task.status === '已领取') continue;
        lines.push(task.title + ' ' + task.progress + ' ' + task.status +
            (task.preview ? ' · ' + task.preview : ''));
    }
    if (!lines.length) return log(extra ? '没有待办福利，跳过提醒' : '无法核实额外任务，跳过提醒');
    record.reminded = true;
    saveRecord(record);
    const summary = '每日激励 ' + progress + '，还剩 ' + remaining + ' 项' +
        (extra ? '，额外任务剩余 ' + (lines.length - remaining) + ' 项' : '，额外任务未获取');
    return [summary, '轻点通知打开起点', '🎯 奖励预告（未到账）', ...lines].join('\n');
}

function welfare(data, guid, checkin, expectedDate, remind = false) {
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
    const extra = extraTasks(data.VideoRewardTab?.TaskList);
    const record = dailyRecord(guid, date);
    if (remind) return reminder(record, tasks, progress, extra);
    const extraLines = [];
    if (!extra) {
        log('额外任务数据不完整');
        extraLines.push('额外任务进度未获取');
    } else if (extra.length) {
        extraLines.push('🎯 额外任务');
        for (const task of extra) {
            const label = task.title + ' ' + task.progress + ' ' + task.status;
            log(label);
            extraLines.push(label);
        }
        extraLines.push('额外任务剩余：' + extra.filter(t => t.status !== '已领取').length + ' 个');
    }
    const extraProgress = extraLines.join('\n');
    const changed = record.pending || (record.progress && record.progress !== progress) ||
        (record.extraProgress != null && record.extraProgress !== extraProgress);
    record.progress = progress;
    record.extraProgress = extraProgress;
    const dailyIds = [...new Set(tasks.map(t => t.TaskRawId).filter(Boolean))];
    record.targets = dailyIds.map(id => ({id, title:'每日激励'}));
    for (const {id,title} of extra || []) {
        if (id) record.targets.push({id,title});
    }
    record.pending = false;
    delete record.reviewAt;
    if (checkin) record.checkin = checkin;
    saveRecord(record);
    if (!checkin && !changed) return;

    const lines = [record.checkin, '📺 每日激励任务：' + progress];
    if (remaining) lines.push('⏳ 剩余任务：' + remaining + ' 个');
    else if (extra && !extra.length) lines.push('✅ 每日激励任务全部完成');
    if (extraProgress) lines.push(extraProgress);
    if (record.events.length) lines.push('🎁 今日记录的奖励（' + record.events.length + ' 笔）', ...rewardLines(record));
    if (finished && !record.events.length) lines.push('本机暂无今日激励奖励明细');
    const totals = data.UserRewardModule;
    for (const [field,label] of [['RewardCount','💰 本周收益'],['ScoreCount','本周积分收益'],['AvailableCount','🪙 可用积分']]) {
        const count = totals?.[field];
        lines.push(label + '：' + (/^\d+$/.test(count) ? count : '未获取'));
    }
    return lines.filter(Boolean).join('\n');
}

function capture() {
    const url = $request.url.split('?')[0];
    if ($request.method === 'GET' && url === weekly) return captureLogin();
    if ($request.method === 'GET' && url === pageUrl) {
        return welfare(decode($response), accountId(header($request.headers, 'cookie')));
    }
    if ($request.method === 'POST' && url === rewardUrl) return captureReward();
    if ($response.statusCode !== 200) return;
    try {
        if ($request.method === 'POST' && url === clickUrl) return captureClick();
        if ($request.method === 'GET' && url === adUrl) return captureAd();
    } catch {
        log('跳过无法识别的诊断事件');
    }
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

// 定时复查只读本机标记。App 已刷新、日期变更或会话切换时不联网。
async function review(auth, guid, date) {
    const record = dailyRecord(guid, date);
    const age = started - record.reviewAt;
    if (!Number.isFinite(age) || age < 5000 || age > 15 * 60000) return;
    let data, error;
    try {
        data = await request(auth, pageUrl);
    } catch (err) {
        error = err;
    }
    // 请求过程中 App 可能已刷新、切换账号，或产生新的结算。
    const latest = dailyRecord(guid, date);
    if (latest.reviewAt !== record.reviewAt) return log('福利记录已更新，忽略旧复查结果');
    delete latest.reviewAt;
    saveRecord(latest);
    if (error) throw error;
    log('结算后 ' + Math.round(age/1000) + ' 秒复查福利');
    return welfare(data, guid, undefined, date);
}

async function main(mode) {
    const session = readPref(key);
    const cookie = sessionCookie(session?.cookie);
    if (mode === 'review' && (!cookie || !session.ua)) return;
    if (!cookie || !session.ua) throw new Error(loginHint);
    const auth = {cookie, ua:session.ua, app:appHeaders(session.app)};
    const guid = accountId(cookie);
    const date = dateInChina(started);
    if (mode === 'review') return review(auth, guid, date);
    if (mode === 'remind') {
        if (dailyRecord(guid, date).reminded) return log('今日已经提醒过');
        return welfare(await request(auth, pageUrl), guid, undefined, date, true);
    }
    if (mode !== 'daily') throw new Error('未知任务模式，请检查起点任务配置');
    const {label, item} = await checkinToday(auth);
    const checkin = summary(label, item);
    try {
        return welfare(await request(auth, pageUrl), guid, checkin, String(item.CheckInDate));
    } catch (err) {
        return checkin + '\n福利查询失败，' + err.message;
    }
}

(async () => {
    const rewrite = typeof $request !== 'undefined';
    const mode = rewrite ? 'capture' : settings.mode || 'daily';
    log(rewrite ? '读取福利中心响应' : mode === 'review' ? '检查待复查记录' :
        mode === 'remind' ? '检查剩余福利' : '签到任务开始');
    let message;
    try {
        message = rewrite ? capture() : await main(mode);
    } catch (err) {
        if (mode === 'review') log('复查失败，等待 App 刷新：' + err.message);
        else message = err.message || '执行异常';
    }
    try {
        if (message) {
            log(message);
            $notify(mode === 'remind' ? '📚 起点福利提醒' : title, '', message, {'open-url':openUrl});
        }
    } finally {
        log('任务结束');
        $done({});
    }
})();
