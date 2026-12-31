# AGENTS.md · X-Dir 编码规范（主文档）

> 本文件是 AI 编码代理与人类贡献者的强制约定，只保留核心规范（≤100 行）；详版拆分见 §0 索引，
> 子文档规则效力等同主文档，触及相关改动时必须先读对应子文档。
> 需求与产品决策源见 `REQUIREMENTS.md`；两者冲突时以 REQUIREMENTS.md 的产品决策为准，工程规范以本文件为准。
> UI 层统一基于 **Blueprint.js v6**（Apache-2.0），全部样式经 **np-\* 设计 token**。
> 文档总索引见 [docs/README.md](docs/README.md)。

## 0. 详版文档索引（触及相关改动时必读）

| 文档 | 内容 | 何时必读 |
|---|---|---|
| [docs/agents/ui-standards.md](docs/agents/ui-standards.md) | UI 标准规范详版：设计 token（`--np-*` 唯一取值来源）、组件选用优先级、密度规范、图标规范、二级页面统一规范、参数面板对齐细则与验收自查清单 | **绘制或更新任何 UI 前硬性必读**：新功能、改样式、调布局、新增/修改对话框、引入任何颜色/字号/间距/图标 |
| [docs/agents/features.md](docs/agents/features.md) | 功能定案清单：全部功能域的组件选型、模块归属、实现定案与注意事项 | 改造既有功能、新增功能、动后端命令前必查现状 |
| [docs/cli-interface.md](docs/cli-interface.md) | 命令行接口规范：对外 CLI 参数（打开类：位置路径 / `--select` / `--new`；查询类：`--get-selection` / `--get-cwd` / `--json`；工具类：`--version` / `--check-updates` / `--minimized` / `--config`）、解析转义规则、单实例行为矩阵、与 Windows 资源管理器对外能力对照、集成示例与落地清单 | **新增/改动启动参数、实现 CLI 解析或单实例转发/查询监听、对接启动器类集成器（Listary/Everything 等）前必读** |
| [docs/agents/opensource.md](docs/agents/opensource.md) | 开源合规详版：协议红线、依赖白名单与选型台账、THIRD-PARTY-NOTICES 生成 | **引入或升级任何依赖前必读** |
| [docs/agents/promo.md](docs/agents/promo.md) | 宣传物料与实机截图规范：`PROMO.md` 分镜结构与图片路径口径（zcode 预览按工作区根解析）、截图硬性口径（150% 缩放/过程图组/演示数据/隐私）、采集脚本 `tools/readme-shots.ps1` 用法、录制分镜自动化 `tools/promo-scene.mjs`/`promo-demo.mjs` 用法与自动化坑铁律 | **改动 PROMO.md、重拍宣传截图、动 promo 录制/分镜自动化（promo-video.ps1 / promo-scene.mjs / promo-demo.mjs）前必读** |
| [docs/release.md](docs/release.md) | 双端 Release 发布全流程：构建产物、发行说明双语模板、Gitee/GitHub 发布步骤、坑速查表 | **用户说「发布新版本」时执行发布前必读** |

## 1. 工具链强制

- 前端：`tsc --strict`（build 内置）、`npx vitest run` 必须全绿
- Rust：`cargo fmt`、`cargo clippy -- -D warnings`、`cargo test` 必须全绿
- 构建验证：`npm run build`（前端）+ `cargo check`（后端）零 error、零 warning

## 2. 性能三铁律（code review checklist，REQUIREMENTS.md §4.3）

- 文件列表只做虚拟滚动，DOM 只有可见行
- 图标/缓存有上限（LRU），只对可见窗格生效
- 前端 store 不囤整目录元数据；扫描/排序/过滤全部在 Rust 端分页下发
- 另加：布局树操作只允许写 `lib/layoutTree.ts` 纯函数并配单测

## 3. IPC 与类型

- IPC 类型唯一来源是 Rust 结构体；TS 侧手工镜像于 `src/lib/ipc.ts`（serde `rename_all = "camelCase"`），**禁止只改一端**
- 改命令签名必须双端同步：`src-tauri/src/commands/*` + `src/lib/ipc.ts`

## 4. 组件标准（速览，详版见 docs/agents/ui-standards.md）

- **绘制或更新任何 UI 前必须先通读 ui-standards.md**，完成后按其验收清单自查；规范未覆盖的视觉偏差修完后把结论补回该文档条款
- 所有颜色、字号、行高、间距、圆角、阴影只允许定义在 `src/index.css` 的 `--np-*` CSS 变量里，组件样式禁止裸值
- Blueprint 内置优先，没有的 token 化自研（np-* 前缀）；图标唯一来源 lucide-react，唯一渲染入口 `components/AppIcon.tsx`
- 全局密度 small：列表行高 28、控件高 24、正文 13px、辅助 11px；Blueprint 自带默认样式必须显式覆盖（覆盖/规避清单见 ui-standards §4.7/§4.9）
- 流程：先查 features.md 现状 → 再查 ui-standards.md；PR 中出现裸色值/裸像素即打回

## 5. 目录约定（结构总表见 REQUIREMENTS.md §6.2）

- `src/index.css` = token + 全局/组件样式（唯一样式文件）；`src/lib/tokens.ts` = JS 侧密度常量（与 CSS token 同名同值，改一处必须改另一处）
- `src/lib/fileIcons.ts` = 图标/类型映射；`src/lib/shortcuts.ts` = 快捷键清单单一来源（设置「快捷键」页渲染，与 `keyboard.test.ts` 双向对齐；新增快捷键 = 先改清单再实现）
- `design/preview.html` = 独立静态 UI 预览（不参与构建）；`tools/gen-file-icon-preview.mjs` 生成全量图标预览页
- 用户偏好统一存 `settings.json`、工作区 = `workspaces/*.json`，UI 偏好禁止直写 localStorage（完整口径见 features.md §12.6）

