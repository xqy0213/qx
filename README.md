# Quantumult X 签到脚本

按需安装吉利汽车或 PTTime。下面只提供各脚本需要的规则，保留你现有的 Quantumult X（QX）配置。

| 脚本 | 默认执行时间 | 运行方式 | 会执行的操作 |
| --- | --- | --- | --- |
| [吉利汽车](#吉利汽车) | 每天 00:03 | QX 远程重写、本地任务，也支持 Node.js 18+ | 随机点赞一条自己的动态，成功后签到 |
| [PTTime](#pttime) | 每天 00:08 | QX 远程重写和远程任务 | 当日签到，自动用补签卡补齐前 6 天的漏签 |

> **手动运行也会执行真实操作。** 吉利抽到已赞动态时会先取消再重新点赞。PTTime 每补一天消耗 1 张补签卡，一次运行最多消耗 6 张。即使今天已签，仍会检查补签。

## 安装前

1. 在 QX 中启用重写和 MITM，确保设备已安装并信任自己生成的 QX 证书。
2. 将下面所需的规则分别合并到已有的 `[rewrite_local]`、`[task_local]` 和 `[mitm]` 段。已有同名任务或旧规则时，替换旧条目，避免重复执行。
3. **保留原有的 `hostname`**，把新增域名用英文逗号追加到同一行。两个脚本都安装时，需要加入 `app.geely.com, api-gw-toc.geely.com, m.pttime.org`。

## 吉利汽车

下载 [geely.js](https://raw.githubusercontent.com/xqy0213/qx/master/geely.js)，以同名文件保存到「我的 iPhone」或 iCloud 云盘下的 `Quantumult X/Scripts/`。重写从 GitHub 加载，**定时任务使用本地文件**，升级时记得替换本地副本。

```ini
[rewrite_local]
^https?:\/\/app\.geely\.com\/my\/(?:getMyCenterCounts|getActionPost)(?:\?.*)?$ url script-response-body https://raw.githubusercontent.com/xqy0213/qx/master/geely.js
^https:\/\/(?:api-gw-toc|app)\.geely\.com\/api\/v2\/topicContent\/queryMy(?:\?.*)?$ url script-request-header https://raw.githubusercontent.com/xqy0213/qx/master/geely.js

[task_local]
3 0 * * * geely.js, tag=吉利汽车签到, enabled=true

[mitm]
hostname = app.geely.com, api-gw-toc.geely.com
```

登录吉利汽车 App，进入「我的」。收到「已获取 Token」提示后，如果还提示缺少用户 ID，进入「我的动态」下拉刷新一次。QX 将登录信息保存在 `geely_val`。

脚本从「我的动态」全部记录中随机抽取一条。列表为空、无法确认点赞状态或点赞失败时，本次不签到。取消原赞后如果重新点赞失败，当天重跑会优先给同一条动态补赞。签到成功后查询连续签到天数和能量体，按北京时间记录进度，当天再次运行会跳过。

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

`userId` 必须保留双引号，避免长数字丢失精度。`appVersion` 可省略。执行 `node geely.js`，运行进度保存在当前工作目录的 `box.dat` 中。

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

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 打开页面没有提示 | 检查重写和 MITM 是否启用、对应域名是否已合并。刷新目标页面后查看重写日志。PTTime 登录信息未变化时只写日志。 |
| 吉利提示找不到脚本或没有新版日志 | 检查 `Quantumult X/Scripts/geely.js` 是否存在且为最新版。只更新远程重写不会更新本地定时任务。 |
| PTTime 提示登录失效或没有返回 JSON | 在浏览器重新登录并刷新签到页，确认页面正常后再运行。 |
| PTTime 仍有漏签 | 查看日志中的剩余卡数和站点是否允许补签。超出近 7 天范围的日期不会补签。 |

分享日志前请检查并遮盖敏感信息。不要上传 Token、Cookie、HAR 抓包、`box.dat`、个人订阅地址、证书或口令。

## 离线测试

在仓库根目录执行以下命令。测试使用模拟请求，不会访问真实账号或消耗补签卡。

```sh
node --test test/geely.test.js test/pttime.test.js
```
