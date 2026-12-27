# CLI 接口规范 · X-Dir 命令行参数

> 状态：**v1.13 已实现（2026-12-22，Quicker 接入协议 + views 扩展 + 设置页 Quicker 命令集中分区与协议操作对照）**——解析层 `src-tauri/src/cli.rs`（纯函数 + cargo 单测）、单实例转发与查询监听 `cli_instance.rs`（自实现命名互斥量 + 命名管道，管道/互斥量名按配置根 FNV 哈希隔离；**管道 DACL 限定当前用户 + 拒绝远程客户端；DACL 构建失败时查询类一律拒绝**）、`--check-updates` `cli_check.rs`（复用 update.rs 的 PowerShell 直取通道）、Quicker 协议层 `cli_quicker.rs`（quicker.fileManager v1：`--quicker-fm describe` / `call --request-file`，§3.6）、设置「命令参数」页（`lib/cliArgs.ts` 清单 + 示例按当前 exe 生成，支持复制 / cmd 窗口试运行）；内部保留参数（`--bench` 系 / `--self-update-test`）走 `LAUNCH_ARGS` 原样透传，**解析输入按保留名单剥离（`cli::strip_internal_args`）**
> 目标读者：第三方集成器（Listary / Everything / uTools 等启动器与自动化工具）、脚本作者、本仓库实现者
> 权威性：本文档是对外 CLI 的唯一权威定义；新增/改动参数必须在同一提交内同步本文档、`src-tauri` 解析实现与 §6 对照表
> 决策源：对外集成通道定案为「命令行参数 + 查询模式」（2026-12-07）：打开类能力走启动参数，读取运行中实例状态走查询模式（CLI 进程兼任查询客户端），工具类（更新检查/启动形态/配置隔离）补齐脚本化场景；事件订阅 / COM 自动化对象列为未来预留（§7）

## 1. 设计原则

1. **简单易懂**：参数一律用完整英文单词（`--select`、`--new`、`--get-selection`），不用 Total Commander 式单字母开关（`/O /T /L`），见名知义。
2. **兼容 Windows 命令行惯例**：`--select`、`/select`、`-select` 三种前缀等价，大小写不敏感；取值 `--select=C:\a` 与 `--select C:\a` 等价——Explorer 风格 `/select,…` 模板改个前缀即可迁移。
3. **默认单实例**：不带 `--new` 时复用已运行实例（激活窗口 + 按规则打开），这是现代文件管理器（Files / OneCommander）惯例，也是启动器类集成器的默认期望。
4. **覆盖资源管理器对外能力**：`explorer.exe` 命令行能做到的（打开目录、定位选中、新窗口、接收"打开方式"传参），X-Dir 全部有对应参数；Explorer 经 COM 提供的运行期读取（选中项 / 当前目录）由查询模式提供——查询模式即"CLI 入口 + 实例内监听通道 + stdout 回传"，与单实例转发共用同一通道。完整对照见 §6。
5. **工具类补齐脚本化场景**：版本、更新检查、启动形态、配置隔离等日常工具化参数，语义一律明确到"无实例时行为"与退出码，可直接进 CI / 脚本。

## 2. 用法速览

```
X-Dir.exe [选项] [路径...]

── 打开类 ──────────────────────────────────────
X-Dir.exe                              启动；已有实例则仅激活窗口
X-Dir.exe "C:\Photos"                  打开目录（焦点窗格新标签）
X-Dir.exe "C:\Photos" "D:\Docs"        左、右窗格各开一个
X-Dir.exe --locate "C:\f.txt"          焦点标签定位（当前标签导航过去并选中）
X-Dir.exe --select "C:\f.txt"          新标签定位（打开所在目录并选中）
X-Dir.exe --set-selection a.jpg b.jpg  当前文件夹内设为选中（不导航）
X-Dir.exe --goto "C:\Photos"           焦点窗格焦点标签跳转到指定目录
X-Dir.exe --new "C:\Photos"            强制新实例打开

── 查询类（只读、无副作用，获取运行中实例的状态）──
X-Dir.exe --get-selection              输出焦点窗格选中项（每行一个路径）
X-Dir.exe --get-cwd                    输出焦点窗格当前目录
X-Dir.exe --get-recent-files           最近打开的文件（默认 10 个）
X-Dir.exe --get-recent-folders 5       最近访问的文件夹（[N] 可选，默认 10）
X-Dir.exe --get-open-dirs              全部窗格当前打开的目录（每窗格一行）
X-Dir.exe --get-selection --json       以 JSON 快照输出（全部窗格/标签/选中项）

── 工具类 ──────────────────────────────────────
X-Dir.exe --version                    输出版本号
X-Dir.exe --check-updates              检查更新（只报告，不下载不安装；无实例也可用）
X-Dir.exe --minimized                  最小化启动（配开机自启，不抢焦点）
X-Dir.exe --config "D:\xdir-cfg2"      指定配置根目录启动（多份配置/测试隔离）

── Quicker 接入（quicker.fileManager 协议 v1，§3.6）──
X-Dir.exe --quicker-fm describe        输出能力声明 JSON（协议握手，不启动界面）
X-Dir.exe --quicker-fm call --request-file "C:\Temp\req.json"
                                       执行协议请求（openFolder / reveal / context / views）
```

示例中 `X-Dir.exe` 为主程序可执行名（安装目录由用户安装时选择，集成模板中让用户浏览选择即可）。

## 3. 参数总表

### 3.1 对外参数（v1.2）

