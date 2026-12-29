// docx 版面分页（2026-12-29 用户反馈「现在的 Word 文档预览效果还不错，但是好像没有分页
// 效果」）：docx-preview 只在显式分页符 / lastRenderedPageBreak 标记 / 节分隔处断页，
// 不做版面分页——WPS / LibreOffice / 各类库生成的文档没有 lastRenderedPageBreak 标记
// （那是 Word 存档时才写的），整篇渲染成一张无限高的「纸」。本模块在渲染完成后对实际
// 高度超过纸高的节做贪心分页：按顶层块在原版面中的位置切到多个纸张 section（克隆
// 纸张外壳 + 页眉页脚），自身高过一页的表格先按行预拆（rowspan 跨切点的行组不拆），
// 单个块本身高过一页时独占一页（溢出显示，不硬切），页尾孤立标题让给下页。编号列表
// 用 CSS counter 续排——counter-reset 挂在库的包层上，本实现 inWrapper:false 没有包层，
// 跨 section 续号。已知残差：页脚里的页码是文档缓存的域结果文本（库不保留域
// 标记），拆出的页沿用同一串；分页位置按 docx-preview 的字体度量，与 Word 可能差一两行。

/** 单个顶层块在原版面中的位置（局部 CSS px，已除掉 zoom） */
export interface BlockMetrics {
  top: number;
  height: number;
  /** 标题 / 大标题类块（页尾孤立时让给下页） */
  heading: boolean;
}

/** 表格单行的位置（相对表顶，局部 CSS px） */
export interface RowMetrics {
  top: number;
  bottom: number;
  /** 该行单元格 rowspan 伸到的最大行号（无跨行 = 自身行号） */
  rowSpanEnd: number;
}

export interface PaginateSummary {
  /** 处理后纸张 section 数 */
  sections: number;
  /** 其中由分页新增的 section 数 */
  added: number;
}

const PT_TO_PX = 96 / 72;
/** 判定「超高需要分页」的容忍：Word 存档页在 docx-preview 下常因字体度量差高出一两行，
 *  5% 以内当作单页不拆（免得多出一张只有一两行的尾页） */
const OVERFLOW_TOLERANCE = 1.05;

/** 贪心分页规划（纯函数）：返回每页起始块下标（含 0）。单块超高独占一页；本页不止一块
 *  且末块是标题时让给下页（Word「与下段同页」的近似） */
export function planPageCuts(blocks: BlockMetrics[], capacity: number): number[] {
  const cuts = [0];
  let start = 0;
  while (start < blocks.length) {
    let end = start;
    while (end + 1 < blocks.length) {
      const h = blocks[end + 1].top - blocks[start].top + blocks[end + 1].height;
      if (h > capacity) break;
      end++;
    }
    if (end > start && blocks[end].heading) end--;
    start = end + 1;
    if (start < blocks.length) cuts.push(start);
  }
  return cuts;
}

/** 表格按行切片规划（纯函数）：返回每片起始行号（含 0）。片内高度 = 片内末行底边 −
 *  首行顶边；rowspan 锁住的行组不在中间切（宁可该片超高） */
export function planTableRowCuts(rows: RowMetrics[], capacity: number): number[] {
  const cuts = [0];
  let start = 0;
  for (let i = 1; i < rows.length; i++) {
    let locked = false;
    for (let j = start; j < i; j++) {
      if (rows[j].rowSpanEnd >= i) {
        locked = true;
        break;
      }
    }
    if (locked) continue;
    if (rows[i].bottom - rows[start].top <= capacity) continue;
    cuts.push(i);
    start = i;
  }
  return cuts;
}

/** 对渲染结果做版面分页：遍历 root 直属的纸张 section，超高者拆页 */
export function paginateDocxPages(root: HTMLElement): PaginateSummary {
  const sections = Array.from(root.querySelectorAll<HTMLElement>(":scope > section"));
  let added = 0;
  for (const section of sections) added += paginateSection(section);
  return { sections: sections.length + added, added };
}

