# X-Dir 发布流程 · Gitee/GitHub 双端 Release（2026-11-11 定案）

> v0.1.7 实发双端验证通过。触发规则见 `AGENTS.md` §9：用户说「发布新版本」即按本文档全自动执行。
> 双端分工：**Gitee 走浏览器自动化**（API v5 会被 WAF 拦截；浏览器同源会话不受影响），
> **GitHub 走 API**（直连无障碍，令牌已持久化）。

## 0. 前置条件（一次性，已就绪勿重复配置）

| 项 | 状态 | 说明 |
|---|---|---|
| GITHUB_TOKEN | ✅ setx 持久化于用户环境变量 | Fine-grained PAT：仅授权 `wwc9/x-dir`，`Contents: Read and write`；脚本运行时从注册表注入进程，不落盘不回显 |
| Gitee 登录态 | ✅ ZCode 内置浏览器已登录 | 登录态常驻；失效时在浏览器面板手动重登一次 |
| 更新签名私钥 | ✅ tools/keys/xdir_updater.key | gitignored，换机器发布须先恢复，否则 tauri build 签名失败 |

## 1. 版本与标签（先于一切产物）

1. `node tools/bump-version.mjs <新版本号>` 改五处版本号；`update.json` 填本次 notes 与 summary（中文事实数据源）。
   随 bump 一并执行 `node tools/gen-update-history.mjs` 重建 `src/lib/updateHistory.ts`
   （设置 → 更新历史的数据源：扫 `dist-release/v*/release-notes.md`，无说明的早期版本走脚本内
   EXTRA 映射），生成物与 bump 同提交入库。**防漂移校验**：生成器数据源 `dist-release/` 不入库
   （.gitignore），换机器重跑会清空/缩水生成物——提交流水线加一步
   `node tools/gen-update-history.mjs && git diff --exit-code src/lib/updateHistory.ts`
   （有 diff = 本机数据源与他人版本漂移，须先核实再入库）；`updateHistory.test.ts` 对首版
   只做结构性断言（版本降序），不锁死具体版本号，重跑生成器不会红 CI（2026-12-07 审查定案）。
2. 全绿校验：`npx vitest run` + `cargo test` + `npm run build` + `cargo check`。
3. 提交 → `git push origin main`（双端）→ `git tag vX.Y.Z` → `git push origin vX.Y.Z`。
   **tag 必须先到远端**：Gitee 发行版页面的标签框按远端已有标签校验，GitHub API 也按已有 tag 挂接。

## 2. 构建产物：`tools/build-release.ps1`

```powershell
powershell -ExecutionPolicy Bypass -File tools/build-release.ps1
```

产出四件到 `dist-release/v<版本>/`：`X-Dir_vX.Y.Z_x64-setup.exe`（+ `.sig`）、
`x-dir_vX.Y.Z_portable.zip`、`SHA256SUMS.txt`、`latest.json`（minisign 签名，url 指向 Gitee 附件直链）。
NSIS 首次打包需下载工具链，国内网络易超时——脚本会降级只出便携包并给出提示。
⚠ 产物目录重建时 **release-notes.md 豁免清理**（2026-12-19 修复）：发行说明是
gen-update-history 的数据源且先于本脚本定稿，v0.9.1 的说明曾被整目录删除导致
生成器跳过该版本、更新历史缩水——脚本现先备份该文件、清完即还原。

## 3. 发行说明 `release-notes.md`（双端同源，分类编号 + 双语）

写到 `dist-release/v<版本>/release-notes.md`，**格式硬性要求（2026-11-12 用户确认版式）**：
✨ 新增 New / ⚡ 改进 Improved / 🐛 修复 Fixed 三段分类编号，**段标题双语**；
编号全局连续（新增从 1、改进接续、修复接续）；内容简洁明了——每条 =
**加粗双语短标题（中文 + 英文同体）** + 中文一句话，下一行缩进 3 空格附英文描述行
（与条目同段渲染；英文行不机械直译，按凝练口径重写）。
**贡献者致谢（2026-12-09 定案）**：条目由社区用户建议直接催生时，标题尾部
必须致谢：`**标题 Title（感谢@名字）**`——全角括号 + @ + 昵称原样照写
（含空格不省略，如 `（感谢@雪之下 路漫漫）`）；同一条目对应多人建议时并入
同一括号、顿号分隔：`（感谢@a、@b）`。只给建议催生的条目致谢（其他来源
需求与纯内部改进不加）；**未实现的建议不入三段**（规划项待实现落地的那一版
随条目致谢）。致谢随条目全链路流转：发行页与 update.json notes 原样带出；
应用内设置 → 更新历史以主题色单独标记（splitNoteCredit 拆分）；EN 侧由
gen-update-history 译作 `(Thanks @x)` 拼在短标题尾部。
定稿范本（v0.1.9，2026-11-12 用户确认）：

