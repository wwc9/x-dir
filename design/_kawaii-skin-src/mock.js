/* mock.js — 画廊页脚本：按主题卡填充整窗 mock 与控件条（浅 / 深各一份）、等比缩放、1:1 查看
   整窗 mock 用与真实应用同构的 x-* 类名，静态无交互引擎；行数据由本脚本渲染。
   品牌位 = 真实 BrandLogo.tsx 逐字同构（viewBox 96、三段渐变定值、直角九宫格），不设主题 token。 */
(() => {
  const ic = (n, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const kbd = (k) => `<span class="x-kbd-grp">${k.split('+').map((x) => `<span class="x-kbd">${x}</span>`).join('')}</span>`;
  const ib = (n, dis = false, extra = '') => `<button class="x-ibtn${extra ? ' ' + extra : ''}"${dis ? ' disabled' : ''}>${ic(n)}</button>`;
  // 文件类型 → [lucide 图标, 颜色类, 类型名]
  const KIND = {
    dir: ['folder', 't-dir', '文件夹'], code: ['file-code', 't-code', '源代码'], json: ['braces', 't-json', 'JSON 文件'],
    md: ['file-text', 't-md', 'Markdown 文档'], txt: ['file-text', 't-txt', '文本文档'], img: ['image', 't-img', '图像文件'],
    zip: ['archive', 't-zip', '压缩文件'], sheet: ['table-2', 't-sheet', 'Excel 工作表'], doc: ['file-text', 't-doc', 'Word 文档'],
    pdf: ['file-text', 't-pdf', 'PDF 文档'], csv: ['table-2', 't-sheet', 'CSV 文件'], lock: ['lock', 't-lock', '锁文件'],
  };
  const icon = (k) => { const [n, c] = KIND[k]; return ic(n, c); };

  /* ── 假数据（真实项目目录口径）── */
  const P1 = [
    ['src', 'dir', '今天 14:31', '', 'sel'], ['src-tauri', 'dir', '今天 14:12', '', 'sel'],
    ['design', 'dir', '昨天 18:40', ''], ['docs', 'dir', '12-25 10:02', '', 'hov'], ['tools', 'dir', '12-24 16:20', ''],
    ['node_modules', 'dir', '12-20 09:12', ''], ['.github', 'dir', '12-18 20:00', '', 'dim'],
    ['AGENTS.md', 'md', '今天 14:52', '8.2 KB', 'sel'], ['REQUIREMENTS.md', 'md', '今天 13:40', '40.3 KB', ''],
    ['PROMO.md', 'md', '12-26 09:05', '18.5 KB', ''], ['package.json', 'json', '12-26 08:30', '1.8 KB', 'cut'],
    ['package-lock.json', 'json', '12-26 08:30', '470.8 KB', 'cut'], ['Cargo.lock', 'lock', '12-25 17:48', '66.8 KB', ''],
    ['tsconfig.json', 'json', '12-19 11:20', '620 B', ''], ['update.json', 'json', '12-26 07:00', '412 B', ''],
    ['latest.json', 'json', '12-26 07:00', '405 B', ''], ['README.md', 'md', '12-22 15:10', '15.0 KB', ''],
    ['_mainstate.png', 'img', '今天 14:50', '471.0 KB', ''],
  ];
  const P2 = [
    ['2025 底稿', 'dir', '12-26 10:12', ''], ['2024 底稿', 'dir', '12-20 09:30', ''], ['报表', 'dir', '12-18 15:40', ''],
    ['凭证影像', 'dir', '12-12 11:05', ''], ['25 年审计底稿.xlsx', 'sheet', '今天 11:26', '2.4 MB', ''],
    ['年度审计报告.pdf', 'pdf', '今天 10:48', '1.8 MB', ''], ['合同扫描件.zip', 'zip', '12-24 16:02', '48.6 MB', ''],
    ['现金流量表.xlsx', 'sheet', '12-23 09:15', '864 KB', ''], ['工作底稿.docx', 'doc', '12-22 17:30', '156 KB', ''],
    ['询证函模板.docx', 'doc', '12-15 10:00', '98 KB', ''], ['发票影像_0412.jpg', 'img', '12-14 13:20', '3.1 MB', ''],
    ['往来明细.csv', 'csv', '12-13 08:50', '112 KB', ''], ['审计笔记.md', 'md', '12-12 08:40', '24 KB', ''],
  ];
  // narrow = 窄窗格口径（容器 < 480 收掉「类型」列，同真实应用列宽分档）
  const rows = (list, narrow) => list.map(([n, k, m, s, f = '']) => `<div class="x-row ${f}">${icon(k)}<span class="x-rc x-rcn">${n}${f === 'dim' ? '<span class="x-badge">隐藏</span>' : ''}</span><span class="x-rc mtime">${m}</span>${narrow ? '' : `<span class="x-rc type">${KIND[k][2]}</span>`}<span class="x-rc size">${s}</span></div>`).join('');

  const pane = ({ act, tabs, crumb, list, tail = '', narrow = false, cls }) => `
    <section class="x-pane ${cls}${act ? ' act' : ''}">
      <div class="x-pnav">${ib('chevron-left')}${ib('chevron-right', true)}${ib('chevron-up')}${ib('rotate-cw')}
        <div class="x-addr"><span class="x-addr-p">›</span><span class="x-crumb">${crumb.map(([n, k], i) => `<span class="x-crumb-i${i === crumb.length - 1 ? ' on' : ''}">${ic(k === 'pc' ? 'monitor' : k === 'disk' ? 'drv' : 'folder')}<span class="x-crumb-t">${n}</span></span>${i < crumb.length - 1 ? `<span class="x-crumb-s">${ic('chevron-right', 'xs')}</span>` : ''}`).join('')}</span></div>
        <span class="x-pdiv"></span>${ib('list-filter')}${ib('search')}${ib('panel-right')}${ib('x')}
      </div>
      <div class="x-tabs">${tabs.map((t, i) => `<button class="x-tab${i === tabs.length - 1 ? ' on' : ''}" type="button">${ic('folder')}${t}<span class="x-tab-x">${ic('x', 'xs')}</span></button>`).join('')}${ib('plus')}</div>
      <div class="x-head"><i></i><span class="x-hc">名称${ic('arrow-up-down', 'xs')}</span><span class="x-hc">修改时间</span>${narrow ? '' : '<span class="x-hc">类型</span>'}<span class="x-hc r">大小</span></div>
      <div class="x-rows">${rows(list, narrow)}</div>
      <div class="x-pstatus"><span class="x-kv"><span class="x-k">项目</span><b>${list.length}</b></span>${act ? '<span class="x-kv"><span class="led on"></span>活动窗格</span>' : '<span class="x-kv"><span class="x-k">可用</span><b>659 GB</b></span>'}</div>
      ${tail}
    </section>`;

  // 右键菜单（真实口径：菜单项无图标），静态摆在右窗格上，用来展示浮层配色
  const CTX = `
    <div class="x-menu" style="left:78px;top:238px">
      <div class="x-mi"><span class="x-mi-n">在新标签页打开</span></div>
      <div class="x-mi"><span class="x-mi-n">复制路径</span>${kbd('Ctrl+Shift+C')}</div>
      <div class="x-mi"><span class="x-mi-n">添加到暂存区</span>${kbd('Ctrl+Shift+S')}</div>
      <div class="x-msep"></div>
      <div class="x-mi"><span class="x-mi-n">剪切</span>${kbd('Ctrl+X')}</div>
      <div class="x-mi is-hover"><span class="x-mi-n">复制</span>${kbd('Ctrl+C')}</div>
      <div class="x-msep"></div>
      <div class="x-mi"><span class="x-mi-n">功能库</span><span class="x-msub">${ic('chevron-right', 'xs')}</span></div>
      <div class="x-mi"><span class="x-mi-n">批量重命名</span>${kbd('Ctrl+M')}</div>
      <div class="x-mi d"><span class="x-mi-n">删除到回收站</span>${kbd('Del')}</div>
      <div class="x-msep"></div>
      <div class="x-mi"><span class="x-mi-n">属性</span>${kbd('Alt+Enter')}</div>
    </div>`;

  // [名称, 深度, 展开, 类型, 选中]
  const TREE = [
    ['此电脑', 0, 1, 'pc'], ['系统 (C:)', 1, 0, 'disk'], ['软件 (D:)', 1, 0, 'disk'], ['文件 (E:)', 1, 1, 'disk'],
    ['AI', 2, 0, 'dir'], ['Business', 2, 1, 'dir'], ['审计', 3, 0, 'dir', 'on'], ['报表', 4, 0, 'dir'],
    ['Code', 2, 1, 'dir'], ['x-dir', 3, 1, 'dir'], ['src', 4, 1, 'dir'], ['components', 5, 0, 'dir'],
    ['lib', 5, 0, 'dir'], ['src-tauri', 4, 0, 'dir'], ['design', 4, 0, 'dir'], ['docs', 4, 0, 'dir'],
    ['Life', 2, 0, 'dir'], ['Study', 2, 0, 'dir'], ['Tools', 2, 0, 'dir'], ['Users', 2, 0, 'dir'], ['Job', 2, 0, 'dir'],
  ];
  const treeRows = TREE.map(([n, d, open, t, on]) => `<div class="x-trow${on ? ' on' : ''}" style="--d:${d}"><span class="x-tw${open ? ' open' : ''}">${open ? ic('chevron-right', 'xs') : ''}</span>${t === 'pc' ? ic('monitor', 't-disk') : t === 'disk' ? ic('drv', 't-disk') : ic('folder', 't-dir')}<span>${n}</span></div>`).join('');

  const FAV = [
    ['工作', [['x-dir', 'E:\\Code\\x-dir', 1], ['auditcube', 'E:\\Code\\auditcube'], ['wwcai', 'E:\\Code\\wwcai']]],
    ['项目资料', [['25 年审计底稿.xlsx', 'E:\\Business\\审计', 0, 'sheet'], ['往来明细.csv', 'E:\\Business\\审计', 0, 'csv']]],
    ['常用', [['截图', 'E:\\Life\\截图'], ['下载', 'E:\\Life\\下载']]],
  ];
  const favHtml = FAV.map(([g, items]) => `<div class="x-fgroup"><span class="x-tw open">${ic('chevron-right', 'xs')}</span>${g}<span class="x-fgc">${items.length}</span></div>${items.map(([n, p, on, k]) => `<div class="x-fitem${on ? ' on' : ''}">${k ? icon(k) : ic('folder', 't-dir')}<div class="x-fi-t"><b>${n}</b><small>${p}</small></div></div>`).join('')}`).join('');

  // 品牌标 = src/components/BrandLogo.tsx 逐字同构（「深海曙光」三段渐变 + 直角九宫格），主题不得改写
  let uid = 0;
  const LOGO = () => `<svg class="x-logo" viewBox="0 0 96 96" aria-hidden="true"><defs><linearGradient id="xd-logo-${++uid}" x1="4" y1="4" x2="94" y2="94" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2447e8"/><stop offset="0.5" stop-color="#4f8bff"/><stop offset="1" stop-color="#14cfdc"/></linearGradient></defs><g fill="url(#xd-logo-${uid})">${[4, 36, 68].flatMap((x) => [4, 36, 68].map((y) => `<rect x="${x}" y="${y}" width="26" height="26"/>`)).join('')}</g></svg>`;

  const winHtml = () => `
    <header class="x-tbar">
      <div class="x-tl">
        <div class="x-brand">${LOGO()}<b class="x-brand-n">X-Dir</b></div>
        <div class="x-tbanks">
          <div class="x-tbank">${ib('history')}${ib('layout-panel-left')}${ib('panel-left')}</div>
          <div class="x-tbank">${ib('search')}${ib('camera')}${ib('clipboard-list')}</div>
          <div class="x-tbank">${ib('calendar-days')}${ib('pin')}${ib('share')}</div>
        </div>
      </div>
      <div class="x-island"><span class="led on"></span>${ic('folder')}<span class="x-island-n">x-dir</span><span class="x-island-p">18</span></div>
      <div class="x-tr">
        <div class="x-tbank">${ib('settings')}${ib('info')}</div>
        <button class="x-fb" type="button">${ic('send')}反馈</button>
        <div class="x-tbank x-wbtns">${ib('minus')}${ib('square')}${ib('x', false, 'x-wb-close')}</div>
      </div>
    </header>
    <div class="x-sstrip"><span class="x-sstrip-t">布局方案</span><button class="x-sch on" type="button">双栏工作台<span class="x-sch-x">${ic('x', 'xs')}</span></button><button class="x-sch" type="button">默认方案</button><button class="x-sch" type="button">四窗格 · 审计</button>${ib('plus')}</div>
    <div class="x-main">
      <aside class="x-side">
        <section class="x-card x-fav"><div class="x-ch"><span class="x-ct">收藏夹</span><span class="x-chs"></span>${ib('search')}${ib('layers')}</div><div class="x-cbody">${favHtml}</div></section>
        <section class="x-card x-shelf"><div class="x-ch"><span class="x-ct">暂存区</span><span class="x-chs"></span>${ib('plus')}${ib('copy')}${ib('trash-2')}</div><div class="x-cbody"><div class="x-empty">${ic('inbox', 'lg')}<b>暂存区还是空的</b><span>把文件或文件夹拖到这里，跨窗格暂存</span></div></div></section>
      </aside>
      <section class="x-card x-tree"><div class="x-ch"><span class="x-ct">导航树</span><span class="x-chs"></span>${ib('rotate-cw')}${ib('panel-left')}</div><div class="x-cbody x-tbody">${treeRows}</div></section>
      ${pane({ act: true, tabs: ['components', 'x-dir'], crumb: [['文件 (E:)', 'disk'], ['Code', 'dir'], ['x-dir', 'dir']], list: P1, cls: 'x-p1' })}
      ${pane({ tabs: ['审计'], crumb: [['文件 (E:)', 'disk'], ['Business', 'dir'], ['审计', 'dir']], list: P2, tail: CTX, narrow: true, cls: 'x-p2' })}
    </div>
    <footer class="x-status"><span class="led on"></span><span>已选 3 个项目</span><span class="x-st-meta"><span class="x-kv"><span class="x-k">项目</span><b>18</b></span><span class="x-kv"><span class="x-k">可用</span><b>659 GB</b></span><span class="x-kv"><b>NTFS</b></span><span class="x-kv"><b>14:52:08</b></span></span></footer>`;

  // 控件条：按钮 / 分段 / 开关 / 复选 / 单选 / 滑杆 / chip / 徽标 / 键帽 / 输入框 / 下拉 / 进度条（780×150 逻辑尺寸）
  const stripHtml = () => `
    <div class="x-srow">
      <button class="x-btn pri" type="button">合并 PDF</button>
      <button class="x-btn" type="button">新建文件夹</button>
      <button class="x-btn gho" type="button">取消</button>
      ${ib('refresh-cw')}
      <div class="x-seg"><i class="on">复制</i><i>移动</i></div>
      <span class="x-sw on"><i class="x-sw-t"></i>窗口圆角</span>
      <span class="x-tip static">拖动调整列宽 · 双击恢复默认</span>
    </div>
    <div class="x-srow">
      <span class="x-chk on"><i class="x-box">${ic('check')}</i>隐藏文件</span>
      <span class="x-chk mix"><i class="x-box">${ic('minus')}</i>全选</span>
      <span class="x-rad on"><i class="x-dot"></i>按名称</span>
      <div class="x-slider"><div class="x-sl-t"><i class="x-sl-f"></i><i class="x-sl-th"></i></div><span class="x-sl-v">10</span></div>
      <span class="x-chip on">PDF 工具</span>
      <span class="x-badge">隐藏</span>
      <span class="x-kbd-grp"><span class="x-kbd">Ctrl</span><span class="x-kbd">K</span></span>
    </div>
    <div class="x-srow">
      <span class="x-input">${ic('search')}搜索当前文件夹</span>
      <span class="x-select">全部类型${ic('chevron-down')}</span>
      <span class="x-progress"><i></i></span>
    </div>`;

  /* ── 填充（每案 × 浅 / 深各一份整窗 + 控件条；名单取自各主题卡的 data-theme）── */
  const W_WIN = 1280, H_WIN = 760, W_STRIP = 780, H_STRIP = 150;
  for (const card of document.querySelectorAll('.g-card[data-theme]')) {
    const key = card.dataset.theme;
    for (const mode of ['light', 'dark']) {
      const col = card.querySelector(`.g-col[data-mode="${mode}"]`);
      for (const [sel, html, strip] of [['.g-stage', winHtml(), false], ['.g-strip', stripHtml(), true]]) {
        const win = document.createElement('div');
        win.className = 'win' + (strip ? ' win-strip' : '');
        win.dataset.skin = key; win.dataset.mode = mode;
        win.innerHTML = html;
        col.querySelector(sel).appendChild(win);
      }
    }
  }
  const KEYS = [...document.querySelectorAll('.g-card[data-theme]')].map((c) => c.dataset.theme);

  /* ── 等比缩放（holder 宽 ÷ 逻辑宽）── */
  const zoom = document.getElementById('g-zoom'), slot = document.getElementById('g-zoom-slot');
  const zbody = zoom.querySelector('.g-zoom-body');
  const sizeOf = (h) => (h.classList.contains('g-strip') ? [W_STRIP, H_STRIP] : [W_WIN, H_WIN]);
  let home = null, cur = null, zd = [W_WIN, H_WIN];
  function fit(holder) {
    const win = holder.querySelector('.win'); if (!win) return;
    win.style.transform = `scale(${holder.clientWidth / sizeOf(holder)[0]})`;
  }
  function fitZoom() {
    if (!cur || !zbody.clientWidth) return;
    const s = Math.min(1, (zbody.clientWidth - 48) / zd[0], (zbody.clientHeight - 24) / zd[1]);
    cur.style.transform = `scale(${s})`;
    slot.style.width = zd[0] * s + 'px'; slot.style.height = zd[1] * s + 'px';
  }
  const holders = document.querySelectorAll('.g-stage, .g-strip');
  const ro = new ResizeObserver((ents) => { for (const e of ents) fit(e.target); });
  for (const h of holders) ro.observe(h);
  new ResizeObserver(fitZoom).observe(zbody);
  // resize / load 兜底：无头截图等不走渲染帧的环境里 ResizeObserver 可能不再触发
  const refitAll = () => { for (const h of holders) fit(h); };
  addEventListener('resize', refitAll); addEventListener('load', refitAll);

  /* ── 1:1 查看（整窗；strip = 控件条）── */
  const MODE_NAME = { light: '浅色', dark: '深色' };
  function zoomName() {
    document.getElementById('g-zoom-name').textContent =
      home.closest('.g-card').querySelector('h2').textContent + ' · ' + (zd[0] === W_STRIP ? '控件条' : '整窗') + ' · ' + MODE_NAME[cur.dataset.mode];
    for (const b of zoom.querySelectorAll('.g-seg button')) b.classList.toggle('on', b.dataset.mode === cur.dataset.mode);
  }
  function openZoom(key, mode, strip = false) {
    if (cur) closeZoom();
    zd = strip ? [W_STRIP, H_STRIP] : [W_WIN, H_WIN];
    home = document.querySelector(`#t-${key} .g-col[data-mode="${mode}"] ${strip ? '.g-strip' : '.g-stage'}`);
    cur = home.querySelector('.win');
    slot.appendChild(cur); zoomName();
    zoom.classList.add('show'); zoom.setAttribute('aria-hidden', 'false');
    fitZoom(); document.body.style.overflow = 'hidden';
  }
  function closeZoom() {
    if (!cur) return;
    home.appendChild(cur); fit(home); cur = null;
    zoom.classList.remove('show'); zoom.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }
  document.getElementById('g-zoom-close').addEventListener('click', closeZoom);
  zbody.addEventListener('click', (ev) => { if (ev.target === ev.currentTarget) closeZoom(); });
  addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeZoom(); });
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-zoom]');
    if (b) { openZoom(b.dataset.zoom, b.dataset.mode, b.dataset.strip === '1'); return; }
    const s = ev.target.closest('.g-card .g-strip');
    if (s) { const col = s.closest('.g-col'); openZoom(col.closest('.g-card').dataset.theme, col.dataset.mode, true); return; }
    const seg = ev.target.closest('.g-zoom .g-seg button');
    if (seg && cur) { const k = cur.dataset.skin, st = zd[0] === W_STRIP; openZoom(k, seg.dataset.mode, st); }
  });

  /* ── 直达：#card=<key>（只看一案） #only=light|dark（只看一种明暗，单列放大）
        #zoom=<key>&mode=dark[&strip=1]（直接 1:1） ── */
  const hash = new URLSearchParams(location.hash.slice(1));
  const only = hash.get('only');
  if (only === 'light' || only === 'dark') {
    document.documentElement.classList.add('g-only');
    for (const c of document.querySelectorAll('.g-col')) c.style.display = c.dataset.mode === only ? '' : 'none';
  }
  if (hash.get('card')) {
    for (const c of document.querySelectorAll('.g-card')) c.style.display = c.id === 't-' + hash.get('card') ? '' : 'none';
  }
  const zoomMode = hash.get('mode') === 'dark' || only === 'dark' ? 'dark' : 'light';
  if (hash.get('zoom') && KEYS.includes(hash.get('zoom'))) openZoom(hash.get('zoom'), zoomMode, hash.get('strip') === '1');
})();
