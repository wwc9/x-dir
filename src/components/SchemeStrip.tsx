// 布局方案条带（2026-12-08 用户需求「左侧布局方案的空间换成收藏夹，方案收进
// 最上面功能栏」）：横贯顶栏下方的横向滑动条带——内置默认方案在前、自定义方案
// 顺次排后，放不下时左右箭头滑动；chip 点击应用、右键重命名/删除、拖动排序
// （workspaceOrder 沿用原侧栏口径）。方案卡原位（左侧栏）由收藏夹接替（Sidebar.tsx）。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Save, SaveAll, X } from "lucide-react";

import { api, THIS_PC } from "../lib/ipc";
import { applyPreset, mkPane, type LayoutNode } from "../lib/layoutTree";
import { randomSchemeName } from "../lib/schemeName";
import { startReorder, type ReorderSession } from "../lib/reorderAnim";
import { orderWorkspaces } from "../lib/workspaceOrder";
import { DENSITY } from "../lib/tokens";
import { useLayout } from "../stores/layout";
import { useSettings } from "../stores/settings";
import { useT } from "../lib/i18n";
import { confirmDialog, useUi } from "../stores/ui";
import { AppIcon } from "./AppIcon";
import { MiniTreeSvg } from "./Sidebar";

/** 条带内图标/缩略图档位：按钮图标 sm（§4.5 口诀「按钮里 = sm」）；方案缩略图
 *  sm 一档（2026-12-08 二轮用户反馈「布局图标再小一点」，自 sideThumbMd 24 收窄） */
const ICO_SM = DENSITY.iconSm;
const THUMB_SM = DENSITY.sideThumbSm;

/** 自动保存的会话不属于用户方案，不出现在条带 */
const LAST_SESSION = "上次会话";
/** 内置默认方案：可保存覆盖（保存后跟随自定义布局），不可删除；出厂形态 = 2×2 */
export const DEFAULT_SCHEME = "默认方案";
const DEFAULT_PRESET = "2x2";
/** 默认方案的出厂预览树（未保存过时显示/应用这棵） */
const DEFAULT_TREE: LayoutNode = applyPreset(mkPane(THIS_PC), DEFAULT_PRESET);

interface Scheme {
  name: string;
  tree: LayoutNode | null;
}