| 参数 | 取值 | 作用 |
|---|---|---|
| `<路径>…`（位置参数） | 1 个 | 目录 → 焦点窗格**新标签**打开；文件 → 自动按 `--select`（新标签定位）处理 |
| | 2 个 | 第 1 个 → 左窗格、第 2 个 → 右窗格（文件路径同样按"所在目录 + 选中"落到对应窗格） |
| | ≥3 个 | 仅前两个生效，其余忽略 |
| `--locate <路径>…` | 1..N 个 | **焦点标签定位**（§3.3）：焦点窗格当前标签导航到目标并选中（文件夹目标直接进入），不新开标签；与 `--select` 互斥 |
| `--select <路径>…` | 1..N 个 | **新标签定位**（§3.3）：打开各目标所在目录并选中目标（同父目录合并为一个标签多选）；与 `--locate` 互斥 |
| `--set-selection <名称\|路径>…` | 1..N 个 | **当前文件夹内选中**（§3.3）：焦点窗格焦点标签的当前文件夹中把指定条目设为选中（多选，替换现有选中；不导航不新开标签）；输入文件名或完整路径（取文件名与当前目录匹配，大小写不敏感）；与 `--locate` / `--select` 互斥 |
| `--goto <目录>` | 1 个 | **焦点标签跳转**（§3.3）：焦点窗格焦点标签导航到指定文件夹（替换当前标签内容，不新开标签）；不存在/非文件夹目标在实例内提示；与位置路径 / 定位选中参数互斥 |
| `--new` | 无值 | 忽略已有实例，强制启动新进程；可与路径参数组合（如 `--new "C:\a"`） |
| `--minimized` | 无值 | 打开类修饰：主窗口**最小化启动**且不抢焦点（开机自启场景）；可与路径参数组合；已有实例时被忽略 |
| `--config <目录>` | 1 个目录 | 启动环境：覆盖配置根目录探测链（§6.9 便携化口径），`settings.json` / `workspaces` 等整体切换；仅对本次启动的进程生效，转发时忽略；细则见 §3.5 |
| `--get-selection` | 无值 | **查询模式**：输出焦点窗格选中项的绝对路径，每行一个；无选中输出 0 行。细则见 §3.4 |
| `--get-cwd` | 无值 | **查询模式**：输出焦点窗格当前目录的绝对路径。细则见 §3.4 |
| `--get-recent-files [N]` | 数量可选 | **查询模式**：输出最近打开的文件路径（在 X-Dir 内打开文件时记录：双击 / Enter / 预览 / 搜索结果打开），默认 10 个，钳制 1..=50。细则见 §3.4 |
| `--get-recent-folders [N]` | 数量可选 | **查询模式**：输出最近访问的文件夹路径（与顶栏「最近文件夹」同源 `settings.recentFolders`），默认 10 个，钳制 1..=50。细则见 §3.4 |
| `--get-open-dirs` | 无值 | **查询模式**：输出全部窗格当前打开的目录（每窗格一行，DFS 序 = 视觉左→右）。细则见 §3.4 |
| `--json` | 无值 | 与查询参数或 `--check-updates` 组合使用：改以 JSON 输出（schema 见 §3.4 / §3.5）；单独使用视为参数错误 |
| `--check-updates` | 无值 | **工具类**：检查更新并输出结果（当前版本 / 最新版本 / 是否可更新 / 下载地址）；**独立执行，不需要运行实例**；不下载不安装。细则见 §3.5 |
| `--quicker-fm describe` / `--quicker-fm call` | describe 无值；call 必配 `--request-file <文件>` | **Quicker 接入协议**（quicker.fileManager v1）：`describe` 输出能力声明 JSON；`call` 读取请求文件执行单次协议调用并回执。仅可与 `--config` 组合。细则见 §3.6 |
| `--help`、`-h` | 无值 | 输出用法说明后退出（控制台注意事项见 §8.3）；与其它参数组合时优先执行并忽略其余 |
| `--version` | 无值 | 输出版本号后退出（构建期嵌入版本号，`tauri.conf.json` / `Cargo.toml` 五处同 bump 同值，§8.8） |

### 3.2 内部保留参数（非对外接口，集成器不得依赖）

| 参数 | 用途 |
|---|---|
| `--bench <目录>` | 内存基准模式（跳过会话恢复，2×5 压测布局 + FPS 角标） |
| `--bench-single`、`--bench-3` | 基准 A/B 临时开关（勿进正式流程） |
| `--self-update-test` | 应用更新全链路自测 |

保留参数继续走现有 `LAUNCH_ARGS` 原样透传通道，不进 CLI 解析层。

### 3.3 定位细则（`--locate` / `--select`）

- **`--locate`（焦点标签定位）**：文件目标 = 焦点窗格当前标签导航到所在目录 → 选中 → 滚动至可见；文件夹目标 = 当前标签直接进入该目录；全程不新开标签。多目标同父目录一次导航多选；跨父目录按输入顺序依次导航定位。
- **`--select`（新标签定位）**：单目标打开父目录（新标签）→ 选中 → 滚动至可见；多目标同父目录合并为一个标签多选；跨父目录每个父目录一个标签，按输入顺序排列。
- **`--set-selection`（当前文件夹内选中）**：焦点窗格焦点标签的当前文件夹中，把指定条目设为选中状态（替换现有选中，多选；不导航、不新开标签、不滚动定位）。输入文件名或完整路径（取文件名与当前目录条目匹配，大小写不敏感）；未命中的条目实例内提示不静默。**转发到已运行实例时不激活窗口、不抢焦点**（后台脚本场景；导航类指令仍前置窗口）。
- 位置参数中的文件路径自动按 `--select` 处理（新标签定位）。
- 目标路径不存在：激活/启动后在主窗口内合并提示（多条一并计数），且**不再尝试打开该目标**（所在目录也不打开——由失败探测的字符串切片出的目录不可信），不静默丢弃。

### 3.4 查询模式细则（`--get-*` 系列 / `--json`）

- **只读无副作用**：不激活窗口、不切换标签、不拉起实例——脚本可在任意时机调用。
- **查询面**：`--get-selection`（焦点窗格选中项）、`--get-cwd`（焦点窗格当前目录）、`--get-recent-files [N]` / `--get-recent-folders [N]`（最近记录，数量可选、默认 10、钳制 1..=50）、`--get-open-dirs`（全部窗格当前目录）；可任意组合，一次应答。
- **互斥**：查询参数与位置路径 / `--select` / `--locate` / `--set-selection` / `--new` / `--goto` / `--check-updates` 互斥，组合即参数错误（退出码 1）；`--json` 必须与至少一个查询参数或 `--check-updates` 同用。
- **无运行实例**：报错退出（退出码 2），**不自动启动**。端点档案 pid 已死（实例 crash 残留）同样按「未在运行」报错。
- **超时**：等待实例应答总预算 2 秒，超时报错退出（退出码 2）；连接类失败在预算内快重试。读侧按 PeekNamedPipe 轮询 deadline 实现，假管道（抢注）无法挂死 CLI 进程。
- **行帧上限**：管道单行 1 MiB，超限断连（防本地进程灌数据 OOM）；服务端单客户端读空闲上限 5 秒，配合实例并发上限（64）封顶资源消耗。
- **焦点窗格口径**：实例内最近操作的窗格（与窗口内焦点一致）；`--get-cwd` 取焦点窗格当前活动标签，`--json` 输出全部窗格全部标签。
- **数据源**：最近文件夹 = `settings.recentFolders`（导航收口 `panes.navigate` + 新标签补记 `layout.newTab`，上限 50；含虚拟位置——顶栏弹层将此电脑映射为可点入口，存储层不过滤）；最近文件 = `settings.recentFiles`（打开文件记录，上限 50）。
- **输出**：UTF-8；路径一律绝对路径；虚拟位置（此电脑）无绝对路径口径，按空行输出（`--json` 快照内仍记哨兵串原值）；`--get-recent-folders` 将虚拟位置**直接剔除**（非文件系统目录，启动器拿去 cd/打开无意义；截断在剔除之后，N 条配额不被哨兵挤占——2026-12-09 用户实测反馈「`::{ThisPC}` 不算是文件夹」）。

`--json` 快照 schema（示意，字段以实现为准；新增字段不升版本号，破坏性变更递增 `schema`）：

```json
{
  "schema": "xdir.query/1",
  "activePane": "left",
  "panes": [
    {
      "id": "left",
      "active": true,
      "activeTab": 0,
      "tabs": [
        { "title": "Photos", "path": "D:\\Photos", "selected": ["D:\\Photos\\a.jpg", "D:\\Photos\\b.jpg"] }
      ]
    },
    {
      "id": "right",
      "active": false,
      "activeTab": 1,
      "tabs": [
        { "title": "Docs", "path": "D:\\Docs", "selected": [] }
      ]
    }
  ]
}
```

### 3.5 工具类细则（`--check-updates` / `--minimized` / `--config`）

