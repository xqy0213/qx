/*
吉利汽车签到 · Quantumult X / Node.js 18+
QX 重写和定时任务都从 GitHub 加载，无需下载本地副本。合并配置时保留其他 hostname。
启用重写后进入吉利汽车「我的」，若提示缺少用户 ID，再刷新「我的动态」。
青龙环境变量 geely_val={"token":"登录令牌","devicesn":"设备号","userId":"字符串ID","appVersion":"4.0.0"}
版本号可选，QX 从请求头自动更新。每天按北京时间记录进度。
签到后默认公开发布一条动态、评论自己的历史动态。QX 仅签到时在任务 URL 后加 #publish=0&comment=0。
青龙可在 geely_val 中设置 "publish":false 或 "comment":false，分别关闭。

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

    function signed(action, path, params, time = Date.now()) {
        const data = {...params, cId: 'BLqo2nmmoPgGuJtFDWlUjRI2b1b', ts: String(Math.floor(time / 1000))};
        // 顶层评论的 parentId 保留在 JSON 中，空字符串不参与签名。
        const query = Object.keys(data).sort().filter(k => data[k] !== '').map(k => k + '=' + data[k]).join('&');
        const input = query + "0]3K@'9MK+6Jf";
        const sign = isNode ? require('crypto').createHash('md5').update(input).digest('hex') : md5Utf8(input);
        return call(action, path, data, {'X-Data-Sign': sign, sweet_security_info: security});
    }
    return {call, signed};
}

function requireSuccess(result, action) {
    if (result.code !== 'success') throw new Error(action + '失败：' + (result.message || result.code));
}

const pageSize = 20;
async function queryPage(api, userId, pageNum) {
    const result = await api.call('查询我的动态', '/api/v2/topicContent/queryMy',
        {pageSize, contentType: 1, userId, pageNum});
    requireSuccess(result, '查询我的动态');
    log(`动态第 ${pageNum} 页，共 ${result.data?.total ?? '未知'} 条，本页 ${result.data?.list?.length ?? 0} 条`);
    return result.data;
}

async function randomPost(api, userId) {
    const first = await queryPage(api, userId, 1);
    if (!first?.list?.length) throw new Error('我的动态为空，本次未签到');
    // 从全部动态均匀抽取，目标不在第一页时才追加一次查询。
    const index = Math.floor(Math.random() * (Number(first.total) || first.list.length));
    const page = index < pageSize ? first : await queryPage(api, userId, Math.floor(index / pageSize) + 1);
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

// 只发布开放式用车问题，不编造用车经历。按北京时间轮换，同一天重跑保持一致。
const topics = [
    '地下车库的楼层和分区特别多，大家停车后习惯拍柱号，还是用手机记位置？',
    '车里的充电线怎么收纳，才能随手拿到又不缠成一团？',
    '周末自驾选目的地，你会为了一家小店特意绕一段路吗？',
    '后备厢里哪件收纳用品最值得留个位置？折叠箱和分隔网有点难选。',
    '导航里有哪些平时不显眼、用过一次就离不开的小功能？',
    '车友们洗车更喜欢自己动手，还是交给洗车店？最费时间的是哪一步？',
    '走同一条通勤路线久了，你会偶尔换条路看看沿途的风景吗？',
    '车机首页只能留三个快捷入口的话，大家会选哪三个？',
    '雨天上车，湿伞放在哪里既顺手又不会弄湿座椅？',
    '长途自驾的歌单，大家习惯提前整理还是让同行的人点歌？',
    '车里常用的纸巾，放在门板、扶手箱还是椅背更方便？',
    '第一次去一座陌生的城市，你会先查好停车场，还是到了附近再找？',
    '带家人自驾出门，大家通常怎么安排沿途休息的小站？',
    '有没有哪条适合周末慢慢开的风景路，值得专门去一趟？',
    '车钥匙和家门钥匙，大家会挂在一起还是分开放？',
    '车里清理灰尘的小工具，软毛刷和迷你吸尘器哪个用得更多？',
    '在停车场找车，大家觉得记住电梯口还是记住车位号更管用？',
    '如果给车机语音助手加一个新功能，你最想让它帮你做什么？',
    '郊游带的折叠桌椅，大家怎么在后备厢里固定和收纳？',
    '自驾途中拍车和风景，你更喜欢清晨的光线还是傍晚的光线？',
    '车友们平时怎样记录保养项目和日期？用手机日历还是保留纸质清单？',
    '车里有哪些看似不起眼、用起来却特别顺手的小设计？',
    '商场停车遇到好几个入口，大家会看导航推荐还是选离目的地最近的入口？',
    '周末短途自驾，大家更愿意去湖边、山里还是逛一座小镇？',
    '车内收纳只能改善一个地方的话，你会选扶手箱、门板还是后备厢？',
    '手机连车机以后，你最常用的是听歌、导航还是听播客？',
    '后排坐满人的时候，大家会把随身背包放在哪里比较方便？',
    '洗完车最有成就感的瞬间，是车漆重新发亮还是玻璃变得透亮？',
    '如果能把一个车机菜单里的功能变成实体按键，大家会选哪个？',
    '长途出发前整理行李，大家会把哪些东西留在后备厢最外侧？',
    '有没有一首歌，一听到就会想起某段自驾旅程？'
];

function commentFor(post, day) {
    const groups = [
        [/停车|车位|车库/, ['再补个问题，大家停车后会顺手拍下车位号吗？', '说到停车，最想听听大家在多层车库里找车的办法。']],
        [/收纳|后备厢|扶手箱/, ['还想了解一下，大家会把常用和不常用的物品分区放吗？', '收纳除了整齐，取东西方便也很重要。']],
        [/车机|导航/, ['也想听听车友们最常用的快捷操作。', '再聊聊车机，大家更喜欢语音操作还是点屏幕？']],
        [/自驾|长途|旅行/, ['自驾路上，偶然遇到的风景也值得留个纪念。', '再问问大家，选自驾路线时更看重沿途风景还是到达时间？']],
        [/洗车|清理/, ['顺便问问，车内的小缝隙大家怎么清理？', '也想听听大家有哪些省事的清洁小工具。']],
        [/签到|打卡/, ['翻到这条打卡，祝车友们出发顺利，平安到家。', '给这条老打卡补一句，愿大家一路都有好心情。',
            '回看之前的签到，日子过得真快。', '给过去的打卡留个脚印，祝大家一路顺风。',
            '又翻到这条签到，愿每一趟出行都顺顺利利。', '在这条打卡下许个小愿望，多些时间去看看沿途风景。']]
    ];
    const texts = groups.find(([pattern]) => pattern.test(post.content || ''))?.[1] ||
        ['回来看一眼这条旧动态，给当时的自己留个脚印。', '翻翻以前的记录，有些小事也值得记下来。', '把这条留作纪念，也祝车友们出行顺利。'];
    return texts[day % texts.length];
}

function eligible(post, userId, midnight, publishedId) {
    return post?.userId === userId && post.contentType === 1 &&
        typeof post.id === 'string' && /^\d+$/.test(post.id) && post.id !== publishedId &&
        post.auditStatus === 2 && post.machineAuditStatus === 1 && post.isVisible === true &&
        /^\d{13}$/.test(post.publishTimestamp) && Number(post.publishTimestamp) < midnight;
}

async function historyPost(api, userId, midnight, publishedId) {
    // 发布后重新读取审核状态，随机选页；整页无符合条件的记录时继续查下一页。
    const first = await queryPage(api, userId, 1);
    if (!first?.list?.length) return null;
    const total = Number(first.total) || first.list.length;
    const pages = Math.ceil(total / pageSize);
    const start = Math.floor(Math.random() * total / pageSize);
    for (let n = 0; n < pages; n++) {
        const page = (start + n) % pages + 1;
        const data = page === 1 ? first : await queryPage(api, userId, page);
        const list = (data?.list || []).filter(post => eligible(post, userId, midnight, publishedId));
        log(`第 ${page} 页可评论的本人历史动态 ${list.length} 条`);
        if (list.length) return list[Math.floor(Math.random() * list.length)];
    }
    return null;
}

async function community(api, account, today) {
    const {userId} = account;
    const config = isQX && typeof $environment !== 'undefined' ? $environment.variables || {} : account;
    const key = 'geely_community_' + userId;
    const midnight = Date.parse(today + 'T00:00:00+08:00');
    const day = Math.floor(midnight / 86400000) + Number(userId.slice(-4));
    function progress() {
        const state = read(key);
        return state.day === today ? state : {day: today};
    }
    function needed(name, label) {
        const flag = config[name];
        if (flag !== undefined && ![true, 1, '1', 'true'].includes(flag)) return false;
        const status = progress()[name];
        if (status === 'pending') report(label + '上次结果未确认，今日不再自动提交');
        return status !== 'done' && status !== 'pending';
    }

    const publish = needed('publish', '发布动态');
    const comment = needed('comment', '评论动态');
    if (!publish && !comment) return;

    const clock = await api.call('查询服务器时间', '/api/v1/api/close/currentTime');
    const serverTime = Number(clock?.data) * 1000;
    if (clock?.code !== 'success' || !(serverTime >= midnight && serverTime < midnight + 86400000)) {
        throw new Error('服务器日期无法确认，跳过发布和评论');
    }
    const offset = serverTime - Date.now();

    async function submit(name, label, path, params) {
        const state = progress();
        if (state[name] === 'done' || state[name] === 'pending') return;
        const time = Date.now() + offset;
        if (time >= midnight + 86400000) throw new Error('已跨天，停止社区任务');
        // 先写入待确认标记。超时或中断后不能确定是否已发出，避免重跑重复公开发言。
        if (!save(key, {...state, [name]: 'pending'})) throw new Error('无法保存进度，跳过' + label);
        let result;
        try {
            result = await api.signed(label, path, params, time);
        } catch (error) {
            throw new Error(error.message + '，结果未确认，请到 App 核实，今日不再自动提交');
        }
        const next = {...progress(), [name]: result.code === 'success' ? 'done' : 'failed'};
        if (name === 'publish' && result.code === 'success' && typeof result.data === 'string') {
            next.publishedId = result.data;
        }
        if (!save(key, next)) report(label + '进度保存失败');
        requireSuccess(result, label);
        report(label + '已提交');
    }

    if (publish) {
        const content = topics[day % topics.length];
        privateValues.push(content);
        try {
            await submit('publish', '发布动态', '/api/v3/topicContent/create/risk', {content, contentType: 1});
        } catch (error) { report(error.message); }
    }
    if (comment) {
        const post = await historyPost(api, userId, midnight, progress().publishedId);
        if (!post) return report('没有审核正常且可见的本人历史动态，跳过评论');
        const content = commentFor(post, day);
        privateValues.push(post.id, content);
        await submit('comment', '评论动态', '/api/v2/comment/publisherComment/risk',
            {id: post.id, content, parentId: '', type: '2'});
    }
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
    const api = createApi(account);
    const signed = state.signedDay === today;
    if (signed) {
        report('今日已签到，跳过点赞和签到');
    } else {
        await likeBeforeSign(api, userId, key, state, today);
        const result = await api.signed('签到', '/api/v1/userSign/sign/risk');
        report('签到：' + (result.message || result.code));
        if (result.code !== 'success' && !/^(您|您今日|今日|今天)?已签到/.test(result.message || '')) return;
        if (!save(key, {day: today, signedDay: today})) report('无法保存签到记录');
    }
    try { await community(api, account, today); }
    catch (error) { report(error.message); }
    if (signed) return;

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

// QX 中将中文等非 ASCII 文本转换为 UTF-8 字节，字节长度参与 MD5 填充。
function md5Utf8(text) {
    const input = encodeURIComponent(text).replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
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