## 6. 测试要求

- `lib/layoutTree.ts` 改动必须带 vitest 用例；`lib/path.ts` 行为由 `path.test.ts` 锁定，改行为先改用例
- 全局快捷键（`lib/keyboard.ts`）新增/改动必须同步 `lib/shortcuts.ts` 清单，且 `keyboard.test.ts` 覆盖对齐用例保持全绿
- Rust `fs`/`jobs` 纯逻辑（排序/路径/冲突/分页）必须带 cargo test；图标映射（`lib/fileIcons.ts`）扩展时补映射断言
- 皮肤（`lib/skin.ts` 名单）新增 = 名单登记一处，`skin.test.ts` 登记完整性守卫自动覆盖（方案名单 / EN 词条 / 预览卡 / 真圆 token / 深色块成对覆写 / 反色导航行子元素随行）；改皮肤 token 后跑 `node tools/skin-audit.mjs --all`（ui-standards §4.13）
- 六条规范审计测试（新代码违反即 CI 失败）：
  - `iconRule.test.ts` = lucide 图标只许经 `AppIcon`/`ic()` 渲染（除 AppIcon.tsx 本体）
  - `apiBinding.test.ts` = `lib/ipc.ts` 的 api 方法必须有 UI 调用点（防死绑定滞留）
  - `cssClasses.test.ts` = TSX 引用的 `np-*` 类必须在 index.css 有定义或入白名单（白名单仅收 JS 查询钩子/语义标记类，新成员必须注释理由）
  - `i18nCoverage.test.ts` = 英文覆盖四合一审计：t()/t2() 字面量键（含 CJK）必须入 EN 词典或白名单（白名单仅收 Rust 写盘硬编码后缀等回落中文即正确的串，新成员必须注释理由）、typeName 全部输出已收录、数据文件功能名/描述/分类标签已收录、EN 词典无死词条。新增用户可见文案 = 中文源串入代码 + EN 词条入 `lib/i18n.ts`，缺一测试即红
  - `winedgePair.test.ts` = glasswin 画布 ↔ 顶缘盖板成对审计：index.css 中 glasswin 作用域凡 body 直铺画布背景的规则必须与 `.np-winedge-top` 同规则成对逐字同源（盖板靠克隆画布盖合成器毛刺，两套独立绘制必漂移——2026-11-18/19「顶栏白条」两次复发的根因）；custom 模式克隆必须含图片与蒙版浅深各一
  - `frostFamily.test.ts` = 强霜浮层家族成员审计：glasswin 下凡浮离画布之上的浮层面板（菜单/Popover 内容面/气泡/自绘下拉/功能库面板）必须入强霜家族（弹层参数 + backdrop-filter），半透明面无模糊即「穿透病」；新浮层 = index.css 家族规则补选择器 + 测试名单补成员（须注理由）

## 7. 提交与自动同步

- Conventional Commits：`feat: / fix: / refactor: / docs: / test: / chore:`；涉及 UI 的提交必须说明是否新增 token、是否新增依赖
- **自动双端同步**：每次代码修改完成且构建/测试全绿后，AI 代理须自动提交并 `git push origin <branch>` 同步 GitHub 与 Gitee 双端（origin 已配置双 push 地址），无需等待用户指示
- 未全绿（测试/构建失败）或半成品代码**不得推送**；禁用 force push 等破坏性操作；推送失败（网络等）须如实告知用户

## 8. 开源合规（速览，详版见 docs/agents/opensource.md）

- 本项目以 MIT 许可开源；一切依赖与资产按「将随本项目一并再分发」口径评估
- **AGPL 系依赖是硬红线**（传染整个作品 + 网络条款，如 MuPDF、Ghostscript），任何引入建议直接打回
- 依赖只允许宽松协议（MIT/Apache-2.0/BSD/0BSD）；引入任何 GPL 系依赖需在 REQUIREMENTS.md 层面重新决策

## 9. 发布（双端 Release，全流程见 docs/release.md）

- **触发规则：用户说「发布新版本」即无需再确认，全自动执行 Gitee + GitHub 双端 Release**
- 固定流水线：bump 五处版本 + update.json notes → 全绿 → 提交推送打 tag（**tag 必须先到远端**）→ `tools/build-release.ps1` 出四件产物 → 写 `dist-release/v<版本>/release-notes.md` → Gitee 浏览器自动化 + GitHub `tools/publish-release.ps1` → `latest.json` 复制仓库根提交推送（双端 raw 端点即 updater 端点）
- 发行说明硬性格式（三段双语标题 ✨新增 New/⚡改进 Improved/🐛修复 Fixed + 加粗双语短标题 + 英文描述行）与贡献者致谢口径（社区用户建议催生的条目，标题尾加 `（感谢@名字）`）见 docs/release.md §3
- 发行说明内容口径：**永远相对上一个 release（上一版发布版本）撰写**——「上一个 release」= 最近一次对外发布的版本（对应 git tag，如 v0.2.0，且其发行说明存于 `dist-release/v<上一版>/release-notes.md`）；本版三段逐条回答「相对该版本新增/改进/修复了什么」，基线 = 上一 release 的 tag 到 HEAD 的变更全集；上一 release 说明已收录的条目不得重复，纯内部工程改动不单列（细则同见 docs/release.md §3）
