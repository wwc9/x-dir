// 幽灵胶囊排序动效共享引擎（2026-12-08 用户定案 = 方案 A，
// design 预览五案比选后拍板）——全应用「列表内排序」的统一标准：
//   拖起 = 源行塌缩淡出（scale .04 + opacity 0，180ms）+ 等宽半透明虚线胶囊跟随指针；
//   让位 = 其余行 transform 平滑滑开让出插槽（180ms，指针最近插槽中心换位，无插入线）；
//   落定 = 胶囊飞入插槽 140ms，落位瞬间清让位、换出源行淡入。
// 仅 transform/opacity 合成层动画（性能铁律 2/3）；跨容器（跨分组/跨窗格）同语言。
// 站点接入：拖拽激活时 startReorder() → 每次 move(ev)（分组头/append 区等特判
// 用 setIndex 覆写本次命中）→ 松手 land(commit, resolveSrc)（commit 在浮影飞抵后
// flushSync 渲染，resolveSrc 从新 DOM 找回源行——idx 键行序会变）或无落点 restore()。
// 约束：hideEls（批量块拖淡显）仅支持 reflow:false——非连续选无法定义单插槽。
import { flushSync } from "react-dom";

const EASE = "cubic-bezier(.2,0,0,1)";
const DUR = 180;
const FLY = 140;
const COLLAPSE_SCALE = 0.04;

export interface ReorderContainerDef {
  /** 行容器元素（跨组件/动态 DOM 传函数现取；null = 本次忽略该容器） */
  el: HTMLElement | (() => HTMLElement | null);
  /** 行元素（视觉序，现取；含源行，引擎内部排除） */
  rows: () => HTMLElement[];
}

export interface ReorderHit {
  /** 命中的容器元素 */
  el: HTMLElement;
  /** 插入位（该容器「除源行外」行的下标） */
  index: number;
}

export interface ReorderSession {
  /** 指针移动：容器命中 + 最近插槽中心判定 + FLIP 让位 + 浮影跟随 */
  move(p: { clientX: number; clientY: number }): ReorderHit | null;
  /** 站点特判覆盖命中（分组头=节末、append 区等），保持到下次 move 命中为止 */
  setIndex(el: HTMLElement, index: number): void;
  /** 覆写命中为该容器「追加到末尾」（跨窗格/跨组 append 语义） */
  setAppend(el: HTMLElement): void;
  /** 清除命中插槽（指针在行容器外但仍在投放区内：如面板标题行） */
  clearHit(): void;
  /** 浮影语义态：remove = 红染虚线（松手将移除/无效弹回），normal 复原 */
  setFloatMode(mode: "normal" | "remove"): void;
  /** 最近命中（up 时读；无命中 = null） */
  lastHit(): ReorderHit | null;
  /** 落定：浮影飞入插槽 → 抵达后 commit()（flushSync 渲染新序）→ 清让位、
   *  换出源行淡入。resolveSrc = 从重渲染后的 DOM 找回源行 */
  land(commit: () => void, resolveSrc: () => HTMLElement | null): void;
  /** 松手无落点/取消：浮影飞回源位，源行淡入复原 */
  restore(): void;
}

interface RowSnap {
  el: HTMLElement;
  /** 起始时行沿轴的客户端坐标减容器同向坐标（布局位，transform 不影响） */
  main: number;
  size: number;
  cross: number;
}

interface Ctx {
  el: HTMLElement;
  def: ReorderContainerDef;
  /** 全部行快照（含源行） */
  rows: RowSnap[];
  /** 源行下标（-1 = 源不在本容器） */
  srcIdx: number;
  /** 插槽尺寸 = 源行尺寸 + 容器行距 */
  slot: number;
  /** 起始容器 rect 沿轴/横轴坐标（滚动位移 = now − start） */
  rectMain0: number;
  rectCross0: number;
}

