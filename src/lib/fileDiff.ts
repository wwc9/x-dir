// 文件对比（2026-12-16 §3.3 V3「窗格间文件对比」落地）：jsdiff（BSD-3）
// 行级 diff → 双栏对齐行序列纯函数，配 vitest。对齐语义：
//   same = 两侧行相同；del = 仅左侧（B 侧缺失）；add = 仅右侧；
//   mod  = 相邻的一删一增配成一对（改动行）。行号 = 各侧真实行号（1 起），
//   空侧无行号；渲染层按 type 染色（del 左红/add 右绿/mod 双染）。
import { diffLines } from "diff";

export interface DiffRow {
  type: "same" | "del" | "add" | "mod";
  left?: string;
  right?: string;
  aNo?: number;
  bNo?: number;
}

/** diffLines 的 value 含行尾 \n（仅末段可能无）：按 \n 切行，
 *  末段为空串时丢弃（尾换行），否则保留（无尾换行的最后一行） */
function splitLines(v: string): string[] {
  const arr = v.split("\n");
  if (arr.length > 1 && arr[arr.length - 1] === "") arr.pop();
  return arr;
}

export function buildDiffRows(aText: string, bText: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let aNo = 0;
  let bNo = 0;
  /** 待配对的左侧行（连续删除段；右侧新增到达时逐个配成 mod） */
  let pending: { text: string; no: number }[] = [];
  const flushPending = () => {
    for (const p of pending) rows.push({ type: "del", left: p.text, aNo: p.no });
    pending = [];
  };
  for (const part of diffLines(aText, bText)) {
    if (part.added) {
      for (const line of splitLines(part.value)) {
        bNo += 1;
        const pair = pending.shift();
        if (pair) rows.push({ type: "mod", left: pair.text, right: line, aNo: pair.no, bNo });
        else rows.push({ type: "add", right: line, bNo });
      }
    } else if (part.removed) {
      for (const line of splitLines(part.value)) {
        aNo += 1;
        pending.push({ text: line, no: aNo });
      }
    } else {
      flushPending();
      for (const line of splitLines(part.value)) {
        aNo += 1;
        bNo += 1;
        rows.push({ type: "same", left: line, right: line, aNo, bNo });
      }
    }
  }
  flushPending();
  return rows;
}
