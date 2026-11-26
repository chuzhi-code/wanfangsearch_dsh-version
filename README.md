# 万方文献检索插件

在对话里直接调用万方数据开放平台的文献接口：检索中文文献、统计发文趋势、核对拟引用文献的真实性与可访问性。

## 安装

### 从 GitHub 安装

仓库地址：<https://github.com/chuzhi-code/wanfangsearch_dsh-version>

1. **Web**：**Plugins → Add plugin** 里粘贴仓库地址
   `https://github.com/chuzhi-code/wanfangsearch_dsh-version`；
2. **交给 Agent**：执行 `plugin_manager` 的 `install_bundle`，`target` 传
   `github:chuzhi-code/wanfangsearch_dsh-version`。

仓库里只有源码，不含 AppKey。安装后插件行显示 `active`，5 个工具即可调用；首次使用前按下面「使用前提」配置 AppKey。

### 从本地目录安装

这是 DeepSeek Harness 的本地 bundle（Host 插件），三种安装方式任选：

1. **目录安装**：在 DSH 的 **Plugins → Add plugin** 里选择本目录；
2. **交给 Agent 安装**：对本目录执行 `plugin_manager` 的 `install_bundle`，`target` 传目录绝对路径；
3. **压缩包安装**：`pnpm pack` 得到的 `.tgz` 也可作为 `install_bundle` 的 `target`（需绝对路径）。

安装后插件在 profile 中启用，提供 5 个工具并注入一段触发指引（`tool:wanfang`）。首次使用前需要按下面「使用前提」配置 AppKey。

### 目录必须固定，不要放进工作区

本插件当前固定在：

```
C:\Users\admin\Documents\deepseek-harness\default-workspace\dsh-wanfang
```

与 `grill-me`、`test-case-writer` 等本地插件放在同一层，理由：

- `install_bundle` 以 `link:` 方式把本目录挂进 profile 的 `node_modules/@local/dsh-wanfang`，
  DSH 启动时按这个路径解析插件。目录一旦随工作区搬家或改名，链接就指向不存在的路径，
  插件从「已安装」变成加载失败——**工具全部消失**，而 profile 里还留着失效记录；
- 路径保持纯 ASCII。此前把目录放在含「知识库连接测试」的工作区里，`link:` 记录曾被写成乱码
  （`鐭ヨ瘑搴撹繛鎺ユ祴璇?dsh-wanfang`），同样会加载失败。

```powershell
# 检查当前链接是否还有效（应为 True）
Test-Path 'C:\Users\admin\.dsh\profiles\desktop\node_modules\@local\dsh-wanfang\package.json'
```

> 运行环境：DSH 桌面版（Host 侧插件，只用 Node 内置模块，无需构建）。

### 搬家后如何重连

目录一旦换了位置（或发现工具消失），按三步恢复，不需要重启 DSH：

1. 确认新目录存在且路径为纯英文；
2. `plugin_manager` 的 `remove_bundle`，`target` 传 `@local/dsh-wanfang`（清掉旧的 `link:` 记录）；
3. `plugin_manager` 的 `install_bundle`，`target` 传新目录绝对路径。

成功后 `package.json` 的 `dsh.profile.bundles` 会重新出现 `@local/dsh-wanfang`，插件行回到
`active`，工具即刻可用。直接对同一路径重复安装会返回 `already-installed`，所以第 2 步不能省。

AppKey 存在本目录的 `wanfang.local.json`（已在 `.gitignore` 里），随目录一起搬迁即可；用 `.tgz`
安装时插件是 profile 里的独立副本，升级要重新打包再 `remove_bundle` + `install_bundle`。

## 五个工具

| 工具 | 作用 |
| --- | --- |
| `wanfang_search` | 按关键词或 PQ 检索式检索，支持资源库、年份区间、OA/全文过滤、排序、翻页 |
| `wanfang_trend` | 逐年统计命中数量，给出峰值年、首末变化、按资源库合计 |
| `wanfang_detail` | 按 ID 取单篇文献的完整元数据 |
| `wanfang_verify` | 逐条核查参考文献是否真实存在、题录字段是否一致、能否访问 |
| `wanfang_setup` | 查看或写入 AppKey、接口地址 |

