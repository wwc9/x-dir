/* ════════════════════════════════════════════════════════════════
   sheet.js — 组件总览（三案共享模板）
   同一套 DOM 喂给三案主题 CSS：差异全部来自样式，保证可比性。
   09 个分区：按钮 / 输入 / 选择 / 导航 / 列表状态 / 数据 / 浮层 / 对话框 / 色板字体
   ════════════════════════════════════════════════════════════════ */
window.sheetHtml = function (T) {
  // 文件类型图标自动挂 t-* 语义色类（与引擎 TYPES 同源）
  const TCLS = { folder: 't-dir', 'folder-open': 't-dir', drv: 't-disk', 'file-code': 't-code', braces: 't-json', 'file-text': 't-md', image: 't-img', archive: 't-zip', package: 't-exe', 'table-2': 't-sheet', 'file-cog': 't-cfg', terminal: 't-ps', globe: 't-web', lock: 't-lock', file: 't-file' };
  const ic = (n, cls = '') => `<svg class="ic ${TCLS[n] || ''} ${cls}"><use href="#i-${n}"/></svg>`;
  const kbd = (k) => `<span class="x-kbd-grp">${k.split('+').map((x) => `<span class="x-kbd">${x}</span>`).join('')}</span>`;
  const btn = (cls, n, icon) => `<button type="button" class="x-btn ${cls}">${icon ? ic(icon) : ''}<span>${n}</span></button>`;
  const ib = (icon, cls = '') => `<button type="button" class="x-ibtn ${cls}">${ic(icon)}</button>`;
  const chk = (on, n, mix, dis) => `<button type="button" class="x-chk ${on ? 'on' : ''} ${mix ? 'mix' : ''}"${dis ? ' disabled' : ''}><span class="x-box">${ic(mix ? 'minus' : 'check')}</span><span>${n}</span></button>`;
  const rad = (on, n) => `<button type="button" class="x-rad ${on ? 'on' : ''}"><span class="x-dot"></span><span>${n}</span></button>`;
  const sw = (on, n, dis) => `<button type="button" class="x-sw ${on ? 'on' : ''}"${dis ? ' disabled' : ''}><span class="x-sw-t"></span>${n ? `<span>${n}</span>` : ''}</button>`;
  const seg = (on, items, icons) => `<span class="x-seg">${items.map((n, i) => `<button type="button" class="x-seg-i ${i === on ? 'on' : ''} ${icons ? 'ic-only' : ''}">${icons ? ic(icons[i]) : ''}${icons ? '' : n}</button>`).join('')}</span>`;
  const slider = (v) => `<span class="x-slider"><span class="x-sl-t"><span class="x-sl-f" style="width:${v}%"></span><span class="x-sl-th" style="left:${v}%"></span></span><span class="x-sl-v mono">${v}</span></span>`;
  const inp = (cls, val, ph, icon, extra) => `<span class="x-inp ${cls}">${icon ? ic(icon) : ''}<input value="${val || ''}" placeholder="${ph || ''}"${/dis/.test(cls) ? ' disabled' : ''} spellcheck="false">${extra || ''}</span>`;
  const sel = (open, n) => `<button type="button" class="x-btn sec x-sel ${open ? 'open' : ''}"><span>${n}</span>${ic('chevron-down', 'x-sel-c')}</button>`;
  const badge = (n, cls = '') => `<span class="x-badge ${cls}">${n}</span>`;
  const tab = (on, icon, n, cls = '') => `<button type="button" class="x-tab ${on ? 'on' : ''} ${cls}">${T.led ? '<span class="led"></span>' : ''}${T.ix || T.led ? `<span class="idx mono">01</span>` : ''}${ic(icon)}<span class="x-tab-n">${n}</span><span class="x-tab-x">${ic('x')}</span></button>`;
  const kv = (k, v) => `<span class="x-kv"><span class="x-k mono">${k}</span><b>${v}</b></span>`;
  const tip = (n, k) => `<span class="x-tip static">${n}${k ? kbd(k) : ''}</span>`;
  const toast = (n, cls) => `<span class="x-toast static ${cls}"><span class="led ${cls === 'ok' ? 'ok' : cls === 'err' ? 'err' : cls === 'warn' ? 'warn' : 'on'}"></span>${n}</span>`;
  const tree = (d, open, icon, n, cls = '') => `<div class="x-trow ${cls}" style="--d:${d}"><span class="x-tw ${open ? 'open' : ''}">${open ? ic('chevron-right') : ''}</span>${ic(icon)}<span>${n}</span></div>`;
  const row = (icon, cls, n, state, badgeHtml = '') => `<div class="x-row ${cls}">${T.ix ? '<span class="x-rc ix mono">07</span>' : ''}<span class="x-rc name">${T.led ? '<span class="led"></span>' : ''}${ic(icon)}<span class="x-nm">${n}</span>${badgeHtml}</span><span class="x-rc type">${state}</span><span class="x-rc size">1.2 MB</span><span class="x-rc size">--</span></div>`;
  const MI = (icon, n, k, cls = '', tail = '') => `<div class="x-mi ${cls}"><span class="x-mi-ic">${icon ? ic(icon) : ''}</span><span class="x-mi-n">${n}</span>${tail}${k ? kbd(k) : ''}</div>`;

  const cap = (n, en = '') => `<div class="sh-cap"><b>${n}</b>${en ? `<span class="mono">${en}</span>` : ''}</div>`;
  const item = (n, en, demo, cls = '') => `<div class="sh-item ${cls}">${cap(n, en)}<div class="sh-demo">${demo}</div></div>`;
  const sec = (no, t, en, body, grid = '') => `<section class="sh-sec"><div class="sh-sec-h"><span class="sh-no mono">${no}</span><span class="sh-sec-t">${t}</span><span class="sh-sec-en mono">${en}</span></div><div class="sh-panel"><div class="sh-grid ${grid}">${body}</div></div></section>`;

  /* ── 01 按钮 ── */
  const S1 = sec('01', '按钮', 'BUTTONS',
    item('主操作', 'Primary · 唯一强调', btn('pri', '压缩为 ZIP', 'archive') + btn('pri is-hover', '悬停') + btn('pri is-on', '按压') + btn('pri is-focus', '键盘焦点') + `<button type="button" class="x-btn pri" disabled><span>不可用</span></button>`)
    + item('次操作 / 幽灵', 'Secondary · Ghost', btn('sec', '新建文件夹', 'folder-plus') + btn('sec is-hover', '悬停') + btn('gho', '取消') + btn('gho is-hover', '悬停') + btn('sec is-focus', '键盘焦点'))
    + item('图标钮', 'Icon button · 24px', ib('copy') + ib('scissors') + ib('star', 'on') + ib('eye', 'on') + ib('refresh-cw') + ib('settings-2') + ib('pin') + ib('trash-2', 'dgr') + ib('x', 'dis') + `<span class="sh-note">第 4 枚为开关态（.on），第 8 枚为危险悬停态</span>`)
    + item('危险操作', 'Danger · 仅删除类', btn('dgr-s', '删除', 'trash-2') + btn('dgr-s is-hover', '悬停') + btn('dgr', '清空列表') + btn('dgr is-hover', '悬停') + `<button type="button" class="x-btn dgr-s" disabled><span>不可用</span></button>`));

  /* ── 02 输入 ── */
  const S2 = sec('02', '输入', 'INPUTS',
    item('文本框', 'Text field', inp('w160', '', '输入文件名') + inp('w160 is-focus', '设计稿-v2') + inp('w160 dis', '不可用'))
    + item('图标 / 后缀 / 步进', 'Affix · Stepper', inp('w160', '', '搜索', 'search') + inp('w96', '2048', '', '', '<span class="x-suffix">KB</span>')
      + `<span class="x-inp w96"><input value="3"><span class="x-step"><button type="button">${ic('chevron-up')}</button><button type="button">${ic('chevron-down')}</button></span></span>`)
    + item('校验与说明', 'Validation', `<div class="x-fld"><span class="x-lab">文件名</span>${inp('w240 is-err', '年度:报告*')}<span class="x-err-t">文件名不能包含：\\ / : * ? " &lt; &gt; |</span></div>`)
    + item('帮助说明', 'Help text', `<div class="x-fld"><span class="x-lab">输出目录</span>${inp('w240', 'E:\\Tools')}<span class="x-help">留空则输出到源文件所在目录</span></div>`)
    + item('下拉选择', 'NpSelect', sel(false, '自动跳过') + sel(true, '自动跳过')
      + `<div class="x-menu static">${MI('check', '自动跳过', '', 'on') + MI('', '追加序号') + MI('', '覆盖') + '<div class="x-msep"></div>' + MI('', '询问我…')}</div>`)
    + item('带清除', 'Clearable', inp('w160', '', '', 'search', ib('x'))));

  /* ── 03 选择 ── */
  const S3 = sec('03', '选择控件', 'CHOICE CONTROLS',
    item('复选框', 'Checkbox', chk(true, '显示隐藏文件') + chk(false, '显示文件扩展名') + chk(true, '混合状态', true) + chk(true, '不可用', false, true))
    + item('单选', 'Radio', rad(false, '小图标') + rad(true, '中等图标') + rad(false, '大图标'))
    + item('开关', 'Switch', sw(true, '窗口毛玻璃') + sw(false, '真实文件图标') + sw(true, '不可用', true) + sw(false) + sw(true))
    + item('分段控件', 'Segmented', seg(1, ['列表', '详细信息', '图标']) + seg(0, ['', '', ''], ['list', 'grid-2x2', 'columns-2']) + seg(2, ['剪切', '复制', '移动'], ['scissors', 'copy', 'folder-open']))
    + item('滑杆', 'Slider', slider(62) + slider(15) + slider(100))
    + item('筛选 chip', 'Filter chip', `<button type="button" class="x-chip on">${ic('check')}<span>图片</span></button><button type="button" class="x-chip on">${ic('check')}<span>文档</span></button><button type="button" class="x-chip"><span>压缩包</span></button><button type="button" class="x-chip on"><span>本年修改</span><span class="x-tab-x">${ic('x')}</span></button>`));

  /* ── 04 导航 ── */
  const S4 = sec('04', '导航', 'NAVIGATION',
    item('标签页', 'Tabs', `<div class="x-tabs">${tab(true, 'folder', 'x-dir') + tab(false, 'folder', 'src') + tab(false, 'folder-open', 'design') + ib('plus')}</div>`)
    + item('地址栏 / 面包屑', 'Address · Breadcrumb', `<span class="x-addr" style="flex:1 1 240px;max-width:380px;height:26px;margin:0"><span class="x-addr-p mono">&gt;</span><span class="x-crumb"><span class="x-crumb-i">${ic('drv')}文件 (E:)</span><span class="x-crumb-s">${ic('chevron-right')}</span><span class="x-crumb-i">${ic('folder')}Code</span><span class="x-crumb-s">${ic('chevron-right')}</span><span class="x-crumb-i on">${ic('folder')}x-dir</span></span><span class="x-addr-full mono">E:\\Code\\x-dir</span></span>`)
    + item('方案 chip', 'Layout preset', `<button type="button" class="x-sch on">双栏工作台<span class="x-sch-x">${ic('x')}</span></button><button type="button" class="x-sch">默认方案</button><button type="button" class="x-sch">四窗格 · 审计</button>`)
    + item('导航树', 'Nav tree', `<div class="sh-tree">${tree(0, true, 'monitor', '此电脑') + tree(1, true, 'drv', '文件 (E:)') + tree(2, true, 'folder', 'Code') + tree(3, true, 'folder', 'x-dir', 'on') + tree(4, false, 'folder', 'src', 'is-hover') + tree(4, true, 'folder', 'design')}</div>`, 'wide-tree')
    + item('侧栏收藏', 'Favorites', `<div class="sh-fav"><div class="x-fgroup"><span class="x-tw open">${ic('chevron-down')}</span>工作<span class="x-fgc mono">2</span></div><div class="x-fitem on">${ic('folder', 't-dir')}<div class="x-fi-t"><b>x-dir</b><small>E:\\Code\\x-dir</small></div></div><div class="x-fitem">${ic('folder', 't-dir')}<div class="x-fi-t"><b>auditcube</b><small>E:\\Code\\auditcube</small></div></div></div>`, 'wide-tree'));

  /* ── 05 列表状态 ── */
  const S5ROWS = row('folder', '', 'src', '默认') + row('folder', 'is-hover', 'src-tauri', '悬停')
    + row('file-text', 'sel', 'AGENTS.md', '选中') + row('file-text', 'sel focus', 'REQUIREMENTS.md', '锚点选中')
    + row('file-text', 'sel', 'PROMO.md', '多选') + row('braces', 'cut', 'package.json', '剪切')
    + row('folder', 'dim', '.github', '隐藏文件', badge('隐藏', 'hid')) + row('folder', 'is-drop', 'tools', '拖放目标')
    + `<div class="x-row is-ren">${T.ix ? '<span class="x-rc ix mono">09</span>' : ''}<span class="x-rc name">${T.led ? '<span class="led"></span>' : ''}${ic('image', 't-img')}<span class="x-inp x-ren is-focus"><input value="设计稿.png" spellcheck="false"></span></span><span class="x-rc type">行内重命名</span><span class="x-rc size">1.8 MB</span><span class="x-rc size">--</span></div>`
    + `<div class="x-row">${T.ix ? '<span class="x-rc ix mono">10</span>' : ''}<span class="x-rc name">${T.led ? '<span class="led"></span>' : ''}${ic('drv')}<span class="x-nm">文件 (E:)</span><span class="x-cap warn"><i style="width:71%"></i></span></span><span class="x-rc type">容量条</span><span class="x-rc size">1107 GB</span><span class="x-rc size">321 GB</span></div>`;
  const S5 = sec('05', '列表状态', 'ROW STATES',
    `<div class="sh-item wide">${cap('文件行全状态', '类型列位置即状态名')}<div class="sh-list ${T.ix ? 'sh-list5' : ''}">${S5ROWS}</div></div>`, 'c1');

  /* ── 06 数据 ── */
  const S6 = sec('06', '数据展示', 'DATA',
    item('徽标', 'Badge', badge('12') + badge('128') + badge('NEW', 'new') + badge('隐藏', 'hid')
      + badge('PDF', 't-pdf') + badge('IMG', 't-img') + badge('ZIP', 't-zip') + badge('CODE', 't-code') + badge('EXE', 't-exe') + badge('XLS', 't-sheet'))
    + item('状态徽标', 'Status badge', `<span class="x-badge st"><span class="led ok"></span>已同步</span><span class="x-badge st"><span class="led err"></span>被占用</span><span class="x-badge st"><span class="led warn"></span>仅联机</span><span class="x-badge st"><span class="led on"></span>复制中</span>`)
    + item('进度条', 'Progress', `<span class="sh-prog"><i style="width:62%"></i></span><span class="sh-prog"><i style="width:100%"></i></span><span class="sh-prog indet"><i></i></span><span class="x-segbar">${Array.from({ length: 20 }, (_, i) => `<i class="${i < 13 ? 'on' : ''}"></i>`).join('')}</span><span class="sh-prog cancel"><i style="width:38%"></i></span>`)
    + item('容量条', 'Capacity', `<span class="x-cap"><i style="width:39%"></i></span><span class="x-cap warn"><i style="width:78%"></i></span><span class="x-cap bad"><i style="width:94%"></i></span><span class="x-cap big"><i style="width:59%"></i></span>`)
    + item('指标卡', 'KPI', `<span class="x-kpi"><span class="x-kpi-n">128,420</span><span class="x-kpi-l">文件</span></span><span class="x-kpi"><span class="x-kpi-n">12,040</span><span class="x-kpi-l">文件夹</span></span><span class="x-kpi"><span class="x-kpi-n">448 GB</span><span class="x-kpi-l">已用空间</span></span>`)
    + item('遥测读数', 'Telemetry', kv(T.labels.items, '<span class="num">21</span>') + kv(T.labels.sel, '<span class="num">3</span>') + kv(T.labels.free, '<span class="num">659 GB</span>') + kv('', '<span class="num">14:52:07</span>'))
    + item('类型图标', 'File type icon', `<div class="sh-icons">${[
      ['folder', 't-dir', '文件夹'], ['file-code', 't-code', '源码'], ['braces', 't-json', 'JSON'], ['file-text', 't-md', 'MD'],
      ['image', 't-img', '图像'], ['archive', 't-zip', '压缩'], ['package', 't-exe', '程序'], ['table-2', 't-sheet', '表格'],
      ['file-cog', 't-cfg', '配置'], ['terminal', 't-ps', '脚本'], ['globe', 't-web', '网页'], ['drv', 't-disk', '磁盘'],
    ].map((x) => `<span>${ic(x[0], x[1])}${x[2]}</span>`).join('')}</div>`, 'wide'));

  /* ── 07 浮层 ── */
  const S7 = sec('07', '浮层', 'OVERLAYS',
    item('下拉菜单', 'Menu', `<div class="x-menu static">${MI('check', '单格') + MI('check', '左右两栏 1×2', '', 'on') + MI('check', '上下两行 2×1') + MI('check', '三栏 1×3') + '<div class="x-msep"></div>' + MI('', '更多布局…', '', '', `<span class="x-msub">${ic('chevron-right')}</span>`) + MI('layers', '管理布局方案…', 'Ctrl+Alt+P') + MI('plus', '保存当前布局…', 'Ctrl+Alt+S')}</div>`)
    + item('右键菜单', 'Context menu', `<div class="x-menu static">${MI('', '打开', 'Enter') + MI('', '在新标签页打开', 'Ctrl+Enter') + '<div class="x-msep"></div>' + MI('scissors', '剪切', 'Ctrl+X') + MI('copy', '复制', 'Ctrl+C') + MI('clipboard-list', '粘贴', 'Ctrl+V', 'is-dis') + '<div class="x-msep"></div>' + MI('square-pen', '重命名', 'F2') + MI('trash-2', '删除到回收站', 'Delete', 'danger') + MI('', '固定到暂存区', '', 'on', ic('check'))}</div>`)
    + item('气泡提示', 'Tooltip · 键帽', tip('全盘搜索', 'Ctrl+Alt+F') + tip('刷新') + tip('拖动调整列宽 · 双击恢复默认'))
    + item('轻提示', 'Toast', toast('已复制 3 个项目', 'ok') + toast('1 项操作失败：文件被占用', 'err') + toast('已取消任务', 'warn') + toast('已刷新'))
    + item('弹出面板', 'Popover', `<div class="x-pop"><div class="x-pop-h">${ic('settings-2')}<b>快速设置</b>${ib('x')}</div><div class="x-pop-row"><span>显示隐藏文件</span>${sw(true)}</div><div class="x-pop-row"><span>预览面板</span>${sw(false)}</div><div class="x-pop-row"><span>视图密度</span>${sel(false, '紧凑')}</div></div>`));

  /* ── 08 对话框 ── */
  const S8 = sec('08', '对话框', 'DIALOGS',
    `<div class="sh-item wide">${cap('确认型 / 表单型', '标题必有 · 页脚主操作右对齐')}<div class="x-dlg-grid">`
    + `<div class="x-dlg x-dlg-inline"><div class="x-dlg-h"><span class="x-dlg-ic">${ic('trash-2')}</span><span class="x-dlg-t">删除 3 个项目</span>${ib('x')}</div>
       <div class="x-dlg-b"><span>确实要把这 3 个项目移入回收站吗？被占用的文件会自动跳过。</span>
       <div class="x-dlg-n"><span>E:\\Code\\x-dir\\src</span><span>E:\\Code\\x-dir\\src-tauri</span><span>E:\\Code\\x-dir\\AGENTS.md</span></div></div>
       <div class="x-dlg-f"><span class="x-sp"></span>${btn('sec', '取消')}${btn('dgr-s', '删除', 'trash-2')}</div></div>`
    + `<div class="x-dlg x-dlg-inline"><div class="x-dlg-h"><span class="x-dlg-ic">${ic('square-pen')}</span><span class="x-dlg-t">批量重命名</span>${ib('x')}</div>
       <div class="x-dlg-b"><div class="x-dlg-row"><span class="x-lab">规则</span>${inp('w240', '去序号前缀')}<span class="x-lab">应用范围</span>${seg(1, ['全部', '仅文件', '仅文件夹'])}
       <span class="x-lab">命名冲突</span>${sel(false, '自动跳过')}<span class="x-lab">保留修改时间</span>${sw(true)}</div>
       <div class="x-dlg-n"><span>输出预览：E:\\Code\\x-dir\\设计稿.png</span><span>同名文件自动追加序号 (2)</span></div></div>
       <div class="x-dlg-f"><span class="x-sp"></span>${btn('sec', '预览')}${btn('pri', '开始重命名')}</div></div>`
    + `</div></div>`, 'c1');

  /* ── 09 色板 · 字体 · 形状 ── */
  const S9 = sec('09', '设计语言', 'TOKENS · TYPE · SHAPE',
    item('色板', 'Palette', `<div class="sh-swrow">${T.tokens.map((t) => `<span class="sh-sw"><i style="background:var(${t[1]})"></i><div><b>${t[0]}</b><span class="mono">${t[2]}</span></div></span>`).join('')}</div>`, 'wide')
    + item('字体', 'Type · 13 / 11', `<div class="sh-type"><div><b>正文 13 · 源代码 应用程序 压缩文件</b><span class="mono">--font-ui</span></div><div><b class="sm">辅助 11 · 刚刚 修改 · 1.2 MB</b><span class="mono">--font-sm</span></div><div><span class="mono sm">等宽标签 11 · ITEMS 021 · FREE 659 GB</span><span class="mono">--mono</span></div></div>`)
    + item('指示灯', 'LED lamp', `<div class="sh-led-row"><span><span class="led on"></span>点亮</span><span><span class="led"></span>熄灭</span><span><span class="led ok"></span>成功</span><span><span class="led warn"></span>警告</span><span><span class="led err"></span>错误</span><span><span class="led info"></span>信息</span></div>`)
    + item('圆角与投影', 'Radius · Elevation', `<div class="sh-radius"><i style="border-radius:var(--r-pane);background:var(--surface);box-shadow:var(--shadow)"></i><span>面板 var(--r-pane)</span><i style="border-radius:var(--r-ctl);background:var(--acc)"></i><span>控件 var(--r-ctl)</span><i style="border-radius:var(--r-sm);background:var(--surface-2)"></i><span>小件 var(--r-sm)</span></div>`)
    + item('动效', 'Motion', `<div class="sh-motion"><span class="mono">--dur-fast 0.15s · hover / 微反馈</span><span class="mono">--dur-med 0.18s · 控件切换</span><span class="mono">--dur-slow 0.26s · 进出场</span></div>`));

  return `
  <div class="sh-wrap">
    <header class="sh-head">
      <div class="sh-kicker mono">X-DIR TECH SKIN · 方案 ${T.no} / A B C</div>
      <h1 class="sh-title">${T.name}<small class="mono">${T.en}</small></h1>
      <p class="sh-pitch">${T.pitch}</p>
      <div class="sh-traits">${T.traits.map((t) => `<div class="sh-trait"><b class="mono">${t[0]}</b><span>${t[1]}</span></div>`).join('')}</div>
    </header>
    ${S1}${S2}${S3}${S4}${S5}${S6}${S7}${S8}${S9}
  </div>`;
};
