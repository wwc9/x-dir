# CLI 接口规范 · X-Dir 命令行参数

> 状态：**v1.1 定案（2026-12-07），待实现**——现状是启动参数经 `LAUNCH_ARGS` 原样透传前端（`get_launch_args` 命令），尚无解析层、单实例转发与查询监听，落地清单见 §8
> 目标读者：第三方集成器（Listary / Everything / uTools 等启动器与自动化工具）、脚本作者、本仓库实现者
> 权威性：本文档是对外 CLI 的唯一权威定义；新增/改动参数必须在同一提交内同步本文档、`src-tauri` 解析实现与 §6 对照表
> 决策源：对外集成通道定案为「命令行参数 + 查询模式」（2026-12-07）：打开类能力走启动参数，读取运行中实例状态走查询模式（CLI 进程兼任查询客户端）；事件订阅 / COM 自动化对象列为未来预留（§7）

## 1. 设计原则

1. **简单易懂**：参数一律用完整英文单词（`--select`、`--new`、`--get-selection`），不用 Total Commander 式单字母开关（`/O /T /L`），见名知义。
2. **兼容 Windows 命令行惯例**：`--select`、`/select`、`-select` 三种前缀等价，大小写不敏感；取值 `--select=C:\a` 与 `--select C:\a` 等价——Explorer 风格 `/select,…` 模板改个前缀即可迁移。
3. **默认单实例**：不带 `--new` 时复用已运行实例（激活窗口 + 按规则打开），这是现代文件管理器（Files / OneCommander）惯例，也是启动器类集成器的默认期望。
4. **覆盖资源管理器对外能力**：`explorer.exe` 命令行能做到的（打开目录、定位选中、新窗口、接收"打开方式"传参），X-Dir 全部有对应参数；Explorer 经 COM 提供的运行期读取（选中项 / 当前目录）由查询模式提供——查询模式即"CLI 入口 + 实例内监听通道 + stdout 回传"，与单实例转发共用同一通道。完整对照见 §6。

## 2. 用法速览

```
X-Dir.exe [选项] [路径...]

── 打开类 ──────────────────────────────────────
X-Dir.exe                              启动；已有实例则仅激活窗口
X-Dir.exe "C:\Photos"                  打开目录（焦点窗格新标签）
X-Dir.exe "C:\Photos" "D:\Docs"        左、右窗格各开一个
X-Dir.exe "D:\Photos\a.jpg"            打开所在目录并选中该文件
X-Dir.exe --select a.jpg b.jpg         打开所在目录并选中多个目标
X-Dir.exe --new "C:\Photos"            强制新实例打开

── 查询类（只读、无副作用，获取运行中实例的状态）──
X-Dir.exe --get-selection              输出焦点窗格选中项（每行一个路径）
X-Dir.exe --get-cwd                    输出焦点窗格当前目录
X-Dir.exe --get-selection --json       以 JSON 快照输出（全部窗格/标签/选中项）
```

示例中 `X-Dir.exe` 为主程序可执行名（安装目录由用户安装时选择，集成模板中让用户浏览选择即可）。

## 3. 参数总表

### 3.1 对外参数（v1.1）

| 参数 | 取值 | 作用 |
|---|---|---|
| `<路径>…`（位置参数） | 1 个 | 目录 → 焦点窗格**新标签**打开；文件 → 打开所在目录并选中（自动升级为 §3.3 选中语义） |
| | 2 个 | 第 1 个 → 左窗格、第 2 个 → 右窗格（文件路径同样按"所在目录 + 选中"落到对应窗格） |
| | ≥3 个 | 仅前两个生效，其余忽略 |
| `--select <路径>…` | 1..N 个 | 打开各目标**所在目录**并选中目标；出现本参数即进入选中模式，其余位置参数全部归它（不与双窗格规则混用） |
| `--new` | 无值 | 忽略已有实例，强制启动新进程；可与路径参数组合（如 `--new "C:\a"`） |
| `--get-selection` | 无值 | **查询模式**：输出焦点窗格选中项的绝对路径，每行一个；无选中输出 0 行。细则见 §3.4 |
| `--get-cwd` | 无值 | **查询模式**：输出焦点窗格当前目录的绝对路径。细则见 §3.4 |
| `--json` | 无值 | 与查询参数组合使用：改以 JSON 快照输出全部窗格 / 标签 / 选中项（schema 见 §3.4）；单独使用视为参数错误 |
| `--help`、`-h` | 无值 | 输出用法说明后退出（控制台注意事项见 §8.3）；与其它参数组合时优先执行并忽略其余 |
| `--version` | 无值 | 输出版本号后退出（读 `tauri.conf.json` 的 `version`，禁止第二来源） |