/** 单节分页：返回新增的 section 数 */
function paginateSection(section: HTMLElement): number {
  const content = section.querySelector<HTMLElement>(":scope > article");
  if (!content) return 0;
  const capacity = capacityPx(section);
  if (!(capacity > 0)) return 0;
  const scale = localScale(section);
  presplitTallTables(content, capacity, scale);
  const blocks = Array.from(content.children).filter(
    (n): n is HTMLElement => n instanceof HTMLElement,
  );
  if (blocks.length < 2) return 0;
  const rects = blocks.map((b) => b.getBoundingClientRect());
  const base = rects[0].top;
  const metrics: BlockMetrics[] = blocks.map((b, i) => ({
    top: (rects[i].top - base) / scale,
    height: rects[i].height / scale,
    heading: isHeading(b),
  }));
  const last = metrics[metrics.length - 1];
  if (last.top + last.height <= capacity * OVERFLOW_TOLERANCE) return 0;
  const cuts = planPageCuts(metrics, capacity);
  if (cuts.length <= 1) return 0;

  const header = section.querySelector(":scope > header");
  const footer = section.querySelector(":scope > footer");
  let anchor: Element = section;
  for (let i = 1; i < cuts.length; i++) {
    const shell = section.cloneNode(false) as HTMLElement;
    if (header) shell.appendChild(header.cloneNode(true));
    const article = content.cloneNode(false) as HTMLElement;
    const end = i + 1 < cuts.length ? cuts[i + 1] : blocks.length;
    for (let j = cuts[i]; j < end; j++) article.appendChild(blocks[j]); // 移动即从原 article 摘除
    shell.appendChild(article);
    if (footer) shell.appendChild(footer.cloneNode(true));
    anchor.after(shell);
    anchor = shell;
  }
  return cuts.length - 1;
}

/** 页内容容量（局部 px）：纸高 − 上下页边距（页眉 / 页脚借负外边距落在页边距里，不占内容区） */
function capacityPx(section: HTMLElement): number {
  const pt = parseFloat(section.style.minHeight);
  if (!Number.isFinite(pt) || pt <= 0) return 0;
  const cs = getComputedStyle(section);
  const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  return pt * PT_TO_PX - pad;
}

/** getBoundingClientRect 带 zoom 缩放；offsetHeight 是局部值——二者之比即缩放系数 */
function localScale(section: HTMLElement): number {
  const oh = section.offsetHeight;
  if (oh <= 0) return 1;
  const s = section.getBoundingClientRect().height / oh;
  return Number.isFinite(s) && s > 0 ? s : 1;
}

function isHeading(el: HTMLElement): boolean {
  for (const c of el.classList) if (/heading|title/i.test(c)) return true;
  return false;
}

/** 自身高过一页的直系表格按行预拆成多张表（每片 ≤ 容量；rowspan 跨切点的行组不拆） */
function presplitTallTables(content: HTMLElement, capacity: number, scale: number): void {
  for (const table of Array.from(content.querySelectorAll<HTMLTableElement>(":scope > table"))) {
    const rows = Array.from(table.rows);
    if (rows.length < 2) continue;
    const top0 = rows[0].getBoundingClientRect().top;
    const metrics: RowMetrics[] = rows.map((row) => {
      const r = row.getBoundingClientRect();
      return { top: (r.top - top0) / scale, bottom: (r.bottom - top0) / scale, rowSpanEnd: 0 };
    });
    rows.forEach((row, i) => {
      let span = 1;
      for (const cell of Array.from(row.cells)) span = Math.max(span, cell.rowSpan);
      metrics[i].rowSpanEnd = i + span - 1;
    });
    if (metrics[metrics.length - 1].bottom <= capacity) continue;
    const cuts = planTableRowCuts(metrics, capacity);
    if (cuts.length < 2) continue;
    const colgroup = table.querySelector(":scope > colgroup");
    let prev: HTMLElement = table;
    for (let i = 1; i < cuts.length; i++) {
      // 续片 = 克隆表外壳（属性 / 列宽）+ 新 tbody 装走剩余行；首片留在原表
      const part = document.createElement("table");
      for (const attr of Array.from(table.attributes)) part.setAttribute(attr.name, attr.value);
      if (colgroup) part.appendChild(colgroup.cloneNode(true));
      const body = document.createElement("tbody");
      const end = i + 1 < cuts.length ? cuts[i + 1] : rows.length;
      for (let j = cuts[i]; j < end; j++) body.appendChild(rows[j]); // 移动
      part.appendChild(body);
      prev.after(part);
      prev = part;
    }
  }
}