- **`--check-updates`**：
  - 独立执行：CLI 进程直读 `tauri.conf.json` 的 updater 端点与本地版本号，拉取对比后输出，**不经运行实例**（无实例也可用，适合脚本/CI）。
  - 输出：当前版本、最新版本、是否可更新、下载地址；`--json` 输出结构化同信息。
  - **只报告，不下载不安装**——CLI 触发静默安装属预留 `--self-update`（§7）。
  - 退出码：0 检查成功（"已是最新"与"有更新"两态由输出区分）；2 检查失败（网络 / 端点不可达）。
- **`--minimized`**：
  - 主窗口以最小化状态启动且不抢焦点，为「开机自启」场景设计（应用内已用注册表回放自启偏好，`--minimized` 是其命令行入口）。
  - 可与路径参数 / `--select` / `--new` / `--config` 组合；已有实例时被忽略（激活行为不变）。
- **`--config <目录>`**：
  - 覆盖 §6.9 配置根探测链（exe 旁便携优先 → %APPDATA% 降级），`settings.json`、`workspaces/` 等整体切到指定目录；目录不存在时自动创建。
  - 仅对**本次启动的进程**生效；转发给已运行实例时忽略该开关（实例的配置根在其启动时已定）；与查询类组合时按覆盖后的配置根定位实例——管道/互斥量名按配置根哈希隔离，每份配置互为独立单实例域，`--new` 只绕行本配置域的互斥量。
  - 范围口径（已定案）：v1.2 仅覆盖主程序；`x-dir-daemon`（全文索引守护进程）不跟随——守护进程由计划任务/UAC 拉起、无命令行上下文，索引数据仍按默认配置根。

### 3.6 Quicker 接入协议细则（`--quicker-fm`，2026-12-22）

对接 Quicker「第三方文件管理器接入协议 v1」（quicker.fileManager，公开评审稿）。协议原文为准，本节记录 X-Dir 侧实现口径与回执形态；等级声明 = **L1（openFolder / reveal）+ L2（context）+ §5 扩展 views（2026-12-22 用户需求补上：Quicker 一次调用即得全部窗口×窗格清单，免去逐窗试探）**；L3（navigate / setSelection，依赖视图版本号管道）与扩展（recent / multiReveal / modes / paging）未声明，待 Quicker 端通用接入正式落地后再评估。

- **`describe`**：`X-Dir.exe --quicker-fm describe` → stdout 单行 JSON 能力声明，退出码 0；不启动界面、不依赖实例运行（轻量控制台客户端 = 主程序 CLI 面，协议允许）。声明形态：

  ```json
  {"protocol":"quicker.fileManager","versions":[1],"id":"com.xdir.app","name":"X-Dir","windowExecutables":["<当前 exe 绝对路径>"],"v1":{"operations":["openFolder","reveal","context","views"]}}
  ```

  `unc` / `longPaths` 缺省（= 未声明支持）：UNC（`\\server\share`）与设备路径（`\\?\`、`\\.\`）一律回 `unsupported`。
- **`call`**：`X-Dir.exe --quicker-fm call --request-file <请求文件>`。请求文件 = 调用方在当前用户私有临时目录创建的 UTF-8 无 BOM JSON 单对象，单条上限 **256 KiB**（超限：能安全提取 `requestId` 才回 `tooLarge`，否则按通信失败非零退出；只为提取 ID 的兜底解析上限 4 MiB）；回执 = stdout 单行 JSON + 换行，同上限（组装结果超限降级 `tooLarge` 回执）。诊断只写 stderr。
- **退出码**：`describe` 成功、`call` 产出合法协议回执（含业务错误 `status:"error"`、`unsupportedVersion`）= 0；请求文件不可读 / 非法 JSON / `requestId` 缺失不可回显 = 非零（1）。`--quicker-fm` 与其余参数互斥，仅 `--config` 可组合（协议调用按覆盖后配置根定位实例域）。
- **openFolder**：`args.path` 绝对路径，根目录允许，剥尾随反斜杠（根保留）、正斜杠归一反斜杠，中英/空格/`%`/`&` 字面值处理。目标不存在回 `pathNotFound`（发送方探测，实例不再触碰调用方 cwd）；存在但非文件夹回 `invalidArgument`。转发已运行实例（焦点窗格新标签）等前端应用确认后回 `"effect":"opened"`；未确认/派发未证实回 `"requested"`；无可达实例时**分离派生冷启动**（NUL stdio + `CREATE_BREAKAWAY_FROM_JOB` 尽力逃逸作业对象，GUI 存活独立于客户端进程树）后回 `"requested"`。
- **reveal**：`args.paths` 须为**仅含一个路径**的数组（批量定位属 multiReveal 扩展，未声明）；定位根目录回 `invalidArgument`。语义 = 新标签打开所在目录并选中（文件夹目标 = 父目录标签选中该文件夹），前端确认后回 `"effect":"selected"`，未确认回 `"requested"`；冷启动同 openFolder。
- **context**：请求带 `target`（`hwnd` 无符号十进制字符串 + `pid` 正整数）。实例侧校验归属——`hwnd` 必须等于本进程主窗 HWND、`pid` 必须等于本进程 pid，不符即 `targetGone`（禁止改查其他窗口）；实例不在回 `notRunning`；读取超时/失败回 `internalError`。回执回显原 `hwnd`/`pid` + 请求字段（`fields` = `location` / `selection` 非空子集）：`location` = 焦点窗格活动标签（文件系统 → `{"kind":"fileSystem","path":…}`，此电脑 → `{"kind":"virtual","label":"此电脑"}`），`selection` = 完整绝对路径数组（空选区 `[]`，不静默截断；组装超 256 KiB 回 `tooLarge`）。
- **views**（§5 扩展）：`args` 须为空对象（未知键 `invalidArgument`），`target` 缺省 = 枚举全部窗口，给定 `{hwnd, pid}` 则先做归属校验（不符 `targetGone`）。回执 `result.items` **每窗格一项**：`hwnd` / `pid`（实例侧统一回填主窗值）、`tabId`（该窗格活动标签 id）、`paneId`、`location`（同 context 口径，虚拟位置回 virtual 标签）、`activeTab`（每窗格一项口径下恒 true，协议字段保留）、`focusedPane`（是否本会话焦点窗格）；前端未就绪/无窗格回空数组（协议「无窗口返回空数组」）。
- **错误码面**：`invalidArgument`（未知 op 参数/target 误用/相对路径/定位根目录/fields 非法等）、`unsupported`（未知操作 / UNC 设备路径）、`unsupportedVersion`（版本协商失败，回显原 ID）、`pathNotFound`、`tooLarge`、`notRunning`、`targetGone`、`internalError`。`message` 面向展示，中文。

## 4. 解析与书写规则

1. **前缀等价**：`--x` ≡ `/x` ≡ `-x`；大小写不敏感（`--SELECT` ≡ `--select`）。
2. **取值方式**：`--select=X` ≡ `--select X`。
3. **含空格路径必须加引号**；尾反斜杠陷阱：`"C:\dir\"` 中的 `\"` 会被 C 运行时 argv 解析吞掉闭引号——集成器生成参数时应去掉尾反斜杠或双写（`"C:\dir\\"`）。
4. **相对路径**按调用方工作目录解析；转发给已运行实例前由新进程转换为绝对路径（§8.2）。
5. **未知参数不静默忽略**：以 1 号退出码失败（§8.4），避免集成器拼写错误无感知；路径是否存在不属解析错误，由目标实例按 §3.3 呈现。
6. **互斥与优先级**：打开类（位置路径 / `--goto` / `--locate` / `--select` / `--set-selection` / `--new`）与查询类（`--get-selection` / `--get-cwd` / `--get-recent-files` / `--get-recent-folders` / `--get-open-dirs`）、`--check-updates` 互斥（§3.4 / §3.5）；`--quicker-fm` 与除 `--config` 外的全部参数互斥（§3.6）；`--locate` / `--select` / `--set-selection` 三种定位或选中模式两两互斥，`--goto` 与位置路径及三者互斥；`--json` 仅可与查询类或 `--check-updates` 组合；`--help` / `--version` 优先级最高，出现即执行并退出。
7. **不支持 `--` 终结符**：`X-Dir.exe -- C:\a` 中裸 `--` 报未知参数退出 1——解析器无「其后全是位置参数」模式，集成器勿用。
8. **定位模式与前置位置路径混用**：模式 flag 之前的位置 token 归 `paths`（按 §3.1 左右窗格打开），之后的归该模式目标——`X-Dir.exe C:\a --select C:\b` = 左窗格开 `C:\a` 新标签 + 新标签定位 `C:\b`。两种指令面都生效，非互斥；集成器建议分开调用以免歧义。

