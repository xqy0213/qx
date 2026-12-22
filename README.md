# Quantumult X 签到脚本

按需安装吉利汽车、PTTime 或起点读书。下面只提供各脚本需要的规则，保留你现有的 Quantumult X（QX）配置。

| 脚本 | 默认执行时间 | 运行方式 | 会执行的操作 |
| --- | --- | --- | --- |
| [吉利汽车](#吉利汽车) | 每天 00:03 | QX 远程重写和远程任务，也支持 Node.js 18+ | 点赞、签到、发布用车话题、评论自己的历史动态 |
| [PTTime](#pttime) | 每天 00:08 | QX 远程重写和远程任务 | 当日签到，自动用补签卡补齐前 6 天的漏签 |
| [起点读书](#起点读书) | 每天 00:13 | QX 远程重写和远程任务 | 当日签到，汇总激励任务进度、实际奖励、本周收益和积分 |

> **手动运行也会执行真实操作。** 吉利默认每天公开发布一条动态和一条评论。只需要签到时，请先[关闭社区任务](#吉利社区任务)。PTTime 每补一天消耗 1 张补签卡，一次运行最多消耗 6 张。即使今天已签，仍会检查补签。

## 安装前

1. 在 QX 中启用重写和 MITM，确保设备已安装并信任自己生成的 QX 证书。
2. 将下面所需的规则分别合并到已有的 `[rewrite_local]`、`[task_local]` 和 `[mitm]` 段。已有同名任务或旧规则时，替换旧条目，避免重复执行。
3. **保留原有的 `hostname`**，把新增域名用英文逗号追加到同一行。三个脚本都安装时，需要加入 `app.geely.com, api-gw-toc.geely.com, m.pttime.org, h5.if.qidian.com, magev6.if.qidian.com`。

## 吉利汽车

[geely.js](geely.js) 的重写和定时任务都从 GitHub 加载，无需下载本地副本。如果之前使用本地任务，只需替换 `[task_local]` 中的吉利汽车签到任务，保留原有重写和登录信息。

```ini
[rewrite_local]
^https?:\/\/app\.geely\.com\/my\/(?:getMyCenterCounts|getActionPost)(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/geely.js
^https:\/\/(?:api-gw-toc|app)\.geely\.com\/api\/v2\/topicContent\/queryMy(?:\?.*)?$ url script-request-header https://raw.githubusercontent.com/xqy0213/qx/master/geely.js

[task_local]
3 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/geely.js, tag=吉利汽车签到, enabled=true

[mitm]
hostname = app.geely.com, api-gw-toc.geely.com
```

登录吉利汽车 App，进入「我的」。收到「已获取 Token」提示后，如果还提示缺少用户 ID，进入「我的动态」下拉刷新一次。QX 将登录信息保存在 `geely_val`。

脚本从「我的动态」随机抽取一条，已点赞则先取消再重新点赞。列表为空、无法确认点赞状态或点赞失败时，本次不签到。取消后重新点赞失败，当天重跑会优先补赞。签到后执行已开启的社区任务，并查询连续签到天数和能量体。

### 吉利社区任务

**发布和评论默认都开启。** 远程脚本更新后，已有的默认定时任务也会执行这两项操作。签到失败时不会发言。当日已签到时，重跑只处理尚未完成的社区任务。

- **发布动态**时，脚本按北京时间轮换 31 条用车话题。例如「车机首页只能留三个快捷入口的话，大家会选哪三个？」
- **评论动态**时，从本人今天之前的可见动态中随机选一条，按话题搭配短评。只选 `auditStatus=2`、`machineAuditStatus=1` 且 `isVisible=true` 的记录。待审核、隐藏、状态不明、当天发布的动态都跳过。没有符合条件的记录就不评论。
- **重复运行**时，脚本按本机保存的账号进度跳过已提交的任务。接口明确返回失败时，下次运行可单独补做。提交后遇到超时或中断，当天不会自动重发，请到 App 核实。「已提交」仅代表接口已接受，审核结果和任务奖励以 App 为准。请勿在多台设备上为同一账号重复配置。

在 QX 的定时任务 URL 后添加参数即可关闭相应功能。只替换原任务，保留重写规则，避免配置多个并行任务。

| 想保留的操作 | 任务 URL 末尾的参数 |
| --- | --- |
| 点赞、签到、发布、评论 | 无 |
| 点赞、签到、评论 | `#publish=0` |
| 点赞、签到、发布 | `#comment=0` |
| 仅点赞和签到 | `#publish=0&comment=0` |

仅点赞和签到的完整任务行如下。

```ini
3 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/geely.js#publish=0&comment=0, tag=吉利汽车签到, enabled=true
```

### 青龙或 Node.js

仅适用于 [geely.js](geely.js)。使用 Node.js 18 或更高版本，无需安装第三方依赖。在青龙或运行环境中设置 `geely_val`，值为以下 JSON，替换其中的占位内容。

```json
{
  "token": "登录令牌",
  "devicesn": "设备号",
  "userId": "请求头 gl_user_id 的值",
  "appVersion": "4.0.0"
}
```

`userId` 必须保留双引号，避免长数字丢失精度。`appVersion` 可省略。在 `geely_val` 中加入 `"publish": false` 可关闭发布，加入 `"comment": false` 可关闭评论。执行 `node geely.js`，运行进度保存在当前工作目录的 `box.dat` 中。

## PTTime

[pttime.js](pttime.js) 的重写和定时任务都从 GitHub 加载，无需下载本地副本。

```ini
[rewrite_local]
^https:\/\/m\.pttime\.org\/api\/auth\/login(?:\?.*)?$ url script-response-header https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js
^https:\/\/m\.pttime\.org\/api\/(?:auth\/me|attendance)(?:\?.*)?$ url script-request-header https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js

[task_local]
8 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/pttime.js, tag=PTTime签到, enabled=true

[mitm]
hostname = m.pttime.org
```

在浏览器中登录 [PTTime](https://m.pttime.org/attendance)。已经登录的用户直接刷新签到页即可。首次保存成功会提示「已更新登录信息」。Cookie 和浏览器标识保存在本机 `pttime_val`，无需在脚本中填写密码。

脚本以站点返回的近 7 天记录为准。今天未签时先签到，再从昨天到 6 天前逐日检查，只补未签且站点允许补签的日期。每次操作后都会核对结果。卡数不足或未知时停止补签，日期异常或未确认成功时停止后续操作。

## 起点读书

重写和定时任务都从 GitHub 加载 [qidian.js](qidian.js)。将以下配置合并到 QX。

```ini
[rewrite_local]
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v3\/checkin\/getcurrentweekcheckininfo(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/h5\.if\.qidian\.com\/argus\/api\/v2\/video\/adv\/mainPage(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js
^https:\/\/magev6\.if\.qidian\.com\/argus\/api\/v1\/video\/adv\/finishWatch(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js

[task_local]
13 0 * * * https://raw.githubusercontent.com/xqy0213/qx/master/qidian.js, tag=起点读书每日福利, enabled=true

[mitm]
hostname = h5.if.qidian.com, magev6.if.qidian.com
```

登录起点读书 App，打开「福利中心」并刷新。首次出现「已更新登录信息」后，可手动运行一次任务检查结果。QX 将当前账号的 Cookie、浏览器标识和配套 App 请求头保存在本机 `qidian_val`，切换账号后请重新刷新。

任务先查询本周记录。今天已签时直接显示当天奖励，未签时只提交一次，再核对同一账号当天的记录。脚本不补签、不抽奖、不兑换，也不消耗点币。若提交超时或复查未确认，请先在 App 查看结果。

**查看每日福利**

- 签到确认后，定时或手动运行都会查询福利中心，显示激励任务完成数、剩余数、本周收益、本周积分收益和可用积分。福利查询失败时仍显示已确认的签到结果。
- 在 App 内正常完成激励广告，返回福利中心。QX 读取成功结算响应，等福利中心刷新后推送汇总。进度不变且没有新奖励时，重复刷新不会重复推送。脚本不会代看广告或提交观看记录。
- 本机 `qidian_welfare` 按当前账号和北京时间当天记录奖励。同名奖励合并计数，积分相加。启用前或重写未捕获的奖励无法补录，任务进度和本周收益仍以福利中心为准。

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 打开页面没有提示 | 检查重写和 MITM 是否启用、对应域名是否已合并。刷新目标页面后查看重写日志。PTTime 登录信息未变化时只写日志。 |
| QX 无法加载远程脚本 | 检查任务是否使用上面的完整 URL，并在设备浏览器中打开该 URL，确认能看到脚本源码。 |
| PTTime 提示登录失效或没有返回 JSON | 在浏览器重新登录并刷新签到页，确认页面正常后再运行。 |
| PTTime 仍有漏签 | 查看日志中的剩余卡数和站点是否允许补签。超出近 7 天范围的日期不会补签。 |
| 起点提示登录失效、访问受限或验证 | 在 App 刷新福利中心以更新会话。脚本不会生成新的 SDK 签名，若仍需验证，请在 App 内完成签到。 |
| 起点有任务进度但没有奖励明细 | 检查 `magev6.if.qidian.com` 是否已加入 MITM，`finishWatch` 重写是否生效。完成新广告后查找「收到奖励」日志，再刷新福利中心或手动运行任务。 |

分享日志前请检查并遮盖敏感信息。不要上传 Token、Cookie、HAR 抓包、`box.dat`、个人订阅地址、证书或口令。

## 离线测试

在仓库根目录执行以下命令。测试使用模拟请求，不会访问真实账号或消耗补签卡。

```sh
node --test test/geely.test.js test/pttime.test.js test/qidian.test.js
```