export function startReorder(opts: {
  srcEl: HTMLElement;
  containers: ReorderContainerDef[] | (() => ReorderContainerDef[]);
  /** 轴向（缺省 y = 纵向清单；横向条带传 "x"） */
  axis?: "y" | "x";
  /** 起拖时指针位置（浮影抓取偏移基准） */
  pointer: { clientX: number; clientY: number };
  /** 浮影计数徽标（批量块拖 ×N） */
  badge?: string;
  /** 其余同拖行（批量块拖）：淡显不参与让位；须配 reflow:false */
  hideEls?: HTMLElement[];
  /** false = 不做让位（批量块拖），仅浮影 + 源行组淡显 */
  reflow?: boolean;
}): ReorderSession {
  const axis = opts.axis ?? "y";
  const mainOf = (r: DOMRect) => (axis === "y" ? r.top : r.left);
  const crossOf = (r: DOMRect) => (axis === "y" ? r.left : r.top);
  const sizeOf = (r: DOMRect) => (axis === "y" ? r.height : r.width);
  const crossSizeOf = (r: DOMRect) => (axis === "y" ? r.width : r.height);
  const rowShift = (el: HTMLElement, v: number) => {
    el.style.transform = axis === "y" ? `translateY(${v}px)` : `translateX(${v}px)`;
  };
  const isHidden = (el: HTMLElement) => hideEls.includes(el);

  const srcEl = opts.srcEl;
  const srcRect = srcEl.getBoundingClientRect();
  const hideEls = opts.hideEls ?? [];
  const reflowOn = opts.reflow !== false;

  // ── 布局快照（起拖时即原始布局；transform 不影响基准）──
  const defs = typeof opts.containers === "function" ? opts.containers() : opts.containers;
  const ctxs: Ctx[] = [];
  for (const def of defs) {
    const el = typeof def.el === "function" ? def.el() : def.el;
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    const rows: RowSnap[] = [];
    let srcIdx = -1;
    def.rows().forEach((r) => {
      const rr = r.getBoundingClientRect();
      if (r === srcEl) srcIdx = rows.length;
      rows.push({
        el: r,
        main: mainOf(rr) - mainOf(rect),
        size: sizeOf(rr),
        cross: crossOf(rr) - crossOf(rect),
      });
    });
    // 插槽 = 源行尺寸 + 容器行距（源行与相邻行之间的 gap）
    let slot = 0;
    if (srcIdx >= 0 && rows.length > 1) {
      const s = rows[srcIdx];
      const gap = rows[srcIdx + 1]
        ? rows[srcIdx + 1].main - s.main - s.size
        : rows[srcIdx - 1]
          ? s.main - rows[srcIdx - 1].main - rows[srcIdx - 1].size
          : 0;
      slot = Math.max(0, sizeOf(srcRect) + gap);
    } else if (srcIdx < 0 && rows.length > 1) {
      slot = Math.max(0, sizeOf(srcRect) + (rows[1].main - rows[0].main - rows[0].size));
    }
    ctxs.push({
      el,
      def,
      rows,
      srcIdx,
      slot,
      rectMain0: mainOf(rect),
      rectCross0: crossOf(rect),
    });
  }

  // ── 浮影胶囊（fixed + 指针跟随；pointer-events:none 不遮站点 elementsFromPoint）──
  const float = srcEl.cloneNode(true) as HTMLElement;
  float.classList.add("np-rfloat");
  float.style.width = `${srcRect.width}px`;
  float.style.height = `${srcRect.height}px`;
  float.style.left = `${crossOf(srcRect)}px`;
  float.style.top = `${mainOf(srcRect)}px`;
  if (opts.badge) {
    const b = document.createElement("span");
    b.className = "np-rfloat-badge";
    b.textContent = opts.badge;
    float.appendChild(b);
  }
  document.body.appendChild(float);
  const follow = (p: { clientX: number; clientY: number }) => {
    const dx = p.clientX - opts.pointer.clientX;
    const dy = p.clientY - opts.pointer.clientY;
    float.style.transform = `translate(${dx}px, ${dy}px) scale(0.96)`;
  };
  follow(opts.pointer);

  // ── 源行塌缩淡出（行内样式，React 不管理这些属性可跨重渲染存续）──
  const collapse = (el: HTMLElement) => {
    el.style.transition = `transform ${DUR}ms ${EASE}, opacity ${DUR}ms ${EASE}`;
    el.style.transform = axis === "y" ? `scaleY(${COLLAPSE_SCALE})` : `scaleX(${COLLAPSE_SCALE})`;
    el.style.opacity = "0";
  };
  const uncollapse = (el: HTMLElement) => {
    el.style.transition = "";
    el.style.transform = "";
    el.style.opacity = "";
  };
  // 行过渡先铺（含源行），塌缩样式后写——两段 transition 不互相覆写
  if (reflowOn) {
    ctxs.forEach((c) =>
      c.rows.forEach((r) => {
        r.el.style.transition = `transform ${DUR}ms ${EASE}, opacity ${DUR}ms ${EASE}`;
      }),
    );
  }
  collapse(srcEl);
  hideEls.forEach((el) => {
    el.style.transition = `opacity ${DUR}ms ${EASE}`;
    el.style.opacity = "0.3";
  });

  let hit: ReorderHit | null = null;
  /** 终态标记：land/restore 后会话关闭，迟到的 move/特写调用一律 no-op */
  let done = false;
  /** 各行当前让位位移（视觉几何命中的基准：布局位 + 位移 = 指针所见行位） */
  const shifts = new Map<HTMLElement, number>();

  const applyReflow = () => {
    if (!reflowOn) return;
    for (const c of ctxs) {
      const t = hit && hit.el === c.el ? hit.index : null;
      const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
      others.forEach((r, i) => {
        const origIdx = c.rows.indexOf(r);
        let shift = 0;
        if (c.srcIdx >= 0 && origIdx > c.srcIdx) shift -= c.slot;
        if (t != null && i >= t) shift += c.slot;
        shifts.set(r.el, shift);
        rowShift(r.el, shift);
      });
    }
  };

  const hitAt = (p: { clientX: number; clientY: number }): ReorderHit | null => {
    const pointerMain = axis === "y" ? p.clientY : p.clientX;
    const pointerCross = axis === "y" ? p.clientX : p.clientY;
    // 横向条带薄（标签/方案 chips ~32px）：纵轴容差放宽，指针微抖不出槽
    const crossSlack = axis === "x" ? 40 : 0;
    for (const c of ctxs) {
      const rectNow = c.el.getBoundingClientRect();
      const mainNow = mainOf(rectNow);
      const crossNow = crossOf(rectNow);
      if (
        pointerMain < mainNow ||
        pointerMain > mainNow + sizeOf(rectNow) ||
        pointerCross < crossNow - crossSlack ||
        pointerCross > crossNow + crossSizeOf(rectNow) + crossSlack
      ) {
        continue;
      }
      const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
      if (!others.length) return { el: c.el, index: 0 };
      // 视觉位 = 起拖布局位 + 容器滚动位移 + 当前让位位移：命中判定与
      // 指针所见逐像素对齐——变高卡/变宽标签的槽位不再漂移（旧「布局
      // 最近中心」在塌缩/让位后与视觉位错位一整行，即用户实测的漂移）
      const scrollShift = mainNow - c.rectMain0;
      const vis = others.map((r) => ({
        main: c.rectMain0 + r.main + scrollShift + (shifts.get(r.el) ?? 0),
        size: r.size,
      }));
      if (pointerMain <= vis[0].main) return { el: c.el, index: 0 };
      const last = vis[vis.length - 1];
      if (pointerMain >= last.main + last.size) return { el: c.el, index: vis.length };
      for (let i = 0; i < vis.length; i++) {
        const row = vis[i];
        if (pointerMain < row.main) return { el: c.el, index: i };
        if (pointerMain < row.main + row.size) {
          // 行内：过视觉中线 = 插到其后
          return {
            el: c.el,
            index: pointerMain < row.main + row.size / 2 ? i : i + 1,
          };
        }
      }
      return { el: c.el, index: vis.length };
    }
    return null;
  };

  return {
    move(p) {
      if (done) return null;
      follow(p);
      hit = hitAt(p);
      applyReflow();
      return hit;
    },
    setIndex(el, index) {
      if (done) return;
      hit = { el, index };
      applyReflow();
    },
    setAppend(el) {
      if (done) return;
      const c = ctxs.find((x) => x.el === el);
      if (!c) return;
      hit = {
        el,
        index: c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el)).length,
      };
      applyReflow();
    },
    clearHit() {
      if (done) return;
      hit = null;
      applyReflow();
    },
    setFloatMode(mode) {
      if (done) return;
      float.classList.toggle("np-rfloat-remove", mode === "remove");
    },
    lastHit() {
      return hit;
    },
    land(commit, resolveSrc) {
      if (done) return;
      // 命中容器已不在快照（拖拽中 DOM 被外部改动）→ 落位语义失效，改走复原
      if (hit && !ctxs.some((x) => x.el === hit!.el)) {
        this.restore();
        return;
      }
      done = true;
      // 目标插槽矩形（滚动/布局位移修正后的 client 坐标）
      let flyDx = 0;
      let flyDy = 0;
      if (hit) {
        const c = ctxs.find((x) => x.el === hit!.el);
        if (c && hit.index != null) {
          const rectNow = c.el.getBoundingClientRect();
          const scrollShift = mainOf(rectNow) - c.rectMain0;
          const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
          const t = hit.index;
          const prev = t > 0 ? others[t - 1] : null;
          const next = t < others.length ? others[t] : null;
          // 插槽矩形取视觉位（布局位 + 让位）：与屏幕上可见的槽逐像素一致
          const visMain = (r: RowSnap) =>
            c.rectMain0 + r.main + scrollShift + (shifts.get(r.el) ?? 0);
          const slotMain = prev
            ? visMain(prev) + prev.size
            : next
              ? visMain(next) - c.slot
              : c.rectMain0 + scrollShift;
          const ref = (prev ?? next) as RowSnap | null;
          const slotCross = crossOf(rectNow) + (ref ? ref.cross : 0);
          flyDx = axis === "y" ? slotCross - crossOf(srcRect) : slotMain - mainOf(srcRect);
          flyDy = axis === "y" ? slotMain - mainOf(srcRect) : slotCross - crossOf(srcRect);
        }
      }
      float.style.transition = `transform ${FLY}ms ${EASE}`;
      float.style.transform = `translate(${flyDx}px, ${flyDy}px) scale(0.96)`;
      window.setTimeout(() => {
        flushSync(commit);
        const newSrc = resolveSrc() ?? srcEl;
        // 清让位 + 清全部行内残留（idx 键行复用 DOM：旧源行节点可能已换显
        // 别的行，opacity:0 不清即整行永久隐形——audit P0）
        ctxs.forEach((c) =>
          c.rows.forEach((r) => {
            r.el.style.transition = "none";
            r.el.style.transform = "";
            if (r.el !== newSrc) r.el.style.opacity = "";
          }),
        );
        hideEls.forEach((el) => {
          el.style.transition = "none";
          el.style.opacity = "";
        });
        newSrc.style.transition = "none";
        newSrc.style.transform = "";
        newSrc.style.opacity = "0";
        void newSrc.offsetWidth;
        float.remove();
        newSrc.style.transition = `opacity ${DUR}ms ${EASE}`;
        newSrc.style.opacity = "";
        window.setTimeout(() => {
          // 收尾清行内 transition：残留 "none"/飞行过渡会杀死行级 CSS 过渡
          newSrc.style.transition = "";
          ctxs.forEach((c) =>
            c.rows.forEach((r) => {
              r.el.style.transition = "";
            }),
          );
          hideEls.forEach((el) => {
            el.style.transition = "";
          });
        }, DUR + 20);
      }, FLY + 10);
    },
    restore() {
      if (done) return;
      done = true;
      float.style.transition = `transform ${FLY}ms ${EASE}`;
      float.style.transform = "translate(0, 0) scale(0.96)";
      window.setTimeout(() => {
        float.remove();
        uncollapse(srcEl);
        hideEls.forEach((el) => {
          el.style.transition = "";
          el.style.opacity = "";
        });
        ctxs.forEach((c) =>
          c.rows.forEach((r) => {
            r.el.style.transition = "";
            r.el.style.transform = "";
          }),
        );
      }, FLY + 10);
    },
  };
}