## 5. 单实例行为矩阵

| 调用 | 已运行实例 | 行为 |
|---|---|---|
| 无参数 | 无 | 启动，恢复上次会话 |
| 无参数 | 有 | 仅激活主窗口（前置聚焦） |
| 带路径 / `--locate` / `--select` | 无 | 启动并按 §3 规则打开 |
| 带路径 / `--locate` / `--select` | 有 | 主窗口前置 + 按规则打开 |
| `--new` | 任意 | 强制新进程；此后新调用的转发目标为最新实例 |
| 查询类参数 | 无 | 报错退出（退出码 2），不拉起实例 |
| 查询类参数 | 有 | 连接实例查询 → 打印 stdout → 退出（0），全程不激活窗口 |
| `--check-updates` | 任意 | 独立执行，不经实例、不激活窗口 |
| `--quicker-fm describe` | 任意 | 静态声明输出后退出，不经实例、不启动界面 |
| `--quicker-fm call` | 无实例 | openFolder/reveal 分离派生冷启动 GUI 后回 `requested`；context 回 `notRunning` |
| `--quicker-fm call` | 有实例 | 管道转发/读取：openFolder/reveal 等前端确认回 `opened`/`selected`（未确认 `requested`）；context 校验 hwnd/pid 归属后回窗口状态 |
| `--config` | 任意 | 仅影响本次新启动的进程；转发时忽略（`--quicker-fm` 例外：按覆盖后配置根定位实例域） |

> 实现约束：`--new` 要求单实例锁支持绕行——需自实现「命名互斥量 + 参数转发」，不能用强制型 single-instance 插件一刀切（§8.2）。

## 6. 与 Windows 资源管理器对外能力对照

覆盖口径：`explorer.exe` **命令行**能做的事全部有对应参数；Explorer 经 COM 提供的运行期读取由查询模式提供；其余对外通道（UIA / 剪贴板 / 拖放）不属于 CLI 范畴，列出以标明边界与预留去向。工具类参数（§3.5）是 Explorer 没有的补充能力，不入对照表。

| Explorer 对外能力 | Explorer 用法 | X-Dir CLI v1.2 | 状态 |
|---|---|---|---|
| 打开目录 | `explorer "C:\path"` | `X-Dir.exe "C:\path"` | ✅ 等价 |
| 定位并选中文件 | `explorer /select,"C:\f.txt"` | `X-Dir.exe --select "C:\f.txt"`（新标签定位）；`--locate`（焦点标签定位） | ✅ 等价且更细：两种定位口径 |
| 新窗口 / 独立实例 | `explorer /e,"C:\path"`、`/separate` | `X-Dir.exe --new "C:\path"` | ✅ 等价 |
| 读取选中项 | COM `IShellWindows → IFolderView2::GetSelection` | `X-Dir.exe --get-selection`（± `--json`） | ✅ 查询模式，等价能力 |
| 读取当前目录 | COM `IFolderView::GetFolder` / `LocationURL` | `X-Dir.exe --get-cwd`（± `--json`） | ✅ 查询模式，等价能力 |
| 根视图 | `explorer /root,"C:\path"` | — | ⏸ 预留 `--root`（X-Dir 暂无根视图概念） |
| 特殊目录直开 | `shell:Downloads` 等 | — | ⏸ 预留 `shell:` 前缀直译 |
| 右键「打开方式」收文件 | 注册表动词命令模板 `%1` | 文件作为位置参数进入（模板 `X-Dir.exe "%1"`） | ✅ 已覆盖 |
| 感知窗口开关 / 目录切换 | COM 连接点事件 | 不适用 CLI | ⏭ 推送型订阅，未来另立通道（§7） |
| 拖放 / 剪贴板收发文件 | `IDropTarget` / `CF_HDROP` | 不适用 CLI | ⏭ 应用内既有通道 |

## 7. 未来预留（本期不实现，防止集成器提前踩空）

- `--root <目录>`：根视图浏览。
- `shell:` 特殊目录前缀直译。
- `--self-update`：CLI 触发更新下载并静默安装（复用应用内既有静默安装链路；`--check-updates` 先行）。
- 事件订阅通道（窗口开关 / 目录切换的**推送**）：命名管道长连接或系统级通知，届时另立规范。
- COM 自动化对象模型（对象级控制，对齐 Directory Opus `DOpus.Application`）：远期可选。
- URI scheme（`xdir://open?path=…`）：浏览器 / 网页唤起场景。

## 8. 实现注意（落地清单）