```markdown
## ✨ 新增 New

1. **更新完成自动重启 Auto-Relaunch** —— 一键更新装完新版后自动拉起应用，已在运行则不重复打开
   The app restarts itself once the update finishes installing, and never opens a second instance
2. **更新完成感知提示 Update Notice** —— 静默更新完成后灵动岛提示「已更新到新版本，配置全部保留」
   After a silent update, the island bubble confirms the new version with config fully kept

## ⚡ 改进 Improved

3. **开源文档体系整理 Docs Overhaul** —— 贡献者文档重构为分域结构，新增文档总索引与依赖合规清单
   Contributor docs are reorganized by domain, adding a docs index and a dependency compliance list

## 🐛 修复 Fixed

4. **剪贴板图片缩略图变形发糊 Thumbnail Sharpness** —— 缩略图改为等比缩放不裁切，高清源不再放大发虚
   Clipboard image thumbnails now keep their aspect ratio, without cropping or upscale blur
5. **剪贴板浮窗快捷键冲突 Hotkey Conflict** —— 搜索框不再吞掉 1-9 取条、空格勾选等列表快捷键，Esc 随时返回列表模式
   The clipboard search box no longer swallows list shortcuts like 1–9 and Space; Esc returns to list mode
```

**内容口径（2026-11-19 用户定案）：发行说明永远相对上一个 release（上一版发布版本）撰写。**
「上一个 release」= 最近一次对外发布的版本，锚点两处必须一致：其 git tag（如 `v0.2.0`）
与上一版发行说明 `dist-release/v<上一版>/release-notes.md`。本版三段（✨新增/⚡改进/🐛修复）
逐条回答「**相对该版本**新增了什么、改进了什么、修复了什么」，基线 =
`git log <上一release的tag>..HEAD` 变更全集。硬性约束：
- 上一 release 发行说明已收录的条目**不得重复出现**（跨版本持续演进的功能写增量差异，不重述全貌）；
- 取材 = 该区间提交记录 + `update.json` notes，按「用户可感知」口径精炼改写——
  纯内部工程改动（CI/规范审计测试/docs/设计预览稿/重构过程）不单列，并入相关条目或省略；
- 撰写前先通读上一 release 的 notes 做去重对照，再按三段归类编号。

历史版本（v0.1.7/0.1.8：单语短标题，英文行带独立粗标题）不回溯改写。

**版本简介块（2026-12-19 用户需求「更新简介在 Gitee/GitHub 发行页、关于浮窗、更新历史都展示」）**：
release-notes.md 文件头固定两行 blockquote（三段之前）——
`> **📌 本版简介**：中文一句话` 与 `> **📌 Summary**: English one-liner`——
随描述全文在双端发行页展示；`gen-update-history.mjs` 解析为 updateHistory 条目
`summary: { zh, en }`（设置 → 更新历史版本块头部渲染）；同文填入 `update.json` 的
`summary` 字段（关于浮窗更新区有新版时于版本号行下展示，已最新时回查 UPDATE_HISTORY
本版 summary）。简介 = 全版一句话总括（约 60–80 字，非条目重复清单），与三段条目
一起在 bump 阶段定稿。

> **update.json notes 前缀约定（2026-11-12）**：notes 每条以分类标签开头（`✨ 新增 ` /
> `⚡ 改进 ` / `🐛 修复 `，与三段同名），关于浮窗按前缀分组渲染出与发行说明同构的三段。
> notes 保持 string[] 不变——旧版应用的解析器是严格 Vec<String>，换结构会让旧版检查
> 更新解析失败；旧面板平铺显示前缀亦可读。条目正文 = 「双语短标题 —— 描述」，与发行
> 说明中文行逐字同源；面板按「——」前加粗，双语标题一体加粗。

## 4. Gitee 端：浏览器自动化（ZCode 内置浏览器，IAB）

已验证事实：API 直调（curl/node fetch）被 WAF 拦；页面内同源 XHR 与 DOM 操作完全正常；
上传控件是 **Dropzone.js**（`#releaseDropzone`），`autoProcessQueue=false`（注入后必须手动 `processQueue()`）；
IAB 不支持原生文件选择器 → **页面内分块注入**（512KB/块；单块 ≥2.6MB 的 base64 会打断桥接）。

