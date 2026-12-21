/*
PTTime · Quantumult X
在浏览器登录 m.pttime.org，或打开签到页刷新一次。凭据只存放在本机 pttime_val。
每天 00:08 查询站点近七天。今天直接签到，前六天从近到远补签，每天消耗一张补签卡。

[rewrite_local]
^https:\/\/m\.pttime\.org\/api\/auth\/login(?:\?.*)?$ url script-response-header https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js
^https:\/\/m\.pttime\.org\/api\/(?:auth\/me|attendance)(?:\?.*)?$ url script-request-header https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js

[task_local]
8 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js, tag=PTTime签到, enabled=true

[mitm]
hostname = m.pttime.org
*/
const title = 'PTTime签到';
const origin = 'https://m.pttime.org';
const api = origin + '/api/attendance';
const key = 'pttime_val';
const started = Date.now();
const notes = [];
const cookieNames = ['c_secure_uid', 'c_secure_pass', 'c_secure_login', 'c_secure_ssl',
    'c_secure_tracker_ssl', 'c_secure_sso', 'logged_in', 'c_lang_folder'];

function log(text) {
    console.log('[' + title + ' +' + (Date.now() - started) + ' ms] ' + text);
}

function report(text) {
    log(text);
    notes.push(text);
}

function header(headers, name) {
    const field = Object.keys(headers || {}).find(k => k.toLowerCase() === name);
    return field ? headers[field] : '';
}

// QX 可能将多条 Set-Cookie 合并；只在下一条 name=value 前切分，保留 Expires 中的逗号。
function sessionCookie(raw, fromResponse) {
    const parts = fromResponse
        ? [].concat(raw || []).flatMap(v => v.split(/,\s*(?=[\w-]+=)/))
        : String(raw || '').split(';');
    const values = new Map();
    for (const part of parts) {
        const pair = part.split(';', 1)[0].trim();
        const pos = pair.indexOf('=');
        if (pos < 1) continue;
        const name = pair.slice(0, pos);
        const value = pair.slice(pos + 1);
        if (!cookieNames.includes(name)) continue;
        if (!value || value === 'deleted' || /;\s*max-age\s*=\s*0(?:;|$)/i.test(part)) values.delete(name);
        else values.set(name, value);
    }
    if (!['c_secure_uid', 'c_secure_pass', 'c_secure_login', 'c_secure_sso', 'logged_in'].every(k => values.has(k))) return '';
    return cookieNames.filter(k => values.has(k)).map(k => k + '=' + values.get(k)).join('; ');
}

function capture() {
    const url = $request.url.split('?')[0];
    const login = url === origin + '/api/auth/login' && $request.method === 'POST';
    if (!login && !(($request.method === 'GET') && (url === api || url === origin + '/api/auth/me'))) return;
    if (login && (typeof $response === 'undefined' || $response.statusCode !== 200)) return;
    const raw = login ? header($response.headers, 'set-cookie') : header($request.headers, 'cookie');
    const cookie = sessionCookie(raw, login);
    if (!cookie) return log('未获得完整登录信息，保留原记录。登录后可刷新签到页');
    const ua = header($request.headers, 'user-agent');
    const value = JSON.stringify({cookie, ua});
    if (value === $prefs.valueForKey(key)) return log('登录信息未变化');
    if ($prefs.setValueForKey(value, key) === false) return report('保存失败，请检查 QX 本地存储');
    report('已更新登录信息');
}

function loadSession() {
    let session;
    try { session = JSON.parse($prefs.valueForKey(key)); } catch {}
    const cookie = sessionCookie(session?.cookie, false);
    if (!cookie) throw new Error('请在浏览器登录 PTTime 并刷新签到页');
    return {cookie, ua: session.ua};
}