1. **解析层位置**：`src-tauri` 启动早期解析（`lib.rs` 的 `LAUNCH_ARGS` 保留原始透传；`--bench` 系与 `--self-update-test` 走原通道不动）。CLI 参数解析为结构化指令（动作 + 绝对路径列表 / 查询动作），打开类经事件下发前端打开对应标签/窗格，查询类走 §8.2 通道应答。
2. **单实例转发 + 查询监听（同一笔技术投资）**：自实现命名互斥量（`--new` 绕行）+ 常驻监听通道。通道选型：**命名管道优先**（JSON 行协议，天然支持请求-应答）；`WM_COPYDATA` 备选（`SendMessage` 同步，但跨进程回传数据需自行实现"请求 + 回程"两跳）。管道 ACL 限定当前用户。查询流程：管道服务收到查询 → 向前端发事件 → 前端 `invoke` 回传状态（选中项/当前目录在前端 store）→ 管道应答；进程内一次往返，超时兜底。第二个进程解析与绝对路径规范化后转发/查询，随即退出。
3. **GUI 子系统 stdout**：`X-Dir.exe` 无控制台，输出前先检查继承的 std 句柄（Git Bash 等管道场景直接可用），无效则 `AttachConsole(ATTACH_PARENT_PROCESS)`（cmd / PowerShell / Windows Terminal）。实测管道场景覆盖不足时的备选：独立 console 子系统辅助 exe（仿 Everything `es.exe` / VS Code `code.exe`；仓库已有 `x-dir-daemon` 第二 bin 先例），届时查询/转发客户端逻辑迁入。`--help` / `--version` / `--check-updates` / 解析错误输出同此口径。
4. **退出码**：0 成功（含转发、含查询输出、含检查更新完成）；1 参数解析错误（含互斥组合）；2 查询失败（无运行实例 / 超时 / 更新检查失败）。
5. **`--minimized` 窗口形态**：主窗口本就 `visible: false` 启动、前端 ready 后再 show——`--minimized` 时改为以最小化态 show 或保持后台（实现时经解析层传入窗口创建/显示逻辑，不抢焦点）。
6. **`--config` 注入时机**：`config_root()`（`config.rs`）增加解析层注入的覆盖层（OnceLock），必须在任何配置读取之前初始化（进程入口最早期）；守护进程 `x-dir-daemon` 的跟随口径见 §3.5。
7. **集成器定位窗口口径**：按进程名 `X-Dir.exe` 匹配主窗口——WebView 运行时的窗口类名不稳定，不作为集成依据；本文档与集成示例统一此口径。
8. **版本号单一来源**：`--version` 输出构建期嵌入的 `CARGO_PKG_VERSION`（Cargo.toml）；`tools/bump-version.mjs` 五处同 bump（package.json / package-lock / tauri.conf.json / Cargo.toml / update.json）+ `--check` 校验一致，单一来源口径成立。

## 8a. 实现现状（2026-12-07 v1.6 落地）

- **解析层** `src-tauri/src/cli.rs`：§3/§4 全量语义（前缀等价/白名单、互斥、优先级、相对路径绝对化、dir/file 与 missing 探测），24 个 cargo 单测锁定；未知 `--`/`-` 参数报错、`/` 前缀仅在名段命中已知标志时认作标志（`/Photos` 保持为盘根相对路径）。空串 token（集成器模板变量落空）按无参处理不当作路径；`--config` / `--goto` 取值命中已知标志名（空格或内联形态）报缺值，不再吞 flag 静默建目录；`--get-recent-*` 数量 u64 承接后钳制，超 u32 纯数字与 999 同口径钳到 50。内部保留参数经 `strip_internal_args` 从解析输入剥离（`--bench` 连取值、其余裸开关），LAUNCH_ARGS 保持全量供 bench/自测消费方读取。
- **实例层** `src-tauri/src/cli_instance.rs`：命名互斥量（`Local\<管道名>`，`--new` 绕行）+ 命名管道服务端（字节模式 JSON 行协议，独立线程阻塞 accept，每客户端一线程，**并发上限 64**）。**管道 DACL 限定当前用户**（进程 token TokenUser → 单条 GENERIC_ALL ACE 的 SD；NULL 默认 SD 向 Everyone/Anonymous 开放，跨用户可读取查询结果/驱动 GUI/抢注管道名）+ **PIPE_REJECT_REMOTE_CLIENTS**；**DACL 构建失败（极罕见）= 弱 ACL 态，查询类一律拒绝（防默认 SD 跨用户读），打开类照常（单实例由互斥量兜底）**。**端点档案落盘时机 = 首个管道句柄创建成功（监听就绪）**，客户端永不连上未就绪的管道名；base 名建管连续 3 次失败（同会话进程抢注可预测的哈希名）→ 永久改 pid 后缀唯一名重建并按最终名写端点；**端点 `pipe` 字段必须匹配本配置域命名规则（base 或 `base-n<pid>` 变体），不符按「未在运行」处理**（防他用户改写端点把转发/查询引导到任意管道截收路径数据；端点写入 temp+rename 原子落盘）。转发/查询客户端：端点 pid 存活探测（crash 残留端点直接按「未在运行」报错）、读侧 PeekNamedPipe 轮询 deadline（转发单次往返 1s、attempts 与总预算 4s 双封顶、查询总预算 2s、**行帧上限 1 MiB**，假管道无法挂死）；**互斥量忙 = 基础实例活但端点不可达时直连 base 管道重试转发（4s 预算），base 响应即让位退出且端点 pid 自愈回写，绝不复制第二实例**（仅 base 4s 无响应才降级 pid 后缀管道名建实例）；服务端单客户端读空闲上限 5s。查询经 `cli-query` 事件下发前端、`cli_query_reply` 命令回传、2s 超时兜底（超时即从等待表清账）；查询 id 追加进程内原子序号防同毫秒并发碰撞（HashMap 覆盖 sender → 应答串户）。管道与互斥量名 = `x-dir-<fnv1a64(配置根)>`，多份 `--config` 配置互为独立单实例域。
- **管道标志降级**（v1.8，2026-12-09）：个别机器带 `PIPE_REJECT_REMOTE_CLIENTS` 的 `CreateNamedPipeW` 恒报 err 87（过滤驱动参数校验过严，0xB 失败 0x3 正常）→ 服务线程首次命中即一次性去标志重建（`log::warn` 落日志、不计入建名失败路径），端点落盘恢复；远程拒绝由用户 DACL 兜底。
- **实例生命周期：主窗销毁 = 整进程退出**（2026-12-10 用户实机报告「冷启动调用参数打开正常，关闭主窗口后再调就失败」复现定位）：截图覆盖窗/伴生会话窗/剪贴板浮窗全是**同进程常驻隐藏窗**，主窗关闭后 Tauri「全部窗口关净才退」的默认语义永不满足——进程带着管道服务与单实例互斥量沦为无头僵尸，后续打开类参数经 `forward_open`（端点 pid 存活）转发到僵尸后 CLI 侧 exit 0「成功」，但僵尸无主窗可激活/导航，外观即「调用失败」；期间任何裸启动也一律转发到僵尸不建新窗。修复：lib.rs 主窗 `WindowEvent::Destroyed` → `app.exit(0)`（`AtomicBool` 防重入；CloseRequested 几何保存照旧先行）——全窗全线程销毁，互斥量/端点档案随进程消亡，下一次启动自然成为全新实例。更新链路不受影响（安装器路径 `std::process::exit(0)` 不经窗口事件）；提权索引守护 `x-dir-daemon` 为独立进程、自带 daemon.stop 停止协议，不在本口径内。真机验证：WM_CLOSE 主窗后 x-dir.exe 全进程消失（同进程 4 截图窗 + 剪贴板窗一并退场），随后 CLI 打开参数冷启动成新实例正常开窗。
- **打开指令路由**：会改变窗口内容的指令（goto/locate/select/位置路径）**与裸启动转发（指令面全空 = 仅激活）**激活主窗；**纯 `--set-selection` 转发不激活窗口不抢焦点**（§3.3）。热转发在服务端**先暂存后下发**（载荷带自增 `fid`）：前端监听未就绪（启动窗口期）时事件丢失由 `cli_take_open` 拉取兜底，两路以 fid 去重（事件路径应用后 `cli_open_ack` 清除暂存；拉取路消费即清除）。
- **更新检查** `src-tauri/src/cli_check.rs`：复用 `commands/update.rs::ps_fetch` 双源拉 latest.json（updater 端点同源，含平台安装包 url），自实现三段宽松 semver 比较（纯函数带单测；u64 溢出段按 MAX 归等，防误报有更新）；`ps_fetch` 错误标记 `__ERR__` 仅在尾随纯数字时生效（响应体以 `__ERR__` 开头不再误判）；cmd/powershell 一律 System32 绝对路径派发（裸名经 PATH 搜索可被父进程 cwd 同名 exe 劫持）。
- **前端** `src/lib/cliBridge.ts`：冷启动/启动窗口期 `cli_take_open` 拉取 + 热转发 `cli-open` 事件两路汇合（**任一指令面非空即应用**，goto/locate/set-selection-only 不再丢弃）；打开编排纯函数 `cliOpenPlan.ts`（vitest 锁定）+ 执行面 vitest（fid 去重/ack、missing 跳过、各模式落点、查询装填）；查询快照 `xdir.query/1` 信封（`schema`/`activePane`/`panes`）取自 layout/panes store，虚拟位置（此电脑）按 §3.4 空行输出。
- **窗口形态**：`--minimized` 在 `winstate::restore` show 后立即最小化（不抢焦点）；转发场景被忽略。
- **stdout**：控制台句柄走 `WriteConsoleW`（宽字符渲染，GBK 控制台下中文提示/中文路径不乱码，不改父控制台代码页）；先试继承句柄（Git Bash 等管道场景直接写 UTF-8 字节），无效再 `AttachConsole(ATTACH_PARENT_PROCESS)`；完全脱离控制台的启动写入静默失败，语义由退出码承载（§8.3 备选的独立 console 辅助 exe 暂不需要）。
- **设置页**：「命令参数」tab（`lib/cliArgs.ts` 清单 → SettingsPanel 渲染，settingsSearch 可搜索，EN 词条入 i18nCoverage ③ 审计）。
- **Quicker 接入协议**（v1.10，2026-12-22）：`src-tauri/src/cli_quicker.rs`（信封解析/路径门禁/回执组装纯函数 8 项单测）+ `cli_instance.rs` 三条管道通路——`openWait`（打开指令等前端 cli_open_ack 放行，2s 超时兜底回 acked:false）、`quickerContext`（主窗 HWND/pid 归属校验后经 cli-query 事件取焦点窗格活动标签位置/选中项，前端 `answerQuery` 按 `kind:"quicker-context"` 分支组装，虚拟位置回 virtual 标签）；`start_server` 启动时缓存主窗 HWND 十进制串（主窗销毁 = 进程退出，无重建漂移）。冷启动分离派生 `spawn_detached`：NUL stdio + 派生前 `clear_std_inherit` 清本进程三个标准句柄的可继承位（v1.15 修正：`Stdio::null()` 只决定子进程拿什么标准句柄，拦不住 `CreateProcess(bInheritHandles=TRUE)` 把调用方递给 CLI 的输出管道一并复制给 GUI——等 EOF 的调用方要到 GUI 退出才返回；2026-12-27 私包实测 CLI 213ms 退出而管道 15s 无 EOF，清位后 16ms）+ `CREATE_BREAKAWAY_FROM_JOB | CREATE_NEW_PROCESS_GROUP`（作业禁止逃逸降级重试）。views 扩展通路（同日补上）：管道 op `quickerViews`（target 缺省不限窗口、给定则同 context 归属校验）→ cli-query 事件 `kind:\"quicker-views\"` → 前端按布局树 DFS 出每窗格一项（paneId/tabId/location/activeTab/focusedPane）→ 实例侧给每项回填主窗 hwnd/pid；describe `v1.operations` 增列 `views`。设置页「命令参数」的 Quicker 区只摆协议本体（2026-12-22 二次定案「quicker 的部分就是展示协议相关的，其他的还是按命令参数分类展示」）：置顶「Quicker 接入」分组（describe / call 两行）+「Quicker 接入（协议操作）」分组（openFolder / reveal / context / views 四行，每行直接展示说明并注明对应直调命令，v1.13 增设），行内复制完整命令可用；直调命令（§9 Quicker 对接表 8 条映射与全部通用参数）回归「打开类 / 查询类（只读）/ 工具类」分类展示（v1.11 曾集中摆放直调 8 条，v1.14 回退归位，行文案复原命令语义语序）。