1. 校验登录态：开 `https://gitee.com/wwc9/x-dir`，banner 出现头像/「管理」即已登录（未登录 → 打开 `/login` 请用户手动登录）。
2. 打开 `https://gitee.com/wwc9/x-dir/releases/new`；标签框输入 `vX.Y.Z`，出现「验证正确，选择了一个非发行版的标签」即通过。
3. 标题填 `X-Dir vX.Y.Z`；描述框填 `release-notes.md` 全文（`getByRole("textbox", { name: "描述此发行版" }).fill()`，回读校验）。
4. 附件注入（每件文件）：
   - 页面初始化缓冲 `window.__upFiles.<key> = { name, type, chunks: [] }`；
   - node 侧读文件按 512KB 切块 base64，逐块 `evaluate` 推入并校验序号回执；
   - 页面内 `atob` 还原拼接为 `Uint8Array` → `new File(...)` → `Dropzone.forElement("#releaseDropzone").addFile(file)`；
   - 全部 `addFile` 后 `dz.processQueue()`，轮询 `dz.files` 直到 4 件全 `success`。
   顺序建议：先传 `SHA256SUMS.txt` + `latest.json`（小件验证管线），再传 exe、zip。
5. 点「创建发行版」→ 落地 `releases/tag/vX.Y.Z` → 页面快照校验四条 `releases/download/vX.Y.Z/...` 直链 + 描述三段齐全；
   页面内 `fetch(直链, {method:"HEAD"})` 验 200 且 `content-length` 与本地产物一致。

## 5. GitHub 端：API（脚本 `tools/publish-release.ps1`）

```powershell
powershell -ExecutionPolicy Bypass -Command "$env:GITHUB_TOKEN=[Environment]::GetEnvironmentVariable('GITHUB_TOKEN','User'); & 'E:\Code\AIProject\x-dir\tools\publish-release.ps1'"
```

- `GITEE_TOKEN` 未设置 → 自动跳过 Gitee 段只跑 GitHub（REST 建 Release + `uploads.github.com` 传 assets）。
- 发行说明自动读 `dist-release/v<版本>/release-notes.md`（§3 的文件，双端同款）；缺省回退 `update.json` notes 平铺列表。
- 上传 3 件 assets：setup.exe / zip / SHA256SUMS.txt（**latest.json 不上传 GitHub**——更新清单走仓库 raw 端点，下载直链指向 Gitee）。
- 已挂 tag 时 Release 直接挂到该 tag；`target_commitish` 仅在 tag 不存在时生效。
- 验收：`GET /repos/wwc9/x-dir/releases/tags/vX.Y.Z`（匿名即可）校验 body 三段 + assets state=uploaded、size 与本地一致。

## 6. 收尾：更新清单入库

1. `cp dist-release/v<版本>/latest.json latest.json`（新签名 + 新 pub_date，url 与 Gitee 直链一致）。
2. 提交推送双端 → updater 端点（`raw.giteeusercontent.com`/`raw.githubusercontent.com` 的 `main/latest.json`）即刻生效。
3. 终验：两个 raw 端点 curl 出的 `pub_date`/`signature` 与 `dist-release` 内文件一致。
   ⚠ Gitee 侧必须 curl 配置中的 CDN 端点本身（`raw.giteeusercontent.com/wwc9/x-dir/raw/main/latest.json`，
   见 §7「发版后一键更新通道不可用」坑）——302 跳转链验通 ≠ CDN 缓存已翻新；CDN 若还吐
   旧版本，等 TTL 过期后重验，期间用户一键更新会误报「更新通道数据延迟」。

## 7. 已知坑速查（全部实战踩过）