async function request(session, action, ago) {
    const write = ago !== undefined;
    const headers = {Cookie: session.cookie, Referer: origin + '/attendance', Accept: 'application/json'};
    if (session.ua) headers['User-Agent'] = session.ua;
    const opts = {url: api, method: write ? 'POST' : 'GET', headers,
        opts: {redirection: false, 'auto-cookie': false}};
    if (write) {
        if (!Number.isInteger(ago) || ago < 0 || ago > 6) throw new Error('日期越界，已停止');
        headers.Origin = origin;
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        opts.url += ago === 0 ? '/sign' : '/append';
        if (ago > 0) opts.body = 'ago=' + ago;
    }

    const start = Date.now();
    log(action + '开始 ' + opts.method);
    let response;
    try { response = await $task.fetch(opts); }
    catch { throw new Error(action + '网络异常或超时，未自动重试'); }
    const status = response.statusCode;
    log(action + '返回 HTTP ' + status + '，耗时 ' + (Date.now() - start) + ' ms');
    if ((status >= 300 && status < 400) || status === 401 || status === 403) {
        throw new Error('登录失效或访问受限，请在浏览器检查登录并刷新签到页');
    }
    if (status !== 200) throw new Error(action + '失败，HTTP ' + status);
    let result;
    try { result = JSON.parse(response.body); }
    catch { throw new Error(action + '未返回 JSON，请检查浏览器登录状态'); }
    if (result?.success !== true) {
        const msg = String(result?.message || '');
        if (/登录|登陆|login|unauthenticated/i.test(msg)) throw new Error('登录失效，请重新登录并刷新签到页');
        if (/补签卡.*不足/.test(msg)) throw new Error('补签卡不足');
        throw new Error(action + '被站点拒绝，请打开签到页核实');
    }
    return result.data;
}

// 服务端 week 从今天开始倒序排列。逐日核对日期，避免跨月、跨年或异常响应造成误扣卡。
function checkWeek(data, anchor) {
    const week = data?.week;
    if (!Array.isArray(week) || week.length !== 7) throw new Error('近七天签到记录不完整，已停止');
    const today = week[0]?.date;
    const base = Date.parse(today + 'T00:00:00Z');
    if (!Number.isFinite(base) || (anchor && today !== anchor)) throw new Error('站点日期异常或已跨天，已停止');
    for (let i = 0; i < 7; i++) {
        const day = week[i];
        const expected = new Date(base - i * 86400000).toISOString().slice(0, 10);
        if (day?.date !== expected || day.is_today !== (i === 0) || typeof day.signed !== 'boolean') {
            throw new Error('签到日期或状态异常，已停止');
        }
    }
    return data;
}

async function main() {
    const session = loadSession();
    let data = checkWeek(await request(session, '查询签到记录'));
    const today = data.week[0].date;
    log('站点日期 ' + today + '，补签卡 ' + (data.sign_card ?? '未知') + ' 张');
    let count = 0;
    for (let ago = 0; ago <= 6; ago++) {
        const day = data.week[ago];
        if (day.signed) {
            if (ago === 0) report('今日已签到');
            continue;
        }
        if (ago > 0) {
            if (!Number.isInteger(data.sign_card) || data.sign_card <= 0) {
                report('补签卡不足或数量未知，停止补签');
                break;
            }
            if (day.can_append !== true) {
                log(day.date + ' 不允许补签，跳过');
                continue;
            }
        }
        const action = ago === 0 ? '今日签到' : '补签 ' + day.date + ' (ago=' + ago + ')';
        const result = await request(session, action, ago);
        data = checkWeek(result?.week ? result : await request(session, '复查签到记录'), today);
        const updated = data.week[ago];
        if (!updated.signed) throw new Error(action + '未确认成功，停止后续操作');
        const reward = Number.isFinite(updated.points) ? '，获得 ' + updated.points + ' 魔力' : '';
        if (ago === 0) report('今日签到成功' + reward);
        else {
            count++;
            report(day.date + ' 补签成功' + reward);
        }
    }
    const missing = data.week.slice(1).filter(d => !d.signed).length;
    report('补签成功 ' + count + ' 天，仍缺 ' + missing + ' 天，剩余补签卡 ' + (data.sign_card ?? '未知') + ' 张');
    if (Number.isInteger(data.continuous_days)) report('连续签到 ' + data.continuous_days + ' 天');
}

(async () => {
    const rewrite = typeof $request !== 'undefined';
    log(rewrite ? '检查浏览器登录信息' : '签到任务开始');
    try {
        if (rewrite) capture();
        else await main();
    } catch (err) {
        report(err.message || '任务异常');
    } finally {
        log('任务结束');
        try { if (notes.length) $notify(title, '', notes.join('\n')); }
        finally { $done({}); }
    }
})();
