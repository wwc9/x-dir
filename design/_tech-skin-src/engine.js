/* ════════════════════════════════════════════════════════════════
   engine.js — 三案共享交互引擎
   假数据（真实项目目录口径）+ 两窗格渲染 + 选中/排序/导航 +
   浮层（右键菜单/下拉/对话框/气泡/轻提示）+ 假任务进度 + 预览控制条。
   所有差异（行号列 / LED 灯 / 遥测标签文案）由 window.THEME 开关驱动。
   ════════════════════════════════════════════════════════════════ */
(() => {
  const T = window.THEME;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ic = (n, cls = '') => `<svg class="ic ${cls}"><use href="#i-${n}"/></svg>`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const kbdHtml = (k) => `<span class="x-kbd-grp">${k.split('+').map((x) => `<span class="x-kbd">${x}</span>`).join('')}</span>`;

  /* ───────────── 假数据 ───────────── */
  const THIS_PC = '::{ThisPC}';
  const DRIVES = [
    { name: '系统 (C:)', ltr: 'C', type: '本地磁盘', total: 493, free: 225 },
    { name: '软件 (D:)', ltr: 'D', type: '本地磁盘', total: 300, free: 182 },
    { name: '文件 (E:)', ltr: 'E', type: '本地磁盘', total: 1107, free: 659 },
  ];
  // m = 分钟前；hidden = 隐藏文件
  const D = (name, m = 600, hidden = 0) => ({ d: 1, name, m, s: 0, hidden });
  const F = (name, s, m = 600) => ({ d: 0, name, s, m });
  const FS = {
    [THIS_PC]: DRIVES.map((d) => ({ d: 1, drive: 1, ...d, s: d.total * 2 ** 30, m: 0 })),
    'E:\\Code\\x-dir': [
      D('src', 20), D('src-tauri', 30), D('design', 1080), D('docs', 1270), D('tools', 960), D('node_modules', 1800),
      D('.github', 5200, 1),
      F('AGENTS.md', 8412, 1), F('REQUIREMENTS.md', 41236, 1000), F('PROMO.md', 18920, 6200),
      F('package.json', 1843, 300), F('package-lock.json', 482110, 300), F('Cargo.lock', 68420, 312),
      F('tsconfig.json', 620, 14000), F('update.json', 412, 6200), F('latest.json', 405, 6200),
      F('README.md', 15320, 3800), F('_mainstate.png', 482304, 5),
    ],
    'E:\\Code': [
      D('x-dir', 1), D('auditcube', 3800), D('wwcai', 1400), D('sandbox', 11000),
      F('.gitignore', 42, 36000), F('工作日志.md', 20481, 900),
    ],
    'E:\\': [
      D('AI', 30000), D('Business', 30000), D('Code', 1), D('Job', 30000), D('Life', 9000), D('Study', 30000),
      D('Tools', 30000), D('Users', 7000), D('tmp', 2600), D('wwcnote', 2300),
      F('x-dir_v0.2.1_portable.zip', 4613734, 900), F('工作日志.md', 20481, 900), F('架构图-布局引擎.png', 184320, 1600),
    ],
    'D:\\': [
      D('Dev', 40000), D('Games', 90000), D('Installers', 14000), D('Media', 80000), D('VMs', 120000),
      F('readme.txt', 356, 900000),
    ],
    'C:\\': [
      D('PerfLogs', 900000), D('Program Files', 17000), D('Program Files (x86)', 30000), D('Users', 400), D('Windows', 2400),
      F('pagefile.sys', 8589934592, 900),
    ],
    'E:\\Code\\x-dir\\src': [
      D('components', 20), D('lib', 100), D('stores', 1300), D('preview', 1700),
      F('App.tsx', 18240, 20), F('main.tsx', 420, 360000), F('index.css', 412360, 12), F('vite-env.d.ts', 38, 360000),
    ],
    'E:\\Code\\x-dir\\src\\components': [
      F('AppIcon.tsx', 8120, 4200), F('ContextMenu.tsx', 14200, 9000), F('DialogHost.tsx', 21400, 3000),
      F('FileList.tsx', 38200, 60), F('NpSelect.tsx', 6200, 21000), F('Pane.tsx', 27400, 60), F('Seg.tsx', 4100, 21000),
      F('Sidebar.tsx', 12300, 4200),
    ],
    'E:\\Code\\x-dir\\src\\lib': [
      F('fileIcons.ts', 16200, 2000), F('i18n.ts', 48200, 400), F('ipc.ts', 21400, 900),
      F('keyboard.ts', 9800, 1300), F('layoutTree.ts', 12400, 6000), F('path.ts', 4200, 9000), F('shortcuts.ts', 3800, 1300),
    ],
    'E:\\Code\\x-dir\\src-tauri': [
      D('src', 30), D('icons', 6000), D('capabilities', 14000),
      F('Cargo.toml', 1840, 1400), F('Cargo.lock', 221340, 312), F('tauri.conf.json', 2960, 1400), F('build.rs', 412, 360000),
    ],
    'E:\\Code\\x-dir\\design': [
      D('_tech-skin-src', 1),
      F('tech-skin-proposal-a-nebula.html', 61200, 1), F('tech-skin-proposal-b-orbital.html', 63800, 1),
      F('tech-skin-proposal-c-matrix.html', 65100, 1), F('preview.html', 18240, 9000), F('PROMO-分镜.md', 3200, 6200),
    ],
    'E:\\Code\\x-dir\\docs': [
      D('agents', 1270), F('release.md', 12400, 6200), F('cli-interface.md', 9800, 8000), F('README.md', 2100, 14000),
    ],
    'E:\\Code\\x-dir\\tools': [
      F('build-release.ps1', 6200, 6200), F('gen-logo-icon.mjs', 4800, 14000), F('readme-shots.ps1', 5200, 6200),
      F('promo-scene.mjs', 11200, 5000),
    ],
    'E:\\Code\\x-dir\\node_modules': [
      D('.vite', 300), D('@blueprintjs', 1800), D('@tanstack', 1800), D('lucide-react', 1800), D('react', 1800), D('vite', 300),
    ],
  };

  const TYPES = {
    dir: ['folder', '文件夹'], disk: ['drv', '本地磁盘'], code: ['file-code', '源代码'],
    json: ['braces', 'JSON 文件'], md: ['file-text', 'Markdown 文档'], txt: ['file-text', '文本文档'],
    img: ['image', '图像文件'], zip: ['archive', '压缩文件'], exe: ['package', '应用程序'],
    sheet: ['table-2', 'Excel 工作表'], cfg: ['file-cog', '配置文件'], ps: ['terminal', 'PowerShell 脚本'],
    web: ['globe', '网页'], lock: ['lock', '锁文件'], file: ['file', '文件'],
  };
  const EXT = {
    ts: 'code', tsx: 'code', rs: 'code', js: 'code', mjs: 'code', css: 'code', json: 'json', md: 'md', txt: 'txt', log: 'txt',
    png: 'img', jpg: 'img', svg: 'img', webp: 'img', zip: 'zip', '7z': 'zip', exe: 'exe', msi: 'exe', xlsx: 'sheet',
    toml: 'cfg', conf: 'cfg', ini: 'cfg', ps1: 'ps', html: 'web', lock: 'lock',
  };
  const kindOf = (e) => (e.drive ? 'disk' : e.d ? 'dir' : (EXT[e.name.toLowerCase().split('.').pop()] || 'file'));
  const pad = (n) => String(n).padStart(2, '0');
  const NOW = new Date(2026, 11, 26, 14, 52);
  const when = (m) => {
    const d = new Date(NOW - m * 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return `${m} 分钟前`;
    if (m < 600) return `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const fmtSize = (n) => {
    if (!n) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
  };
  const join = (dir, name) => (/[\\:]$/.test(dir) ? dir : dir + '\\') + name;
  const parentOf = (path) => {
    if (path === THIS_PC) return null;
    const t = path.replace(/\\+$/, ''); const i = t.lastIndexOf('\\');
    if (i <= 2) return t.length <= 3 ? THIS_PC : t.slice(0, 3);
    return t.slice(0, i);
  };
  const titleOf = (path) => (path === THIS_PC ? '此电脑' : path.replace(/\\+$/, '').split('\\').pop() || path);
  const driveOf = (path) => (path && path !== THIS_PC ? DRIVES.find((d) => d.ltr === path[0]) : null);

  /* ───────────── 状态 ───────────── */
  const P = {
    p1: {
      tabs: ['E:\\Code\\x-dir'], at: 0, hist: ['E:\\Code\\x-dir'], hi: 0, sort: { k: 'name', d: 1 }, anchor: 'src',
      sel: new Set(['src', 'src-tauri', 'AGENTS.md']), cut: new Set(['package.json', 'package-lock.json']),
    },
    p2: { tabs: [THIS_PC], at: 0, hist: [THIS_PC], hi: 0, sort: { k: 'name', d: 1 }, anchor: null, sel: new Set() },
  };
  let active = 'p1';
  const cur = (p) => p.hist[p.hi];
  const listing = (path) => FS[path] || [];

  function sorted(p, items) {
    const { k, d } = p.sort;
    return [...items].sort((a, b) => {
      // 盘符行：默认按盘符字母序（资源管理器口径），仅总大小/可用空间按数值
      if (a.drive && b.drive) {
        const rd = k === 'total' || k === 'free' ? a[k] - b[k] : a.ltr.localeCompare(b.ltr);
        return (k === 'total' || k === 'free') && d < 0 ? -rd : rd;
      }
      if (a.drive !== b.drive) return a.drive ? -1 : 1;
      if (!!a.d !== !!b.d) return a.d ? -1 : 1;
      let r = 0;
      if (k === 'size') r = a.s - b.s;
      else if (k === 'mtime') r = b.m - a.m;
      else if (k === 'type') r = TYPES[kindOf(a)][1].localeCompare(TYPES[kindOf(b)][1], 'zh');
      else if (k === 'total' || k === 'free') r = (a[k] || 0) - (b[k] || 0);
      else r = a.name.localeCompare(b.name, 'zh', { numeric: true });
      return d > 0 ? r : -r;
    });
  }

  /* ───────────── 渲染 ───────────── */
  const L = T.labels;
  function kv(k, v, cls = '') {
    return `<span class="x-kv ${cls}"><span class="x-k mono">${k}</span><b>${v}</b></span>`;
  }
  function headHtml(p, pc) {
    const h = (k, label, r = '') =>
      `<span class="x-hc ${k === p.sort.k ? 'sorted' : ''} ${p.sort.d > 0 ? 'asc' : 'desc'} ${r}" data-sort="${k}">${label}${ic('chevron-down', 'x-sort')}</span>`;
    const ix = T.ix ? `<span class="x-hc"><span class="idx mono">NO.</span></span>` : '';
    // 此电脑：名称（含容量条）| 总大小 | 可用空间——去掉冗余的「类型」列给盘符名让位
    return `<div class="x-head"${pc ? ` style="--cols:${PC_COLS}"` : ''}>${ix}${h('name', '名称')}${pc ? h('total', '总大小', 'r') + h('free', '可用空间', 'r') : h('mtime', '修改时间') + h('type', '类型') + h('size', '大小', 'r')}</div>`;
  }
  const PC_COLS = T.ix ? '36px minmax(0, 1fr) 78px 78px' : 'minmax(0, 1fr) 84px 84px';
  function rowHtml(p, e, i, pc) {
    const tk = TYPES[kindOf(e)];
    const sel = p.sel.has(e.name);
    const cls = ['x-row', sel ? 'sel' : '', sel && p.anchor === e.name ? 'focus' : '',
      p.cut && p.cut.has(e.name) ? 'cut' : '', e.hidden ? 'dim' : ''].join(' ');
    const used = Math.round(((e.total - e.free) / e.total) * 100);
    const badge = e.hidden ? '<span class="x-badge">隐藏</span>' : '';
    return `<div class="${cls}" data-n="${esc(e.name)}">${
      T.ix ? `<span class="x-rc ix mono">${pad(i + 1)}</span>` : ''
    }<span class="x-rc name">${T.led ? '<span class="led"></span>' : ''}${ic(tk[0], 't-' + kindOf(e))}<span class="x-nm">${esc(e.name)}</span>${
      e.drive ? `<span class="x-cap ${used > 85 ? 'bad' : used > 65 ? 'warn' : ''}"><i style="width:${used}%"></i></span>` : ''
    }${badge}</span>${
      pc ? `<span class="x-rc size">${e.total} GB</span><span class="x-rc size">${e.free} GB</span>`
         : `<span class="x-rc mtime num">${when(e.m)}</span><span class="x-rc type">${tk[1]}</span><span class="x-rc size">${fmtSize(e.s)}</span>`
    }</div>`;
  }
  function addrHtml(path) {
    const segs = path === THIS_PC ? [['monitor', '此电脑']]
      : [['drv', driveOf(path).name, true], ...path.slice(3).split('\\').filter(Boolean).map((n) => ['folder', n])];
    return `<div class="x-addr" data-act="addr" data-tip="当前路径（点击可输入跳转）"><span class="x-addr-p mono">&gt;</span><span class="x-crumb">${
      segs.map((s, i) => `<span class="x-crumb-i ${i === segs.length - 1 ? 'on' : ''}">${ic(s[0], s[2] ? 't-disk' : 't-dir')}<span class="x-crumb-t">${esc(s[1])}</span></span>${
        i < segs.length - 1 ? `<span class="x-crumb-s">${ic('chevron-right')}</span>` : ''}`).join('')
    }</span><span class="x-addr-full mono">${path === THIS_PC ? '此电脑' : path}</span></div>`;
  }
  const ib = (act, icon, tip, kbd, dis = false) =>
    `<button class="x-ibtn" data-act="${act}" data-tip="${tip}"${kbd ? ` data-kbd="${kbd}"` : ''}${dis ? ' disabled' : ''}>${ic(icon)}</button>`;

  function paneHtml(pid) {
    const p = P[pid]; const path = cur(p); const pc = path === THIS_PC;
    const items = sorted(p, listing(path));
    const dr = driveOf(path);
    return `
      <div class="x-pnav">
        ${ib('back', 'chevron-left', '后退', 'Alt+←', p.hi <= 0)}
        ${ib('fwd', 'chevron-right', '前进', 'Alt+→', p.hi >= p.hist.length - 1)}
        ${ib('up', 'chevron-up', '上一级', 'Alt+↑', path === THIS_PC)}
        ${ib('refresh', 'rotate-cw', '刷新', 'F5')}
        ${addrHtml(path)}
        <span class="x-pdiv"></span>
        ${ib('filter', 'list-filter', '筛选')}
        ${ib('search', 'search', '在当前文件夹搜索', 'Ctrl+F')}
        ${ib('view', 'list', '视图：详细信息')}
        ${ib('side', 'panel-right', '显示/隐藏右侧栏')}
        ${ib('close', 'x', '关闭窗格')}
      </div>
      <div class="x-tabs">${
        p.tabs.map((t, i) => `<button class="x-tab ${i === p.at ? 'on' : ''}" data-tab="${i}">${
          T.led ? '<span class="led"></span>' : ''
        }${T.ix || T.led ? `<span class="idx mono">${pad(i + 1)}</span>` : ''
        }${ic(TYPES.dir[0], 't-dir')}<span class="x-tab-n">${esc(titleOf(t))}</span><span class="x-tab-x" data-x="${i}">${ic('x')}</span></button>`).join('')
      }<button class="x-ibtn" data-act="newtab" data-tip="新建标签">${ic('plus')}</button></div>
      ${headHtml(p, pc)}
      <div class="x-rows"${pc ? ` style="--cols:${PC_COLS}"` : ''}>${items.map((e, i) => rowHtml(p, e, i, pc)).join('')}</div>
      <div class="x-pstatus">
        <span class="x-ps-l">${kv(L.items, `<span class="num">${items.length}</span>`)}${p.sel.size ? kv(L.sel, `<span class="num">${p.sel.size}</span>`) : ''}</span>
        <span class="x-ps-r">${dr ? kv('', `${L.free} <span class="num">${dr.free}.0 GB</span>`) : ''}${pid === active ? '<span class="x-actled"><span class="led on"></span></span>' : ''}</span>
      </div>`;
  }

  function render() {
    $('#p1').innerHTML = paneHtml('p1');
    $('#p2').innerHTML = paneHtml('p2');
    $('#p1').classList.toggle('act', active === 'p1');
    $('#p2').classList.toggle('act', active === 'p2');
    renderStatus();
  }

  /* ───────────── 状态栏 / 灵动岛 / 假任务 ───────────── */
  const job = { on: false, p: 0, phase: 'idle', t: 0 };
  // 岛内容：.x-island-deco = 主题装饰挂点（G 案环形反应堆；其余主题隐藏）
  const ISLAND_DECO = '<i class="x-island-deco" aria-hidden="true"></i>';
  function islandInner() {
    const p = P[active];
    return job.on
      ? `${ISLAND_DECO}<span class="led on"></span><span class="x-island-n">复制 x-dir_v0.2.1_portable.zip</span><span class="x-island-p mono">${Math.floor(job.p)}%</span><span class="x-island-bar"><i style="width:${job.p}%"></i></span>`
      : `${ISLAND_DECO}<span class="led on"></span>${ic(TYPES.dir[0], 't-dir')}<span class="x-island-n">${esc(titleOf(cur(p)))}</span><span class="x-island-p mono">${listing(cur(p)).length}</span>`;
  }
  function renderStatus() {
    const p = P[active]; const dr = driveOf(cur(p));
    const n = listing(cur(p)).length;
    $('#stmeta').innerHTML = [
      kv(L.items, `<span class="num">${n}</span>`), p.sel.size ? kv(L.sel, `<span class="num">${p.sel.size}</span>`) : '',
      dr ? kv(L.free, `<span class="num">${dr.free} GB</span>`) : '', kv('', 'NTFS'), kv('', `<span class="num" id="clock"></span>`),
    ].join('');
    tickClock();
    const isl = $('#island');
    isl.classList.toggle('busy', job.on);
    isl.innerHTML = islandInner();
  }
  function tickClock() {
    const c = $('#clock'); if (!c) return;
    const d = new Date();
    c.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  setInterval(tickClock, 1000);

  const JOB_TEXT = '复制 x-dir_v0.2.1_portable.zip → E:\\Tools';
  function jobFrame() {
    const txt = $('#sttext'), prog = $('#stprog'), pct = $('#stpct'), x = $('#stx'), led = $('#stled');
    if (job.phase === 'run') {
      job.p = Math.min(100, job.p + 1.6);
      job.on = true;
      txt.textContent = `${JOB_TEXT}　${Math.floor(job.p)}%`;
      $('#stfill').style.width = job.p + '%'; pct.textContent = Math.floor(job.p) + '%';
      if (job.p >= 100) { job.phase = 'done'; job.t = 0; }
    } else if (job.phase === 'done') {
      job.on = false; job.p = 0;
      txt.textContent = '已完成 · 复制 1 个文件 · 用时 6.3 秒';
    } else txt.textContent = job.phase === 'cancel' ? '已取消任务' : '就绪';
    const show = job.phase === 'run';
    prog.style.display = show ? '' : 'none'; pct.style.display = show ? '' : 'none'; x.style.display = show ? '' : 'none';
    led.className = 'led ' + (show ? 'on' : job.phase === 'done' ? 'ok' : job.phase === 'cancel' ? 'err' : '');
    $('#sttext').classList.toggle('ok', job.phase === 'done');
  }
  setInterval(() => {
    job.t++;
    if (job.phase === 'idle' && job.t > 40) { job.phase = 'run'; job.p = 0; }
    else if ((job.phase === 'done' || job.phase === 'cancel') && job.t > 36) { job.phase = 'idle'; job.t = 0; }
    const was = job.on;
    jobFrame();
    if (was !== job.on || job.on) renderIslandOnly();
  }, 80);
  function renderIslandOnly() {
    // 任务进行中只刷岛与遥测，不重建窗格 DOM（避免打断悬停/选中）
    const isl = $('#island'); if (!isl) return;
    if (job.on) isl.innerHTML = islandInner();
    else if (isl.classList.contains('busy')) renderStatus();
    isl.classList.toggle('busy', job.on);
  }
  $('#stx').addEventListener('click', () => {
    if (job.phase !== 'run') return;
    job.phase = 'cancel'; job.t = 0; jobFrame(); renderStatus(); toast('已取消任务', 'warn');
  });

  /* ───────────── 导航与选中 ───────────── */
  function nav(pid, path) {
    if (path !== THIS_PC && !FS[path]) { toast('该目录不在预览数据中', 'warn'); return false; }
    const p = P[pid]; p.tabs[p.at] = path;
    if (p.hist[p.hi] !== path) { p.hist = p.hist.slice(0, p.hi + 1); p.hist.push(path); p.hi = p.hist.length - 1; }
    p.sel.clear(); p.anchor = null;
    render(); return true;
  }
  const ACT_TIP = {
    addr: '地址栏：输入路径后回车跳转', filter: '筛选：按类型 / 修改时间 / 大小', search: '在当前文件夹搜索（Ctrl+F）',
    view: '切换视图：列表 / 详细信息 / 大图标', side: '显示/隐藏窗格右侧栏', close: '关闭窗格（正式版生效）',
    refresh: '已刷新', newtab: '已新建标签', 'newtab-d': '新建标签', back: '', fwd: '', up: '',
  };
  $('#main').addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const paneEl = ev.target.closest('[data-pane]'); if (!paneEl) return;
    const pid = paneEl.dataset.pane, p = P[pid];
    const actEl = ev.target.closest('[data-act]');
    const hit = {
      act: actEl && !actEl.disabled ? actEl.dataset.act : null,
      tab: ev.target.closest('[data-tab]')?.dataset.tab, x: ev.target.closest('[data-x]')?.dataset.x,
      sort: ev.target.closest('[data-sort]')?.dataset.sort,
      n: ev.target.closest('[data-n]')?.dataset.n,
    };
    active = pid;
    const path = cur(p);
    if (hit.act === 'back' && p.hi > 0) { p.hi--; p.tabs[p.at] = cur(p); p.sel.clear(); }
    else if (hit.act === 'fwd' && p.hi < p.hist.length - 1) { p.hi++; p.tabs[p.at] = cur(p); p.sel.clear(); }
    else if (hit.act === 'up') { const u = parentOf(path); if (u) { nav(pid, u); return; } }
    else if (hit.act === 'newtab') { p.tabs.push(path); p.at = p.tabs.length - 1; p.sel.clear(); }
    else if (hit.act && ACT_TIP[hit.act]) { toast(ACT_TIP[hit.act], 'info'); if (hit.act === 'refresh') return; }
    else if (hit.x != null) {
      p.tabs.splice(+hit.x, 1); if (!p.tabs.length) p.tabs.push(THIS_PC);
      p.at = Math.min(p.at, p.tabs.length - 1);
      if (p.tabs[p.at] !== path) { const i = p.hist.lastIndexOf(p.tabs[p.at]); if (i >= 0) p.hi = i; }
      p.sel.clear();
    } else if (hit.tab != null && !hit.x) { p.at = +hit.tab; const i = p.hist.lastIndexOf(p.tabs[p.at]); if (i >= 0) p.hi = i; p.sel.clear(); }
    else if (hit.sort) { p.sort = { k: hit.sort, d: p.sort.k === hit.sort && p.sort.d > 0 ? -1 : 1 }; }
    else if (hit.n) {
      const items = sorted(p, listing(path)); const idx = items.findIndex((e) => e.name === hit.n);
      if (ev.shiftKey && p.anchor != null && idx >= 0) {
        const a = items.findIndex((e) => e.name === p.anchor);
        const [lo, hi] = [Math.min(a, idx), Math.max(a, idx)];
        p.sel = new Set(items.slice(lo, hi + 1).map((e) => e.name));
      } else if (ev.ctrlKey || ev.metaKey) { p.sel.has(hit.n) ? p.sel.delete(hit.n) : p.sel.add(hit.n); p.anchor = hit.n; }
      else { p.sel = new Set([hit.n]); p.anchor = hit.n; }
    }
    render();
  });
  $('#main').addEventListener('dblclick', (ev) => {
    const row = ev.target.closest('[data-n]'); const paneEl = ev.target.closest('[data-pane]'); if (!row || !paneEl) return;
    const p = P[paneEl.dataset.pane]; const path = cur(p);
    const e = listing(path).find((x) => x.name === row.dataset.n); if (!e) return;
    if (e.drive) { nav(paneEl.dataset.pane, e.ltr + ':\\'); return; }
    if (e.d) nav(paneEl.dataset.pane, join(path, e.name)); else toast(`打开：${e.name}（预览演示）`);
  });
  // 侧栏/树/方案条：预览演示轻提示
  for (const sel of ['.x-fitem', '.x-sch', '.x-trow', '.x-empty']) {
    $$(sel).forEach((el) => el.addEventListener('click', () => {
      toast(`${el.classList.contains('x-sch') ? '切换布局方案' : el.classList.contains('x-fitem') ? '跳转收藏夹位置' : el.classList.contains('x-trow') ? '导航到该目录' : '暂存区为空'}：${el.textContent.trim().slice(0, 24)}（预览演示）`);
    }));
  }

  /* ───────────── 浮层 ───────────── */
  const MI = (icon, n, kbd, cls = '', tail = '') =>
    `<div class="x-mi ${cls}"><span class="x-mi-ic">${icon ? ic(icon) : ''}</span><span class="x-mi-n">${n}</span>${tail}${kbd ? kbdHtml(kbd) : ''}</div>`;
  const SEP = () => '<div class="x-msep"></div>';
  const SUB = '<span class="x-msub">' + ic('chevron-right') + '</span>';
  const CTX = [
    MI('', '打开', 'Enter'), MI('', '在新标签页打开', 'Ctrl+Enter'), MI('', '在新窗格中显示'), SEP(),
    MI('scissors', '剪切', 'Ctrl+X'), MI('copy', '复制', 'Ctrl+C'), MI('clipboard-list', '粘贴', 'Ctrl+V', 'is-dis'), SEP(),
    MI('', '创建快捷方式', '', '', SUB), MI('square-pen', '重命名', 'F2'),
    MI('trash-2', '删除到回收站', 'Delete', 'danger'), SEP(),
    MI('', '固定到暂存区', '', 'on', ic('check')), MI('', '属性', 'Alt+Enter'),
  ].join('');
  const MENU = [
    MI('check', '单格'), MI('check', '左右两栏 1×2', '', 'on'), MI('check', '上下两行 2×1'), MI('check', '三栏 1×3'), SEP(),
    MI('', '四窗格 2×2'), MI('', '六宫格 3×2'), MI('', '更多布局…', '', '', SUB), SEP(),
    MI('layers', '管理布局方案…'), MI('plus', '保存当前布局…'),
  ].join('');
  const closeFx = () => { $('#ctx').classList.remove('show'); $('#menu').classList.remove('show'); hideTip(); };
  function place(el, x, y) {
    el.classList.add('show');
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px';
    el.style.top = Math.max(6, Math.min(y, innerHeight - h - 6)) + 'px';
  }
  function showCtx(x, y) { const el = $('#ctx'); el.innerHTML = CTX; place(el, x, y); }
  function showMenu() { const el = $('#menu'); el.innerHTML = MENU; const r = $('.x-tbanks').getBoundingClientRect(); place(el, r.left + 150, r.bottom + 4); }
  $('#main').addEventListener('contextmenu', (ev) => {
    const paneEl = ev.target.closest('[data-pane]'); if (!paneEl) return;
    ev.preventDefault(); closeFx();
    const p = P[paneEl.dataset.pane]; active = paneEl.dataset.pane;
    const n = ev.target.closest('[data-n]')?.dataset.n;
    if (n && !p.sel.has(n)) { p.sel = new Set([n]); p.anchor = n; }
    render(); showCtx(ev.clientX, ev.clientY);
  });
  for (const id of ['ctx', 'menu']) {
    $('#' + id).addEventListener('click', (ev) => {
      const mi = ev.target.closest('.x-mi'); if (!mi) return;
      closeFx();
      if (!mi.classList.contains('is-dis')) toast(`已执行「${mi.querySelector('.x-mi-n').textContent}」（预览演示）`, 'ok');
    });
  }
  document.addEventListener('mousedown', (ev) => {
    if (ev.target.closest('.x-menu') || ev.target.closest('.pv')) return;
    closeFx();
  });

  let dlgOpen = false;
  function openDlg() {
    const names = [...P.p1.sel];
    $('#dlg').innerHTML = `
      <div class="x-dlg-h"><span class="x-dlg-ic">${ic('trash-2')}</span><span class="x-dlg-t">删除 ${names.length} 个项目</span>
        <button class="x-ibtn" data-dlg="x" data-tip="关闭">${ic('x')}</button></div>
      <div class="x-dlg-b">
        <span>确实要把这 ${names.length} 个项目移入回收站吗？被占用的文件会自动跳过。</span>
        <div class="x-dlg-n">${names.map((n) => `<span>E:\\Code\\x-dir\\${esc(n)}</span>`).join('')}</div>
      </div>
      <div class="x-dlg-f"><span class="x-sp"></span><button class="x-btn sec" data-dlg="x">取消</button><button class="x-btn dgr-s" data-dlg="del">${ic('trash-2')}删除</button></div>`;
    $('#dlg').classList.add('show'); $('#scrim').classList.add('show'); dlgOpen = true;
  }
  function closeDlg() { $('#dlg').classList.remove('show'); $('#scrim').classList.remove('show'); dlgOpen = false; }
  $('#scrim').addEventListener('mousedown', closeDlg);
  $('#dlg').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-dlg]'); if (!b) return;
    closeDlg();
    if (b.dataset.dlg === 'del') toast(`已把 ${P.p1.sel.size} 个项目移入回收站（预览演示）`, 'ok');
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { closeFx(); closeDlg(); }
    if (ev.key === 'F5' && !ev.ctrlKey) { ev.preventDefault(); toast('已刷新（预览演示）'); }
  });

  let toastTimer;
  function toast(msg, type = 'info') {
    const el = $('#toast');
    el.innerHTML = `<span class="led ${type === 'ok' ? 'ok' : type === 'err' ? 'err' : type === 'warn' ? 'warn' : 'on'}"></span><span>${esc(msg)}</span>`;
    el.classList.add('show'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /* 气泡提示（data-tip / data-kbd） */
  let tipTimer;
  function showTip(t) {
    const tip = $('#tip');
    tip.innerHTML = `${esc(t.dataset.tip)}${t.dataset.kbd ? kbdHtml(t.dataset.kbd) : ''}`;
    tip.classList.add('show');
    const r = t.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let x = r.left + r.width / 2 - w / 2, y = r.top - h - 6;
    if (y < 4) y = r.bottom + 6;
    tip.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px'; tip.style.top = y + 'px';
  }
  function hideTip() { clearTimeout(tipTimer); $('#tip').classList.remove('show'); }
  document.addEventListener('mouseover', (ev) => {
    const t = ev.target.closest?.('[data-tip]');
    if (!t || t.contains(ev.relatedTarget)) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(t), 360);
  });
  document.addEventListener('mouseout', (ev) => {
    const t = ev.target.closest?.('[data-tip]');
    if (t && !t.contains(ev.relatedTarget)) hideTip();
  });
  document.addEventListener('mousedown', (ev) => { if (!ev.target.closest('.x-menu')) hideTip(); });

  /* 组件页 / 对话框内的通用可点切换 */
  function genericToggle(root, ev) {
    const on = (el) => el.classList.add('on'), off = (el) => el.classList.remove('on');
    const seg = (el, itemSel) => { $$(itemSel, el.parentElement).forEach(off); on(el); };
    const t = ev.target;
    let el;
    if ((el = t.closest('.x-seg-i'))) { seg(el, ':scope > .x-seg-i'); return true; }
    if ((el = t.closest('.x-tab')) && !t.closest('.x-tab-x')) { seg(el, ':scope > .x-tab'); return true; }
    if ((el = t.closest('.x-rad'))) { seg(el, ':scope > .x-rad'); return true; }
    if ((el = t.closest('.x-chk'))) { el.classList.remove('mix'); el.classList.toggle('on'); return true; }
    if ((el = t.closest('.x-sw'))) { el.classList.toggle('on'); return true; }
    if ((el = t.closest('.x-chip'))) { el.classList.toggle('on'); return true; }
    if ((el = t.closest('.x-ibtn.tog'))) { el.classList.toggle('on'); return true; }
    return false;
  }
  for (const id of ['sheet', 'dlg']) {
    $('#' + id).addEventListener('click', (ev) => {
      if (ev.target.closest('input')) return;
      genericToggle($('#' + id), ev);
    });
  }

  /* ───────────── 预览控制条 ───────────── */
  const hash = new URLSearchParams(location.hash.slice(1));
  const state = { mode: hash.get('mode') === 'light' ? 'light' : 'dark', view: hash.get('view') === 'sheet' ? 'sheet' : 'app' };
  function applyState() {
    document.documentElement.dataset.mode = state.mode;
    document.documentElement.dataset.view = state.view;
    renderPv();
  }
  function renderPv() {
    $('#pv').innerHTML = `
      <span class="pv-no">${T.no}</span><span class="pv-name">${T.name}</span><span class="pv-en mono">${T.en}</span>
      <span class="pv-sep"></span>
      <button class="pv-btn" data-pv="mode">${ic(state.mode === 'dark' ? 'sun' : 'moon')}<span>${state.mode === 'dark' ? '浅色模式' : '深色模式'}</span></button>
      <span class="pv-sep"></span>
      <button class="pv-btn ${state.view === 'app' ? 'on' : ''}" data-pv="app">整窗界面</button>
      <button class="pv-btn ${state.view === 'sheet' ? 'on' : ''}" data-pv="sheet">组件全览</button>
      <span class="pv-sep"></span>
      <button class="pv-btn" data-pv="dlg">${ic('square-pen')}对话框</button>
      <button class="pv-btn" data-pv="ctx">${ic('list')}右键菜单</button>
      <span class="pv-sep"></span>
      <span class="pv-links">${T.links.map((l) => `<a href="${l[0]}">${l[1]}${ic('chevron-right')}</a>`).join('')}</span>`;
  }
  $('#pv').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pv]'); if (!b) return;
    const k = b.dataset.pv;
    if (k === 'mode') state.mode = state.mode === 'dark' ? 'light' : 'dark';
    else if (k === 'app' || k === 'sheet') { state.view = k; if (k === 'sheet') $('#sheet').scrollTop = 0; }
    else if (k === 'dlg') { state.view = 'app'; openDlg(); }
    else if (k === 'ctx') { state.view = 'app'; showCtx(Math.round(innerWidth * 0.44), Math.round(innerHeight * 0.36)); }
    applyState();
  });

  /* ───────────── 顶栏 / 卡片头按钮：预览演示轻提示 ───────────── */
  $('#win').addEventListener('click', (ev) => {
    const b = ev.target.closest('.x-tbar .x-ibtn, .x-ch .x-ibtn, .x-sstrip .x-ibtn');
    if (b) toast(`${b.dataset.tip}（预览演示）`);
  });

  /* ───────────── LED 点阵走字屏（仅 C 案启用）：5×7 点阵字库 + 画布滚动 ─────────────
     每列 5 点宽字 + 1 列间隔；熄灭点用 --led-off、点亮用 --led-on（主题 CSS 下发）。 */
  const FONT = {
    A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
    E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
    I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
    M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
    Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
    U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 27, 17], X: [17, 17, 10, 4, 10, 17, 17],
    Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14],
    4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
    8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
    '-': [0, 0, 0, 31, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12], ':': [0, 12, 12, 0, 12, 12, 0], '/': [1, 1, 2, 4, 8, 16, 16],
    ' ': [0, 0, 0, 0, 0, 0, 0], '*': [0, 0, 14, 14, 14, 0, 0], '%': [25, 26, 2, 4, 8, 11, 19],
  };
  function startMarquee() {
    const cv = $('#ledmarq'); if (!cv) return;
    const TEXT = 'X-DIR * FILE MANAGER * READY * FREE 659 GB *';
    const COLS = 40, ROWS = 7, pitch = 4; // 列数 × 7 行，点距 4px（CSS 像素）
    const W = COLS * pitch, H = ROWS * pitch;
    cv.width = W * devicePixelRatio; cv.height = H * devicePixelRatio;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const g = cv.getContext('2d'); g.scale(devicePixelRatio, devicePixelRatio);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let off = 0, last = 0, on = '', dim = '', refresh = 0;
    const css = (n, fb) => getComputedStyle(cv).getPropertyValue(n).trim() || fb;
    function frame(ts) {
      if (!last) last = ts;
      if (!reduce && !document.hidden) off += (ts - last) * 0.03; // ≈30 列/秒 慢走字
      last = ts;
      if (++refresh % 30 === 1) { on = css('--led-on', '#ff3b30'); dim = css('--led-off', 'rgba(255,255,255,.08)'); }
      g.clearRect(0, 0, W, H);
      for (let c = 0; c < COLS; c++) {
        const p = Math.floor(c + off), col = p % 6; // 5 列字 + 1 列间隔
        const rows = FONT[TEXT[Math.floor(p / 6) % TEXT.length]] || FONT[' '];
        for (let r = 0; r < ROWS; r++) {
          g.fillStyle = col < 5 && rows[r] & (1 << (4 - col)) ? on : dim;
          g.beginPath(); g.arc(c * pitch + 2, r * pitch + 2, 1.45, 0, 6.2832); g.fill();
        }
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ───────────── 启动 ───────────── */
  $('#sheet').innerHTML = window.sheetHtml(T);
  render();
  applyState();
  const demo = hash.get('demo');
  if (demo === 'dlg') openDlg();
  else if (demo === 'ctx') setTimeout(() => showCtx(Math.round(innerWidth * 0.44), Math.round(innerHeight * 0.36)), 50);
  else if (demo === 'menu') setTimeout(showMenu, 50);
  // 图框坐标标尺（F 案蓝图）：上下 1–8、左右 A–F，由主题 CSS 定位在图框边带内
  if (T.rulers) {
    const col = (n) => Array.from({ length: n }, (_, i) => `<span>${i + 1}</span>`).join('');
    const row = (n) => Array.from({ length: n }, (_, i) => `<span>${String.fromCharCode(65 + i)}</span>`).join('');
    const r = document.createElement('div');
    r.className = 'x-rulers'; r.setAttribute('aria-hidden', 'true');
    r.innerHTML = `<i class="xr-t">${col(8)}</i><i class="xr-b">${col(8)}</i><i class="xr-l">${row(6)}</i><i class="xr-r">${row(6)}</i>`;
    document.body.appendChild(r);
  }
  // #sec=N：组件页直达第 N 分区（自检截图用）
  if (state.view === 'sheet' && hash.get('sec')) {
    const sec = $$('.sh-sec')[+hash.get('sec') - 1];
    if (sec) setTimeout(() => { $('#sheet').scrollTop = sec.offsetTop - 20; }, 30);
  }
  if (T.marquee) startMarquee();
})();