## 触发条件

本插件没有自动监听，也没有定时触发；它靠「工具描述 + 一段 system prompt 指引」（段名 `tool:wanfang`）让模型在合适的时候选用。当前规则分两类场景：

**一、检索与统计**

- 要检索中文文献：期刊论文、学位论文、会议论文、专利、标准、科技成果、法律法规、科技报告、地方志 → `wanfang_search`；
- 要按主题、刊物、机构、作者统计逐年发文量或趋势 → `wanfang_trend`；
- 要单篇完整元数据（导师、授予单位、基金、DOI 等）→ `wanfang_detail`；
- 用户点名「万方」「中文文献库」「中文核心期刊」「学位论文库」。

**二、论文写作与引用**

- 写论文、整理参考文献、给文档补引文、核对「这条文献是不是真的」「这篇能不能拿到」→ **必须** 用 `wanfang_verify` 逐条核查（必要时先用 `wanfang_search` 定位）；
- 只采用核查通过的题录、作者、年份、刊名、DOI；**禁止**凭记忆编造任何文献字段；
- 万方未检索到 ≠ 不存在：如实说明并建议交叉核对，不得断言文献不存在；
- 输出引用时附万方详情页链接，并标注可访问性（开放获取 / 需机构订阅 / 仅题录）。

**不适用**：新闻时事、网页信息、产品资料、英文开放网络内容、代码或系统操作；这类用 `web_search` 或对应工具。

**兜底**：检索为空或过少时改写 PQ 检索式重试（改 `Title:` 限定、放宽年份、去掉 `open_access_only`），不要用网页搜索冒充文献库检索。

## 论文写作时的典型流程

1. 先把拟引用的条目列成 `items`（每条至少给 `title`，最好同时给 `author/year/source/doi`）；
2. 调 `wanfang_verify`，得到每条的状态：`verified` / `inconsistent` / `likely` / `not_found`；
3. `inconsistent` 按库中记录更正字段后再引用；`likely` 人工确认；`not_found` 换关键词复核或改用其它数据库；
4. 定稿时用核实后的题录 + DOI + 详情页链接，并按可访问性标注（OA 可直接访问，其它需机构订阅）。

工具不会替用户生成卷期页码：万方返回里有 DOI、刊名、年份、页码字段时才使用，缺失的字段如实留空。

## 使用前提：万方开放平台 AppKey

1. 用浏览器登录 <https://ai.wfdata.com/>；
2. 进入「API 广场」，订阅「万方文献检索」；
3. 到「我的订阅」（<https://ai.wfdata.com/subscriptions>）创建 AppKey，格式为「应用ID_随机串_校验码」，需要完整复制；
4. 把 AppKey 交给助手执行 `wanfang_setup` 的 `set_key`，或自行写入插件目录下的 `wanfang.local.json`：

```json
{ "appKey": "<你的 AppKey>" }
```

也可用环境变量 `WANFANG_APP_KEY`。`wanfang_setup` 的 `status` 会显示当前值来自 config、env 还是文件。

## 检索语法

- 纯关键词：`人工智能 医学影像`；
- 字段限定：`Title:人工智能`、`Creator:张三`、`KeywordForSearch:影像`、`PeriodicalTitle:中华医学杂志`；
- 布尔组合：`(人工智能 AND 医学) OR 影像组学`；
- 短语：`Title:"深度学习"`。

年份、OA、全文过滤由工具参数生成附加子句，`extra_pq` 可再叠加任意 PQ 条件。

## 已知限制

- 不提供全文下载：万方的全文下载是需单独订阅的接口，本插件未接入，只返回万方详情页链接；
- 核查范围是万方收录的中文文献；外文文献或其它数据库条目可能查不到，此时状态为 `not_found`，不代表文献不存在；
- 每次 `wanfang_trend` 会产生「年份数」次请求，默认最近 10 年、最多 30 年，默认不含仍在入库的当年；
- 跨库同时检索时字段集取精简公共集（题名、作者、年份、摘要、全文标记）；
- 不抓取网页、不绕过权限校验。
