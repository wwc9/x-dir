// 幽灵胶囊排序动效共享引擎（2026-12-08 用户定案 = 方案 A，
// design 预览五案比选后拍板）——全应用「列表内排序」的统一标准：
//   拖起 = 源行塌缩淡出（scale .04 + opacity 0，180ms）+ 等宽半透明虚线胶囊跟随指针；
//   让位 = 其余行 transform 平滑滑开让出插槽（180ms，指针所在目标行当前视觉盒命中，
//         过视觉中线换位，无插入线）；
//   落定 = 胶囊飞入插槽 140ms，落位瞬间清让位、换出源行淡入。
// 仅 transform/opacity 合成层动画（性能铁律 2/3）；跨容器（跨分组/跨窗格）同语言。
// 2026-12-09 三修（用户实测六站点漂移、仅日历合格的根因收口）：
//   ① 浮影出生位横轴颠倒：left/top 曾按会话轴取 main/cross，横轴会话（标签/chips）
//     实际写成 left=srcTop、top=srcLeft——胶囊全程跟在错位、落位飞抵同错；
//     改恒取 srcRect.left/top（left/top 本就是屏幕坐标，与轴无关）。
//   ② 容器自滚动不可见：滚动补偿曾只看容器 rect 位移（祖先滚动正确，容器自身
//     scrollTop/scrollLeft 变化时 rect 不动 → 漂移 = 滚动量，FileQueue 限高清单/
//     规则卡清单/定制页左栏/标签条/chips 条带全中）；快照登记 scroll0，命中与
//     落点统一按「容器现 rect + 行布局位 − 滚动增量 + 让位位移」计视觉位。
//   ③ 混轴会话：容器可声明 axis 覆盖会话轴（定制页左纵栏 + 横工具栏条带同一
//     会话，工具栏按纵轴建模时命中恒错、插槽永不开启）；源行塌缩方向取其所属
//     容器的轴。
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
  /** 该容器轴向覆盖（缺省 = 会话轴）：混轴会话用——定制页左纵栏（y）与横
   *  工具栏条带（x）同一会话，各自声明 */
  axis?: "y" | "x";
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
  /** 该容器生效轴（def.axis 覆盖会话轴） */
  axis: "y" | "x";
  /** 全部行快照（含源行） */
  rows: RowSnap[];
  /** 源行下标（-1 = 源不在本容器） */
  srcIdx: number;
  /** 插槽尺寸 = 源行尺寸 + 容器行距 */
  slot: number;
  /** 起拖时容器沿轴滚动量：容器自滚动增量 = now − scroll0（容器 rect 不随
   *  自滚动变化，祖先滚动已由「容器现 rect」项吸收） */
  scroll0: number;
}