export function SchemeStrip() {
  const t = useT();
  const [items, setItems] = useState<Scheme[]>([]);
  const [defaultTree, setDefaultTree] = useState<LayoutNode | null>(null);
  const order = useSettings((s) => s.workspaceOrder);
  // 当前选中方案（单一事实源 = settings.activeScheme，同原侧栏口径）
  const savedScheme = useSettings((s) => s.activeScheme);
  const current = savedScheme ?? DEFAULT_SCHEME;

  const ordered = useMemo(
    () => orderWorkspaces(items.map((i) => i.name), order),
    [items, order],
  );
  const itemOf = useMemo(() => {
    const m = new Map(items.map((i) => [i.name, i]));
    return (n: string) => m.get(n);
  }, [items]);

  const refresh = useCallback(() => {
    api
      .loadWorkspace(DEFAULT_SCHEME)
      .then((ws) => setDefaultTree((ws.tree as LayoutNode | null) ?? null))
      .catch(() => setDefaultTree(null));
    api
      .listWorkspaces()
      .then((names) => {
        const saved = useSettings.getState().activeScheme;
        if (saved && saved !== DEFAULT_SCHEME && !names.includes(saved)) {
          useSettings.getState().update({ activeScheme: null });
        }
        return Promise.all(
          names
            .filter((n) => n !== LAST_SESSION && n !== DEFAULT_SCHEME)
            .map(async (name) => {
              try {
                const ws = await api.loadWorkspace(name);
                return { name, tree: (ws.tree as LayoutNode | null) ?? null };
              } catch {
                return { name, tree: null };
              }
            }),
        );
      })
      .then(setItems)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    // 配置导入会整体替换 workspaces/*.json：监听导入完成事件刷新方案列表
    const onImported = () => refresh();
    window.addEventListener("xdir-workspaces-changed", onImported);
    return () => window.removeEventListener("xdir-workspaces-changed", onImported);
  }, [refresh]);

  // ── 条带横向滑动：两侧箭头 scrollBy，端点禁用态随滚动/尺寸变化刷新 ──
  const scrollRef = useRef<HTMLDivElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);
  const updArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setAtStart(el.scrollLeft <= 1);
    setAtEnd(el.scrollLeft >= el.scrollWidth - el.clientWidth - 1);
  }, []);
  useEffect(() => {
    updArrows();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updArrows);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updArrows, items]);
  const slide = (dir: number) => {
    const el = scrollRef.current;
    el?.scrollBy({ left: dir * 220, behavior: "smooth" });
  };

  async function apply(name: string) {
    try {
      const ws = await api.loadWorkspace(name);
      if (ws.tree) {
        useLayout.getState().init(ws.tree as never);
        useSettings.getState().update({ activeScheme: name });
      }
    } catch (e) {
      useUi.getState().toast(t("加载失败：{e}", { e: String(e) }), "error");
    }
  }

  function applyDefault() {
    useLayout.getState().init(defaultTree ?? DEFAULT_TREE);
    useSettings.getState().update({ activeScheme: DEFAULT_SCHEME });
  }

  /** 保存到选中方案（含内置默认方案，直接覆盖） */
  async function saveToCurrent() {
    const tree = useLayout.getState().tree;
    if (!tree) return;
    try {
      await api.saveWorkspace(current, tree);
      useUi.getState().toast(t("已保存到方案“{name}”", { name: t(current) }));
      refresh();
    } catch (e) {
      useUi.getState().toast(t("保存方案失败：{e}", { e: String(e) }), "error");
    }
  }

  async function saveCurrent() {
    const existing = await api.listWorkspaces().catch<string[]>(() => []);
    const name = await useUi.getState().openDialog<string | null>({
      type: "input",
      title: t("保存布局方案"),
      label: t("方案名称"),
      initial: randomSchemeName(existing),
      okText: t("保存"),
    });
    const tree = useLayout.getState().tree;
    if (!name || !tree) return;
    if (name === DEFAULT_SCHEME) {
      useUi.getState().toast(t("“默认方案”是内置方案，请换一个名字"), "error");
      return;
    }
    try {
      await api.saveWorkspace(name, tree);
      useUi.getState().toast(t("方案“{name}”已保存", { name: t(name) }));
      useSettings.getState().update({ activeScheme: name });
      refresh();
    } catch (e) {
      useUi.getState().toast(t("保存方案失败：{e}", { e: String(e) }), "error");
    }
  }

  async function remove(name: string) {
    const ok = await confirmDialog({
      title: t("删除方案"),
      message: t("确定删除方案“{name}”吗？删除后不可恢复。", { name: t(name) }),
      kind: "danger",
      okText: t("删除"),
    });
    if (!ok) return;
    await api.deleteWorkspace(name).catch(() => undefined);
    if (current === name) useSettings.getState().update({ activeScheme: null });
    refresh();
  }

  async function rename(name: string) {
    const next = await useUi.getState().openDialog<string | null>({
      type: "input",
      title: t("重命名方案"),
      label: t("方案名称"),
      initial: name,
      okText: t("重命名"),
    });
    if (!next || next === name) return;
    if (next === DEFAULT_SCHEME) {
      useUi.getState().toast(t("“默认方案”是内置方案，请换一个名字"), "error");
      return;
    }
    try {
      await api.renameWorkspace(name, next);
      const order = useSettings.getState().workspaceOrder;
      if (order.includes(name)) {
        useSettings
          .getState()
          .update({ workspaceOrder: order.map((n) => (n === name ? next : n)) });
      }
      if (current === name) useSettings.getState().update({ activeScheme: next });
      useUi.getState().toast(t("方案已重命名为“{name}”", { name: t(next) }));
      refresh();
    } catch (e) {
      useUi.getState().toast(t("重命名失败：{e}", { e: String(e) }), "error");
    }
  }

  // ── 指针拖拽排序（幽灵胶囊标准动效 lib/reorderAnim.ts）：down 起点 →
  //    位移超 4px 起拖（源 chip 塌缩淡出 + 虚线胶囊跟随，其余 chip 横向
  //    让位开槽，无插入线）→ up 浮影飞入落位 workspaceOrder；拖拽发生时
  //    吞补发 click ──
  const dragSessionRef = useRef<{
    name: string;
    x: number;
    y: number;
    moved: boolean;
    session: ReorderSession | null;
  } | null>(null);
  // 吞补发 click 用 300ms 时间窗（pointerup 与 click 派发顺序不保证，
  // setTimeout(0) 解锁存在竞态——同 Sidebar.tsx 实测口径）
  const swallowClickRef = useRef(0);
  // 拖拽中卸载（条带关闭）：浮影复原
  useEffect(
    () => () => {
      dragSessionRef.current?.session?.restore();
      dragSessionRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const ss = dragSessionRef.current;
      if (!ss) return;
      if (!ss.moved && Math.hypot(e.clientX - ss.x, e.clientY - ss.y) < 4) return;
      if (!ss.moved) {
        ss.moved = true;
        const strip = scrollRef.current;
        const srcEl = strip
          ? Array.from(strip.querySelectorAll<HTMLElement>("[data-ws-name]")).find(
              (el) => el.dataset.wsName === ss.name,
            )
          : undefined;
        if (!strip || !srcEl) return;
        // 指针捕获：拖出窗口外松手（pointerup 不派发）导致会话残留的根治
        // （同 Pane.tsx 标签拖拽定案）；pointercancel 同清
        srcEl.setPointerCapture(e.pointerId);
        ss.session = startReorder({
          srcEl,
          containers: [
            {
              el: strip,
              rows: () =>
                Array.from(strip.querySelectorAll<HTMLElement>("[data-ws-name]")),
            },
          ],
          axis: "x",
          pointer: { clientX: e.clientX, clientY: e.clientY },
        });
      }
      ss.session?.move(e);
    };
    const onCancel = () => {
      const ss = dragSessionRef.current;
      dragSessionRef.current = null;
      ss?.session?.restore();
    };
    const onUp = () => {
      const ss = dragSessionRef.current;
      dragSessionRef.current = null;
      if (!ss?.moved) return;
      swallowClickRef.current = Date.now() + 300;
      const s = ss.session;
      if (!s) return;
      const hit = s.lastHit();
      if (!hit) {
        s.restore();
        return;
      }
      s.land(
        () => {
          const others = ordered.filter((n) => n !== ss.name);
          useSettings.getState().update({
            workspaceOrder: [
              ...others.slice(0, hit.index),
              ss.name,
              ...others.slice(hit.index),
            ],
          });
        },
        () => {
          const strip = scrollRef.current;
          const chips = strip
            ? Array.from(strip.querySelectorAll<HTMLElement>("[data-ws-name]"))
            : [];
          return chips[hit.index] ?? null;
        },
      );
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [ordered]);

  // 隐藏开合（2026-12-08 二轮用户需求「方案栏类似导航栏」）：栏尾折叠钮与
  // 顶栏「布局方案栏」按钮共用同一事实源 settings.schemeStripVisible
  const stripVisible = useSettings((s) => s.schemeStripVisible);

  const chipCls = (_name: string, on: boolean) => `np-scheme-chip${on ? " on" : ""}`;

  if (!stripVisible) return null;

  return (
    <div className="np-schemestrip" role="toolbar" aria-label={t("布局方案")}>
      <span className="np-schemestrip-cap">{t("布局方案")}</span>
      {/* 折叠钮 + 两个保存动作同在左侧标题区（2026-12-08 四轮用户反馈
          「保存钮也移到左侧；折叠图标再换」→ 五轮「折叠图标统一为 ×」）：
          折叠 = X 关闭语义（与收藏夹/暂存卡关闭钮同图标语言），顶栏「布局
          方案栏」按钮随时开回（同一 settings.schemeStripVisible 事实源）；
          保存钮 24px 同规格对齐、全文案走 data-tip */}
      <button
        className="np-schemestrip-btn"
        aria-label={t("隐藏布局方案栏")}
        data-tip={t("隐藏布局方案栏（顶栏「布局方案栏」按钮可随时开回）")}
        onClick={() => useSettings.getState().update({ schemeStripVisible: false })}
      >
        <AppIcon icon={X} size={ICO_SM} />
      </button>
      <button
        className="np-schemestrip-btn"
        aria-label={t("另存为新方案")}
        data-tip={t("把当前窗口组合另存为新方案")}
        onClick={() => void saveCurrent()}
      >
        <AppIcon icon={SaveAll} size={ICO_SM} />
      </button>
      <button
        className="np-schemestrip-btn"
        aria-label={t("保存到当前方案")}
        data-tip={t("保存当前布局到选中方案")}
        onClick={() => void saveToCurrent()}
      >
        <AppIcon icon={Save} size={ICO_SM} />
      </button>
      <span className="np-schemestrip-div" aria-hidden />
      <button
        className="np-schemestrip-arrow"
        aria-label={t("向左滑动")}
        data-tip={t("向左滑动")}
        disabled={atStart}
        onClick={() => slide(-1)}
      >
        <AppIcon icon={ChevronLeft} size={ICO_SM} />
      </button>
      <div
        ref={scrollRef}
        className="np-schemestrip-scroll"
        onScroll={updArrows}
        onWheel={(e) => {
          // 悬停条带即滚动：竖滚轮转横滑（同标签条口径，非 passive 监听可拦截
          // 默认竖滚；溢出判定先行，未溢出不吞滚轮）
          const el = scrollRef.current;
          if (!el || el.scrollWidth <= el.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
        }}
      >
        {/* 内置默认方案（恒在前，不可删除） */}
        <button
          className={chipCls(DEFAULT_SCHEME, current === DEFAULT_SCHEME)}
          data-tip={
            current === DEFAULT_SCHEME
              ? t("当前方案（改动后用保存钮覆盖）")
              : t("应用默认方案（可保存覆盖；不可删除）")
          }
          onClick={() => {
            if (Date.now() < swallowClickRef.current) return;
            applyDefault();
          }}
        >
          <span className="np-side-thumb">
            <MiniTreeSvg node={defaultTree ?? DEFAULT_TREE} size={THUMB_SM} />
          </span>
          <span className="np-scheme-name">{t(DEFAULT_SCHEME)}</span>
        </button>

        {/* 自定义方案（workspaceOrder 顺序，新方案字典序追加尾） */}
        {ordered.map((name) => {
          const it = itemOf(name);
          if (!it) return null;
          return (
            <button
              key={it.name}
              data-ws-name={it.name}
              className={chipCls(it.name, current === it.name)}
              data-tip={
                current === it.name
                  ? t("当前方案（改动后用保存钮覆盖）")
                  : t("点击切换 · 右键重命名/删除 · 拖动调整顺序")
              }
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                dragSessionRef.current = {
                  name: it.name,
                  x: e.clientX,
                  y: e.clientY,
                  moved: false,
                  session: null,
                };
              }}
              onClick={() => {
                if (Date.now() < swallowClickRef.current) return;
                void apply(it.name);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                useUi.getState().openMenu(
                  [
                    {
                      label: t("重命名方案"),
                      action: () => void rename(it.name),
                    },
                    {
                      label: t("删除方案"),
                      danger: true,
                      action: () => void remove(it.name),
                    },
                  ],
                  e.clientX,
                  e.clientY,
                );
              }}
            >
              {it.tree && (
                <span className="np-side-thumb">
                  <MiniTreeSvg node={it.tree} size={THUMB_SM} />
                </span>
              )}
              <span className="np-scheme-name">{it.name}</span>
            </button>
          );
        })}

        <span className="np-schemestrip-div" aria-hidden />
        {items.length === 0 && (
          <span className="np-schemestrip-hint">
            {t("还没有自定义方案，摆好窗格组合后点「另存为新方案」。")}
          </span>
        )}
      </div>
      <button
        className="np-schemestrip-arrow"
        aria-label={t("向右滑动")}
        data-tip={t("向右滑动")}
        disabled={atEnd}
        onClick={() => slide(1)}
      >
        <AppIcon icon={ChevronRight} size={ICO_SM} />
      </button>
    </div>
  );
}