## 9. 集成示例

```text
# Listary / Everything「打开目录」模板
"C:\…\X-Dir.exe" "%1"

# Listary / Everything「定位文件」模板（对应 explorer /select）
"C:\…\X-Dir.exe" --select "%1"

# 命令行 / 脚本：打开类
X-Dir.exe D:\Photos
X-Dir.exe D:\Photos D:\Docs        （左 Photo 右 Docs）
X-Dir.exe --locate "D:\a.jpg"      （焦点标签定位）
X-Dir.exe --select "D:\a.jpg" "D:\b.jpg"
X-Dir.exe /select=D:\a.jpg         （Explorer 风格等价写法）
X-Dir.exe --set-selection a.jpg b.jpg
X-Dir.exe --goto "D:\目标目录"
X-Dir.exe --new

# 命令行 / 脚本：查询类
X-Dir.exe --get-selection
X-Dir.exe --get-cwd
X-Dir.exe --get-recent-files
X-Dir.exe --get-recent-folders 5
X-Dir.exe --get-open-dirs
X-Dir.exe --get-selection --json

# 命令行 / 脚本：工具类
X-Dir.exe --version
X-Dir.exe --check-updates
X-Dir.exe --check-updates --json
X-Dir.exe --minimized              （开机自启项用此参数拉起）
X-Dir.exe --config "D:\xdir-cfg2" "D:\Photos"

# Quicker 接入协议（quicker.fileManager v1，§3.6）
X-Dir.exe --quicker-fm describe
X-Dir.exe --quicker-fm call --request-file "C:\Temp\req.json"
```

```bash
# Git Bash：跳到 X-Dir 焦点窗格所在目录
cd "$(X-Dir.exe --get-cwd)"
```

```powershell
# PowerShell：对 X-Dir 选中项逐一处理
& "C:\…\X-Dir.exe" --get-selection | ForEach-Object { ... }
```

### Quicker 对接（2026-12-07 需求映射，自定义动作调用，内置「获取资源管理器选中文件」动作对 X-Dir 无效）

> 2026-12-22 起新增 quicker.fileManager 协议入口 `--quicker-fm`（§3.6，等级 L1+L2）：Quicker 通用接入落地后优先走协议（能力声明 + 请求文件调用）；下表为自定义动作直接调参的映射，继续有效且粒度更细（`--goto` / `--locate` / `--set-selection` 等）。

| Quicker 需求 | 命令 | 输出/行为 |
|---|---|---|
| 获取选中文件(夹)完整路径列表 | `--get-selection` | 焦点窗格选中项，每行一个绝对路径 |
| 选中当前窗口中的文件 | `--set-selection <名称\|路径>…` | 当前文件夹内设为选中（多选、替换现有选中、不导航） |
| 当前焦点窗口路径 | `--get-cwd` | 焦点窗格当前目录 |
| 所有窗口打开的路径列表 | `--get-open-dirs` | 每窗格一行（视觉左→右） |
| 最近打开的窗口路径 | `--get-recent-folders [N]` | 最近访问过的目录（默认 10，去重最新在前；虚拟位置不入列） |
| 当前窗口跳转目标目录 | `--goto <目录>` | 焦点窗格焦点标签原地跳转 |
| 打开文件所在目录并选中 | `--select <路径>…` | 新标签定位（打开所在目录并选中）；`--locate` 可作焦点标签定位补充 |