/** 轴向几何工具集：按容器生效轴取沿轴主/横坐标与让位方向 */
const axisKit = (a: "y" | "x") => ({
  mainOf: (r: DOMRect) => (a === "y" ? r.top : r.left),
  crossOf: (r: DOMRect) => (a === "y" ? r.left : r.top),
  sizeOf: (r: DOMRect) => (a === "y" ? r.height : r.width),
  rowShift: (el: HTMLElement, v: number) => {
    el.style.transform = a === "y" ? `translateY(${v}px)` : `translateX(${v}px)`;
  },
});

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
  const hideEls = opts.hideEls ?? [];
  const reflowOn = opts.reflow !== false;
  const isHidden = (el: HTMLElement) => hideEls.includes(el);

  const srcEl = opts.srcEl;
  const srcRect = srcEl.getBoundingClientRect();

  // ── 布局快照（起拖时即原始布局；transform 不影响基准）──
  const defs = typeof opts.containers === "function" ? opts.containers() : opts.containers;
  const ctxs: Ctx[] = [];
  for (const def of defs) {
    const el = typeof def.el === "function" ? def.el() : def.el;
    if (!el) continue;
    const K = axisKit(def.axis ?? axis);
    const rect = el.getBoundingClientRect();
    const rows: RowSnap[] = [];
    let srcIdx = -1;
    def.rows().forEach((r) => {
      const rr = r.getBoundingClientRect();
      if (r === srcEl) srcIdx = rows.length;
      rows.push({
        el: r,
        main: K.mainOf(rr) - K.mainOf(rect),
        size: K.sizeOf(rr),
        cross: K.crossOf(rr) - K.crossOf(rect),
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
      slot = Math.max(0, K.sizeOf(srcRect) + gap);
    } else if (srcIdx < 0 && rows.length > 1) {
      slot = Math.max(0, K.sizeOf(srcRect) + (rows[1].main - rows[0].main - rows[0].size));
    }
    ctxs.push({
      el,
      def,
      axis: def.axis ?? axis,
      rows,
      srcIdx,
      slot,
      scroll0: (def.axis ?? axis) === "x" ? el.scrollLeft : el.scrollTop,
    });
  }

  // ── 浮影胶囊（fixed + 指针跟随；pointer-events:none 不遮站点 elementsFromPoint）──
  const float = srcEl.cloneNode(true) as HTMLElement;
  float.classList.add("np-rfloat");
  // 叠层三属性行内钉死：克隆会带上源行的行类，同特异性且定义靠后的类属性
  // 会盖掉 .np-rfloat 的级联值（收藏夹 .np-fav-item position:relative 实测
  // 把胶囊打回 body 文档流末尾——排序照常但胶囊整场不可见）；行内恒胜类规则
  float.style.position = "fixed";
  float.style.zIndex = "1000";
  float.style.pointerEvents = "none";
  float.style.width = `${srcRect.width}px`;
  float.style.height = `${srcRect.height}px`;
  // 出生位 = 源行屏幕矩形（left/top 恒取屏幕坐标——曾按会话轴取 main/cross，
  // 横轴会话写成 left=srcTop、top=srcLeft，标签/chips 胶囊全程错位）
  float.style.left = `${srcRect.left}px`;
  float.style.top = `${srcRect.top}px`;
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
  // 塌缩方向取源行所属容器的轴（混轴会话：工具栏行 scaleX、清单行 scaleY）
  const srcAxis = ctxs.find((c) => c.srcIdx >= 0)?.axis ?? axis;
  const collapse = (el: HTMLElement) => {
    el.style.transition = `transform ${DUR}ms ${EASE}, opacity ${DUR}ms ${EASE}`;
    el.style.transform = srcAxis === "y" ? `scaleY(${COLLAPSE_SCALE})` : `scaleX(${COLLAPSE_SCALE})`;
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

  // ── 端部插槽幽灵（2026-12-09 跨组拖入动效优化）：命中 = 末尾插槽（组头
  //  悬停 append / 末行下半 / 空组）时，目标容器尾部现出与源行同尺寸的
  //  虚线幽灵槽——跨组拖入不再「零反馈」；浮影落位飞抵矩形与幽灵同源。
  //  仅纵轴容器（横向条带的 append 有条带整体高亮）；reflow:false（块拖）
  //  无单插槽语义，不出现 ──
  const ghost = document.createElement("div");
  ghost.className = "np-rslot";
  ghost.style.width = `${srcRect.width}px`;
  ghost.style.height = `${srcRect.height}px`;
  let ghostParent: HTMLElement | null = null;
  const syncGhost = () => {
    let target: HTMLElement | null = null;
    if (reflowOn && hit && hit.index != null) {
      const c = ctxs.find((x) => x.el === hit!.el);
      if (c && c.axis === "y") {
        const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
        if (hit.index >= others.length) target = c.el;
      }
    }
    if (target && ghostParent !== target) {
      target.appendChild(ghost); // 跨容器移动 = DOM 重插，np-rslot 入场动画重放
      ghostParent = target;
    } else if (!target && ghostParent) {
      ghost.remove();
      ghostParent = null;
    }
  };

  const applyReflow = () => {
    if (!reflowOn) return;
    for (const c of ctxs) {
      const K = axisKit(c.axis);
      const t = hit && hit.el === c.el ? hit.index : null;
      const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
      others.forEach((r, i) => {
        const origIdx = c.rows.indexOf(r);
        let shift = 0;
        if (c.srcIdx >= 0 && origIdx > c.srcIdx) shift -= c.slot;
        if (t != null && i >= t) shift += c.slot;
        shifts.set(r.el, shift);
        K.rowShift(r.el, shift);
      });
    }
    syncGhost();
  };

  const hitAt = (p: { clientX: number; clientY: number }): ReorderHit | null => {
    for (const c of ctxs) {
      const K = axisKit(c.axis);
      const pointerMain = c.axis === "y" ? p.clientY : p.clientX;
      const pointerCross = c.axis === "y" ? p.clientX : p.clientY;
      // 横向条带薄（标签/方案 chips ~32px）：纵轴容差放宽，指针微抖不出槽
      const crossSlack = c.axis === "x" ? 40 : 0;
      const rectNow = c.el.getBoundingClientRect();
      const mainNow = K.mainOf(rectNow);
      const crossNow = K.crossOf(rectNow);
      const crossSize = c.axis === "y" ? rectNow.width : rectNow.height;
      if (
        pointerMain < mainNow ||
        pointerMain > mainNow + K.sizeOf(rectNow) ||
        pointerCross < crossNow - crossSlack ||
        pointerCross > crossNow + crossSize + crossSlack
      ) {
        continue;
      }
      const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
      if (!others.length) return { el: c.el, index: 0 };
      // 视觉位 = 容器现 rect + 行起拖布局位 − 自滚动增量 + 当前让位位移：命中
      // 判定与指针所见逐像素对齐（祖先滚动已含在「容器现 rect」内；容器自身
      // scrollTop/scrollLeft 变化 rect 不动，须单独补偿——旧模型此处漂移）
      const scrollDelta = (c.axis === "y" ? c.el.scrollTop : c.el.scrollLeft) - c.scroll0;
      const vis = others.map((r) => ({
        main: mainNow + r.main - scrollDelta + (shifts.get(r.el) ?? 0),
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
      // 目标插槽矩形（现 rect + 行布局位 − 滚动增量 + 让位位移 → client 坐标，
      // 与命中判定同源同式）
      let flyDx = 0;
      let flyDy = 0;
      if (hit) {
        const c = ctxs.find((x) => x.el === hit!.el);
        if (c && hit.index != null) {
          const K = axisKit(c.axis);
          const rectNow = c.el.getBoundingClientRect();
          const scrollDelta = (c.axis === "y" ? c.el.scrollTop : c.el.scrollLeft) - c.scroll0;
          const others = c.rows.filter((r) => r.el !== srcEl && !isHidden(r.el));
          const t = hit.index;
          const prev = t > 0 ? others[t - 1] : null;
          const next = t < others.length ? others[t] : null;
          // 插槽矩形取视觉位（布局位 + 让位 − 滚动增量）：与屏幕上可见的槽
          // 逐像素一致；槽顶含前置行距 gap0（旧漏加导致飞抵位置贴住上一行，
          // 日历 4px 行距下偏 4px）；末尾插槽优先取幽灵槽实矩形（组头 append
          // / 空组的槽位只由幽灵呈现，与其逐像素同源）
          const visMain = (r: RowSnap) =>
            K.mainOf(rectNow) + r.main - scrollDelta + (shifts.get(r.el) ?? 0);
          const gap0 = Math.max(0, c.slot - K.sizeOf(srcRect));
          const isEnd = t >= others.length;
          const slotMain = isEnd
            ? ghostParent === c.el
              ? K.mainOf(ghost.getBoundingClientRect())
              : prev
                ? visMain(prev) + prev.size + gap0
                : K.mainOf(rectNow)
            : prev
              ? visMain(prev) + prev.size + gap0
              : next
                ? visMain(next) - c.slot
                : K.mainOf(rectNow);
          const ref = (prev ?? next) as RowSnap | null;
          const slotCross = K.crossOf(rectNow) + (ref ? ref.cross : 0);
          if (c.axis === "y") {
            flyDx = slotCross - srcRect.left;
            flyDy = slotMain - srcRect.top;
          } else {
            flyDx = slotMain - srcRect.left;
            flyDy = slotCross - srcRect.top;
          }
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
          ghost.remove();
          ghostParent = null;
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
      ghost.remove();
      ghostParent = null;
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