### 3.2 内部保留参数（非对外接口，集成器不得依赖）

| 参数 | 用途 |
|---|---|
| `--bench <目录>` | 内存基准模式（跳过会话恢复，2×5 压测布局 + FPS 角标） |
| `--bench-single`、`--bench-3` | 基准 A/B 临时开关（勿进正式流程） |
| `--self-update-test` | 应用更新全链路自测 |

保留参数继续走现有 `LAUNCH_ARGS` 原样透传通道，不进 CLI 解析层。

### 3.3 `--select` 细则

- 单目标：打开父目录（新标签）→ 选中目标 → 滚动至可见。
- 多目标同父目录：一个标签内多选。
- 多目标不同父目录：每个父目录一个标签，按输入顺序排列。
- 目标路径不存在：激活/启动后在主窗口内提示，不静默丢弃。

### 3.4 查询模式细则（`--get-selection` / `--get-cwd` / `--json`）

- **只读无副作用**：不激活窗口、不切换标签、不拉起实例——脚本可在任意时机调用。
- **互斥**：查询参数与位置路径 / `--select` / `--new` 互斥，组合即参数错误（退出码 1）；`--json` 必须与至少一个查询参数同用。
- **无运行实例**：报错退出（退出码 2），**不自动启动**。
- **超时**：等待实例应答默认 2 秒，超时报错退出（退出码 2）。
- **焦点窗格口径**：实例内最近操作的窗格（与窗口内焦点一致）；`--get-cwd` 取焦点窗格当前活动标签，`--json` 输出全部窗格全部标签。
- **输出**：UTF-8；路径一律绝对路径。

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

## 4. 解析与书写规则

1. **前缀等价**：`--x` ≡ `/x` ≡ `-x`；大小写不敏感（`--SELECT` ≡ `--select`）。
2. **取值方式**：`--select=X` ≡ `--select X`。
3. **含空格路径必须加引号**；尾反斜杠陷阱：`"C:\dir\"` 中的 `\"` 会被 C 运行时 argv 解析吞掉闭引号——集成器生成参数时应去掉尾反斜杠或双写（`"C:\dir\\"`）。
4. **相对路径**按调用方工作目录解析；转发给已运行实例前由新进程转换为绝对路径（§8.2）。
5. **未知参数不静默忽略**：以 1 号退出码失败（§8.4），避免集成器拼写错误无感知；路径是否存在不属解析错误，由目标实例按 §3.3 呈现。
6. **打开类与查询类互斥**（§3.4）；`--help` / `--version` 优先级最高，出现即执行并退出。

## 5. 单实例行为矩阵

| 调用 | 已运行实例 | 行为 |
|---|---|---|
| 无参数 | 无 | 启动，恢复上次会话 |
| 无参数 | 有 | 仅激活主窗口（前置聚焦） |
| 带路径 / `--select` | 无 | 启动并按 §3 规则打开 |
| 带路径 / `--select` | 有 | 主窗口前置 + 按规则打开 |
| `--new` | 任意 | 强制新进程；此后新调用的转发目标为最新实例 |
| 查询类参数 | 无 | 报错退出（退出码 2），不拉起实例 |
| 查询类参数 | 有 | 连接实例查询 → 打印 stdout → 退出（0），全程不激活窗口 |

> 实现约束：`--new` 要求单实例锁支持绕行——需自实现「命名互斥量 + 参数转发」，不能用强制型 single-instance 插件一刀切（§8.2）。

## 6. 与 Windows 资源管理器对外能力对照

覆盖口径：`explorer.exe` **命令行**能做的事全部有对应参数；Explorer 经 COM 提供的运行期读取由查询模式提供；其余对外通道（UIA / 剪贴板 / 拖放）不属于 CLI 范畴，列出以标明边界与预留去向。