接入要点：

- **捕获 stdout**：C# 动作用 `ProcessStartInfo`（`UseShellExecute = false` + `RedirectStandardOutput = true`）调用查询命令——管道句柄继承路径可用（§8.3）；「启动程序」模块选带输出捕获的形态。
- **退出码分支**：查询类只读无副作用（不抢焦点、不动窗口）；X-Dir 未运行时退出码 2 不拉起，动作里按退出码分支处理。
- **路由口径**：修改类命令（`--set-selection` / `--goto` / `--locate` / `--select`）转发到运行中的实例，即"对当前窗口操作"；路径参数含空格须加引号，尾反斜杠见 §4.3。

## 10. 变更记录

- v1.15（2026-12-27）：**修复 Quicker 冷启动调用方读不到 EOF**（v0.10.0 私包验收发现）。`--quicker-fm call` openFolder / reveal 无实例分离派生 GUI 后，CLI 213ms 回执并退出，但调用方递给 CLI 的输出管道被 GUI 继承长期持有——等 EOF 的调用方（.NET `WaitForExit()` / Node `spawnSync` / 管道捕获输出）要到 GUI 退出才返回。根因：`Stdio::null()` 只决定子进程拿什么标准句柄，拦不住 `CreateProcess(bInheritHandles=TRUE)` 把本进程全部可继承句柄复制给子进程（Rust 1.99 最小复现：父 41ms 退出，管道 8s 后才 EOF）。修复：`spawn_detached` 派生前 `clear_std_inherit` 清本进程三个标准句柄的可继承位（清位后 16ms），回执在派生之后打印不受影响；cargo +1（标准句柄可继承位清零断言）。常规打开类参数无实例时是 CLI 进程自身变成 GUI，不经此路径。
- v1.14（2026-12-22）：**设置页 Quicker 区瘦身：只摆协议本体，直调命令归回通用分类**（用户二次定案「quicker 的部分就是展示协议相关的，其他的还是按命令参数分类展示」）。删除「Quicker 接入（自定义动作直调）」分组，§9 Quicker 对接表 8 条映射（--get-selection / --set-selection / --get-cwd / --get-open-dirs / --get-recent-folders / --goto / --select / --locate）回归「打开类」（locate / select / set-selection / goto 归位，行文案复原「定位到文件(夹) / 仅选中 / 跳转目录」命令语义语序）与「查询类（只读）」（get-selection / get-cwd / get-open-dirs / get-recent-folders 归位）；保留置顶「Quicker 接入」（协议 describe / call）与「Quicker 接入（协议操作）」（openFolder / reveal / context / views，说明直显 + 注明对应直调）两组，协议操作行的「对应直调」指引随直调行归位仍然成立。CLI 本体零改动（纯设置页清单重组 + i18n 词条复原 + settingsSearch 索引）。
- v1.13（2026-12-22）：**设置页增设「Quicker 接入（协议操作）」分组**（用户需求「把以上支持的协议也列到命令参数里面，和 quicker 协议支持对应起来」）。openFolder / reveal / context / views 四行按协议操作名列出，每行 desc 注明语义与对应直调命令（位置路径 / --select / --get-selection / --get-open-dirs 等），与「协议入口」「自定义动作直调」两组共同构成完整 Quicker 对照区；settingsSearch 增补操作名索引。CLI 本体零改动。
- v1.12（2026-12-22）：**新增 views 扩展**（§5；用户需求「补上 views」）。describe `v1.operations` = ["openFolder","reveal","context","views"]；`--quicker-fm call` 新操作 `views`：`args` 须为空对象、`target` 可缺省（给定则同 context 归属校验，不符 targetGone），回执 `result.items` 每窗格一项（hwnd/pid/tabId/paneId/location/activeTab/focusedPane；hwnd/pid 实例侧统一回填主窗值，activeTab 在「每窗格一项=活动标签」口径下恒 true）。实现：cli_instance 抽取共用查询通路 `quicker_query` + 前端等待 `wait_frontend`（query/quickerContext/quickerViews 三臂去重）+ 管道 op `quickerViews`；cli_quicker `parse_views`（args 未知键/target 形态 invalidArgument）；前端 cliBridge `kind:"quicker-views"` 分支按布局树 DFS 出窗格清单。cargo +1 单测（views 解析校验）、vitest +1（双窗格清单与 focusedPane）。设置页 describe/call 行文案与页尾提示同步提及 views。
- v1.11（2026-12-22）：**设置「命令参数」页 Quicker 命令集中分区**（用户需求「接入协议相关的命令都集中在一起」）。页面顶部「Quicker 接入」（协议 describe / call）+ 新增「Quicker 接入（自定义动作直调）」分组，把 §9 Quicker 对接表全量 8 条映射（--get-selection / --set-selection / --get-cwd / --get-open-dirs / --get-recent-folders / --goto / --select / --locate）从「打开类 / 查询类」移入集中摆放，行文案改为 Quicker 需求语序开头（获取选中的文件列表 / 当前窗口跳转目标目录 / …）；「打开类」保留位置路径与 --new / --minimized / --config，「查询类（只读）」保留 --get-recent-files 与 --json，工具类不动。CLI 本体零改动（纯设置页清单重组 + i18n 词条换前缀 + settingsSearch 索引）。
- v1.10（2026-12-22）：**新增 Quicker 接入协议**（quicker.fileManager v1，§3.6；Quicker 公开评审稿驱动）。新参数 `--quicker-fm describe`（能力声明：`protocol`/`versions`/`id`=com.xdir.app/`windowExecutables`=主程序路径/`v1.operations`=["openFolder","reveal","context"]，等级 L1+L2；unc/longPaths 缺省未声明，UNC 与设备路径回 `unsupported`）与 `--quicker-fm call --request-file <文件>`（请求文件 UTF-8 无 BOM 单 JSON ≤256 KiB，回执 stdout 单行 JSON；describe 成功与合法协议回执退出码 0，握手失败非零；仅可与 `--config` 组合）。op 面：`openFolder`（探测非文件夹回 `invalidArgument`、missing 回 `pathNotFound`，effect opened/requested）、`reveal`（单路径、定位根目录 `invalidArgument`，effect selected/requested）、`context`（hwnd/pid 归属校验不符即 `targetGone`，location 虚拟位置回 `{"kind":"virtual","label":"此电脑"}`，selection 全量不截断、超 256 KiB 回 `tooLarge`）；L3（navigate/setSelection）与扩展（views/recent/multiReveal/modes/paging）未声明。实现：协议纯函数层 `cli_quicker.rs` + 管道 `openWait`（前端应用确认）/`quickerContext`（主窗 HWND 缓存校验）两通路 + 冷启动分离派生（NUL stdio 不继承客户端标准句柄、BREAKAWAY 尽力逃逸作业对象）；设置「命令参数」页新增置顶独立「Quicker 接入」分组。cargo +15 单测（解析 2 + 协议 8 + 实例 5 中新增计入口径见 §8a）、vitest cliBridge quicker-context 用例。
- v1.9（2026-12-09）：**`--get-recent-folders` 剔除虚拟位置**（用户实机反馈「`::{ThisPC}` 不算是文件夹」驱动）。导航到此电脑会被浏览记录收口记入 `settings.recentFolders`（顶栏弹层刻意保留：映射「此电脑」可点入口，存储层不过滤），但 CLI 行输出口径下虚拟位置非文件系统目录，启动器拿去 cd/打开无意义且徒增分支。修复：`cliBridge.answerQuery` 装填 `recentFolders` 时先剔除 `THIS_PC` 哨兵再按 N 截断（配额不被哨兵挤占），与 `--get-cwd` / `--get-open-dirs` 的虚拟位置空行口径同源递进；`--json` 快照与存储层不受影响。cliBridge.test 补「哨兵占头部 + 截断后配额全满」用例。
- v1.8（2026-12-09）：**兼容性修复：`PIPE_REJECT_REMOTE_CLIENTS` 被拦截机器的管道降级**（用户实机报告 v0.6.0「实例在运行、查询恒报未在运行」驱动）。实机排查：管道命名空间零 x-dir 管道、配置根无端点档案、独立进程树 P/Invoke 复现——凡带此标志的 `CreateNamedPipeW`（openMode 0xB）恒报 `ERROR_INVALID_PARAMETER`，去掉即成功（0x3 正常；过滤驱动对建管参数校验过严，机器相关、非代码缺陷）→ 服务端建管永不成功 → 端点永不落盘 → 查询类全线「未在运行」、打开类退化多开窗口。修复：`pipe_server_loop` 首次因本标志失败（err 87）即一次性去标志重建（`log::warn` 落日志，不计入建名失败路径）；远程拒绝由用户 DACL 兜底（远程会话拿不到本用户 SID），安全语义大体保留。其余建名降级链（base 重试 → pid 后缀唯一名）不变。
- v1.7（2026-12-07）：**发布前审查加固**（二审驱动）。契约回归修复：裸启动转发恢复「仅激活主窗口」（v1.6 激活判定误伤空指令面，§5 矩阵第 1 行）；`--config` + 查询类恢复按覆盖后配置根定位实例（Query 分支此前漏注入 `set_config_override`，多配置域查询串域），`--check-updates` 同口径。安全纵深：DACL 构建失败转弱 ACL 态拒绝查询类（防默认 SD 跨用户读）；端点档案落盘推迟到监听就绪 + base 建管连续失败改 pid 唯一名（防同会话抢注者截收转发）；端点 `pipe` 字段命名规则校验 + temp+rename 原子写；cmd/powershell 改 System32 绝对路径（防 PATH 劫持）；semver 段 u64 溢出按 MAX 归等（防误报有更新）。行为修正：正斜杠路径发送方归一反斜杠（防文件被当目录开标签）；missing 目标合并提示并跳过打开；热转发先暂存后下发 + `fid` 两路去重 + `cli_take_open` 消费语义（启动窗口期指令不再丢失）；转发/查询预算 attempts+deadline 双封顶；查询超时清账等待表。§4 补「不支持 `--` 终结符」与模式混用语义；`--json` 实际输出对齐 §3.4 schema 信封（`schema`/`activePane`/`panes`）。
- v1.6（2026-12-07）：**安全与健壮性加固 + 缺陷修复**（audit 驱动）。安全：管道 DACL 限定当前用户（此前 NULL SD 向 Everyone/Anonymous 开放）+ 拒绝远程客户端 + 实例并发上限 64 + 行帧上限 1 MiB + 服务端读空闲上限 5s + 查询读侧 2s 预算（假管道无法挂死 CLI）+ 查询 id 原子序号防碰撞串户。缺陷：内部保留参数（`--bench` 系 / `--self-update-test`）恢复透传（此前被解析层误伤退出 1，基准/自测脚本全废）；冷启动 `--goto` / `--locate` / `--set-selection` 不再被前端丢弃；互斥量忙改直连 base 管道转发（此前降级复制实例，`--new` 实例退出后每次启动都新增实例）+ 端点 pid 自愈回写 + crash 残留端点按「未在运行」报错；纯 `--set-selection` 转发不激活窗口不抢焦点（§3.3）；`--config` / `--goto` 拒绝 flag 形取值；`--get-recent-*` 超 u32 数字钳制口径统一；空串 token 不当作路径；控制台输出走 WriteConsoleW（GBK 控制台中文不再乱码）；`--get-cwd` / `--get-open-dirs` 虚拟位置按空行输出（§3.4）；`ps_fetch` 错误标记误判修正。
- v1.5（2026-12-07）：新增查询命令 `--get-recent-files [N]`（最近打开的文件，新建 `settings.recentFiles` 记录，打开文件即记录）、`--get-recent-folders [N]`（最近访问的文件夹，复用顶栏「最近文件夹」数据源并在新标签打开目录时补记）、`--get-open-dirs`（全部窗格当前目录）；新增打开命令 `--goto <目录>`（焦点窗格焦点标签跳转）。
- v1.4（2026-12-07）：新增 `--set-selection <名称|路径>…`——焦点窗格焦点标签**当前文件夹内选中**：把指定条目设为选中状态（多选、替换现有选中，不导航不新开标签），输入文件名或完整路径（取文件名与当前目录匹配）；与 `--locate` / `--select` 两两互斥（§4.6）。
- v1.3（2026-12-07）：**定位命令拆分**——新增 `--locate <路径>…`（焦点窗格**焦点标签**定位：当前标签导航过去并选中，文件夹目标直接进入，不新开标签）；`--select` 语义明确为「新标签页定位」（行为不变）；位置参数收敛为纯目录打开（文件路径自动按 `--select` 处理）；两种定位模式互斥（§4.6）。
- v1.2（2026-12-07）：新增**工具类参数**：`--check-updates`（独立更新检查：不经实例、只报告不安装、退出码 0/2）、`--minimized`（最小化启动不抢焦点，开机自启入口）、`--config <目录>`（配置根覆盖，仅本次进程生效）；预留 `--self-update`；互斥规则与退出码口径随工具类补全（§4.6 / §8.4）。同日实现落地：解析层 / 单实例管道转发与查询 / `--check-updates` / 设置「命令参数」页全量完成（§8a），实现口径两处修正——`--config` 与查询类组合改为"按覆盖后配置根定位实例"（配置根哈希隔离管道域）、`--version` 源确认为构建期嵌入版本号（五处同 bump）。
- v1.1（2026-12-07）：新增**查询模式** `--get-selection` / `--get-cwd` / `--json`（只读无副作用、与打开类互斥、无实例不拉起、退出码 2、JSON schema `xdir.query/1`）；§6 中"读取选中项 / 读取当前目录"由 ⏭ 升级为 ✅；事件订阅移入 §7 预留。
- v1.0（2026-12-07）：初版定案。对外参数：位置路径（含文件自动升级选中语义）、`--select`、`--new`、`--help`、`--version`；预留 `--root`、`shell:` 前缀、运行期读取接口、URI scheme。