| 坑 | 结论 |
|---|---|
| Gitee API v5 被 WAF 拦 | 弃用 API，走浏览器同源会话（本文 §4） |
| IAB 单块 evaluate 载荷过大 | 512KB/块安全；≥2.6MB base64 报 "broker response id mismatch" |
| 分块注入 atob 报 "not correctly encoded"（2027-01-02 v0.11.0 实战） | **切块必须切在 base64 串上**，不能切原始字节——512KB 字节块 mod 3 = 2，每块尾带 `=` 填充，拼接后流中段出现非法填充（单块小文件不暴露，多块必炸）；Node 侧 `buf.toString("base64")` 后按 512KB 切串、页面内 `chunks.join("")` 一次 atob 即可。注入后逐块可先比长度+首尾指纹，重组失败先查这个 |
| Dropzone 卡 queued | `autoProcessQueue=false`，注入后手动 `dz.processQueue()` |
| PS5.1 `Get-Content -Raw` 污染 JSON | 返回值带 PSPath 等注解属性被 `ConvertTo-Json` 序列化 → GitHub 422；必须 `[IO.File]::ReadAllText` |
| PS5.1 读中文文件 | 一律 `-Encoding UTF8`；写 curl 直读的临时文件用无 BOM UTF-8（BOM 令 updater JSON 解析失败） |
| updater notes 类型 | latest.json 的 `notes` 必须是字符串（数组会 `invalid type: sequence` 检查即败） |
| 更新后应用不自动重开（2026-11-15 实战排障 v0.1.9→v0.2.0） | 三因叠加：① updater 插件 Windows 安装 = 拉起安装器后 `std::process::exit(0)`，前端 `relaunch()` 永远执行不到，重启只认 NSIS 模板 `.onInstSuccess` 的 `/R`；② vendor 模板的「双击静默直通」只判 `${Silent}`，把插件 Passive 调用（`/P /UPDATE /R /ARGS`）的 `/R` 剥没了——直通条件必须加 `$PassiveMode != 1`、`$UpdateMode != 1`；③ 看门狗按 build 产物名找安装器进程，而插件落盘临时名 = `X-Dir-{版本}-installer.exe`，口径不符从未命中——通配匹配 + 全程写 `config/update-watchdog.log`（修复回归：`tools/update-selftest.ps1` 全链路自测） |
| NSIS 直通的自启 Exec 失败 | 注册表 `InstallLocation` 是 ARP 兼容的**带引号写入**，读回直接拼路径 = 不存在的路径；启动前剥引号 |
| updater 端点必须 https | 插件默认拒绝 http 端点——`PluginInitialization("updater", "...must use a secure protocol")`，**应用启动即崩（0xC0000409，无任何日志）**；本地自测的 127.0.0.1 端点须在测试构建的 `--config` 覆盖里加 `dangerousInsecureTransportProtocol: true`（见 tools/update-selftest.ps1），生产恒 https 不受影响 |
| 发版后一键更新「通道不可用」（2026-12-18 v0.9.1 实战） | Gitee raw CDN（raw.giteeusercontent.com）对恒定 URL 有 TTL 旧缓存窗：updater 插件拿到旧清单（version ≤ 当前）→ `check()` 返回 None → 前端误弹「通道不可用」，而关于浮窗版本卡片走 update.json 通道已见新版——两路撕裂即指纹。根治 = 三处端点带缓存穿透（tauri.conf.json 用 `?appver={{current_version}}` 模板、update.rs/cli_check.rs 用 `concat!(…, "?appver=", env!("CARGO_PKG_VERSION"))`）——每版本号一个缓存键，缓存条目只可能在对应版本存在期间被抓取，内容必 ≥ 该版本；残余窗口仅「发布推送后同一 TTL 内重复检查」自愈。终验必须 curl **配置中的 CDN 端点本身**（带 `/raw/` 路径的 raw.giteeusercontent.com 直链），`gitee.com/<owner>/<repo>/raw/main/…` 是 302 跳转链，验它不代表 CDN 端点已翻新 |
| PS5.1 跑含中文的 .ps1 工具脚本 | 必须存成 **UTF-8 with BOM**（无 BOM 被按 GBK 解析，中文吃掉闭合引号 → 满屏解析错误） |
| Gitee 编辑已有发行版（2026-12-19 批量补简介实战） | 编辑页 = `/releases/<tag>/edit`，描述框 `textbox "描述此发行版"` + 保存钮 `button "更新"`；页面是**双 textarea**（可见编辑器 + 隐藏 `name=release[description]` 提交域，fill 会同步两域）；goto 停留约 1 分钟的页面后常 `ERR_ABORTED` 卡死——重试一次仍失败就 `tab.close()` 重开新页；保存后发行页有 CDN 缓存旧渲染，**验存以编辑页 textarea 值为准**（含「本版简介」= 已保存） |
| 重新发布同版本号（2026-12-19 v0.9.5 重建实战） | **Gitee 删 tag 级联删除发行版**（GitHub 只是把 release 转回 draft）——重发包时先移 tag 再重建 Gitee 发行版（`/releases/new` 全流程照走）；GitHub 资产换新 = 删旧 assets（DELETE /releases/assets/{id}）→ 重传 → PATCH draft:false 重新发布；已装旧 0.9.5 的用户因版本号相同 updater 不再提示，需手动重下（重发前须向用户如实告知此窗口） |
| exe 未签名 | Release 说明提醒 SmartScreen 弹「未知发布者」选「仍要运行」 |
| 安装版与 dev 版同时运行 | 全局热键（截图/剪贴板）RegisterHotKey 先到先得——热键召唤的是**先启动实例**的浮窗（可能是旧版），表现与最新代码不符时先查是否双实例（`tasklist | findstr x-dir`），开发验证/冒烟前先退出另一实例 |