| Explorer 对外能力 | Explorer 用法 | X-Dir CLI v1.1 | 状态 |
|---|---|---|---|
| 打开目录 | `explorer "C:\path"` | `X-Dir.exe "C:\path"` | ✅ 等价 |
| 定位并选中文件 | `explorer /select,"C:\f.txt"` | `X-Dir.exe --select "C:\f.txt"`（裸文件路径自动升级为同语义） | ✅ 等价，且支持一次多个 |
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
- 事件订阅通道（窗口开关 / 目录切换的**推送**）：命名管道长连接或系统级通知，届时另立规范。
- COM 自动化对象模型（对象级控制，对齐 Directory Opus `DOpus.Application`）：远期可选。
- URI scheme（`xdir://open?path=…`）：浏览器 / 网页唤起场景。

## 8. 实现注意（落地清单）

1. **解析层位置**：`src-tauri` 启动早期解析（`lib.rs` 的 `LAUNCH_ARGS` 保留原始透传；`--bench` 系与 `--self-update-test` 走原通道不动）。CLI 参数解析为结构化指令（动作 + 绝对路径列表 / 查询动作），打开类经事件下发前端打开对应标签/窗格，查询类走 §8.2 通道应答。
2. **单实例转发 + 查询监听（同一笔技术投资）**：自实现命名互斥量（`--new` 绕行）+ 常驻监听通道。通道选型：**命名管道优先**（JSON 行协议，天然支持请求-应答）；`WM_COPYDATA` 备选（`SendMessage` 同步，但跨进程回传数据需自行实现"请求 + 回程"两跳）。管道 ACL 限定当前用户。查询流程：管道服务收到查询 → 向前端发事件 → 前端 `invoke` 回传状态（选中项/当前目录在前端 store）→ 管道应答；进程内一次往返，超时兜底。第二个进程解析与绝对路径规范化后转发/查询，随即退出。
3. **GUI 子系统 stdout**：`X-Dir.exe` 无控制台，输出前先检查继承的 std 句柄（Git Bash 等管道场景直接可用），无效则 `AttachConsole(ATTACH_PARENT_PROCESS)`（cmd / PowerShell / Windows Terminal）。实测管道场景覆盖不足时的备选：独立 console 子系统辅助 exe（仿 Everything `es.exe` / VS Code `code.exe`；仓库已有 `x-dir-daemon` 第二 bin 先例），届时查询/转发客户端逻辑迁入。`--help` / `--version` / 解析错误输出同此口径。
4. **退出码**：0 成功（含转发、含查询输出）；1 参数解析错误（含互斥组合）；2 查询失败（无运行实例 / 超时）。
5. **集成器定位窗口口径**：按进程名 `X-Dir.exe` 匹配主窗口——WebView 运行时的窗口类名不稳定，不作为集成依据；本文档与集成示例统一此口径。
6. **版本号单一来源**：`--version` 读 `tauri.conf.json` 的 `version`，与构建、更新器共用同一来源。

## 9. 集成示例

```text
# Listary / Everything「打开目录」模板
"C:\…\X-Dir.exe" "%1"

# Listary / Everything「定位文件」模板（对应 explorer /select）
"C:\…\X-Dir.exe" --select "%1"

# 命令行 / 脚本：打开类
X-Dir.exe D:\Photos
X-Dir.exe D:\Photos D:\Docs        （左 Photo 右 Docs）
X-Dir.exe --select "D:\a.jpg" "D:\b.jpg"
X-Dir.exe /select=D:\a.jpg         （Explorer 风格等价写法）
X-Dir.exe --new

# 命令行 / 脚本：查询类
X-Dir.exe --get-selection
X-Dir.exe --get-cwd
X-Dir.exe --get-selection --json
```

```bash
# Git Bash：跳到 X-Dir 焦点窗格所在目录
cd "$(X-Dir.exe --get-cwd)"
```

```powershell
# PowerShell：对 X-Dir 选中项逐一处理
& "C:\…\X-Dir.exe" --get-selection | ForEach-Object { ... }
```

## 10. 变更记录

- v1.1（2026-12-07）：新增**查询模式** `--get-selection` / `--get-cwd` / `--json`（只读无副作用、与打开类互斥、无实例不拉起、退出码 2、JSON schema `xdir.query/1`）；§6 中"读取选中项 / 读取当前目录"由 ⏭ 升级为 ✅；事件订阅移入 §7 预留。
- v1.0（2026-12-07）：初版定案。对外参数：位置路径（含文件自动升级选中语义）、`--select`、`--new`、`--help`、`--version`；预留 `--root`、`shell:` 前缀、运行期读取接口、URI scheme。
