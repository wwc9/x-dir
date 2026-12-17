/**
 * 行双击/单击改名仲裁（FileList 三视图同源）。
 *
 * 机制（Explorer ListView 语义）：单击已选项名称区松开 → 起「双击窗」计时器，
 * 窗内无后续按下才进改名；双击的第二下 mousedown 取消计时器、dblclick 兜底，
 * 双击永远优先开项。
 *
 * 残余竞速（2026-12-17 用户反馈「刚打开最后一个文件夹双击有概率打不开无反应」）：
 * 改名延迟此前是固定 500ms，而系统双击时窗可调（200–900ms）且启动卡顿会延迟
 * 双击第二下的 JS 派发——计时器先到 → 进改名态，第二下落进改名输入框，
 * dblclick 被 .np-rename 守卫吞掉 = 双击无反应。两层修复：
 * 1. 改名延迟 = GetDoubleClickTime（IPC `double_click_time`），与浏览器 dblclick
 *    判定共用同一时窗，正常节奏下计时器永远排在第二下 mousedown 之后；
 * 2. 「自动改名」刚启动的宽限窗内到达的 dblclick 一律撤销编辑并开项——
 *    覆盖派发延迟重排的极端时序。F2/右键/新建文件夹的「手动改名」不带
 *    autoEdit 标记，输入框内双击选词语义不变。
 */

/** 系统双击时窗缓存：IPC 抵达前用 Windows 出厂默认 500 兜底 */
let sysDblMs = 500;

export function sysDoubleClickTime(): number {
  return sysDblMs;
}

/** 拉取系统双击时窗（App 挂载调一次）；离群值/失败保持兜底 */
export function primeSysDoubleClickTime(fetcher: () => Promise<number>): void {
  void fetcher()
    .then((ms) => {
      if (ms >= 100 && ms <= 1000) sysDblMs = ms;
    })
    .catch(() => undefined);
}

/** 自动改名宽限窗：晚于时窗的余量吸收启动卡顿下的事件派发延迟 */
export function autoEditGraceMs(): number {
  return sysDblMs + 300;
}

export interface DblClickDecision {
  /** e.target 是否落在改名输入框内（closest(".np-rename")） */
  targetInRename: boolean;
  /** 当前改名中的条目路径（null = 无编辑态） */
  editingPath: string | null;
  /** 被双击的条目路径 */
  entryPath: string;
  /** 由待定单击计时器自动进入改名的条目路径（null = 无） */
  autoEditPath: string | null;
  /** 自动改名进入时刻（Date.now()） */
  autoEditAt: number;
  /** 当前时刻 */
  now: number;
}

/** 行双击是否开项。真 = 开（调用方须先撤销未决计时器，若编辑态为被双击行
 *  的自动改名还要 setEditing(null)）；假 = 保持现状（输入框内选词等） */
export function shouldOpenOnDblClick(d: DblClickDecision): boolean {
  // 编辑态 = 被双击行的自动改名且在宽限窗内 = 本双击手势的第二下（迟到派发）
  const autoJustStarted =
    d.editingPath !== null &&
    d.editingPath === d.entryPath &&
    d.autoEditPath === d.entryPath &&
    d.now - d.autoEditAt <= autoEditGraceMs();
  if (autoJustStarted) return true;
  // 其余：改名输入框内双击 = 选词；本行手动改名（F2 等）进行中不开项；
  // 其他行改名中双击本行 = 照常开项（原行为）
  return !d.targetInRename && d.editingPath !== d.entryPath;
}
