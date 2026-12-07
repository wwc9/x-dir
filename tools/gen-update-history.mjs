// 生成 src/lib/updateHistory.ts（设置 → 更新历史 的数据源）。
// 数据源 = dist-release/v*/release-notes.md（三段双语格式，docs/release.md §3）：
// 每条取「**双语短标题** —— 中文描述」一行，前缀分类标签（✨ 新增 / ⚡ 改进 /
// 🐛 修复），英文描述行不收录（与 update.json notes 口径一致，中文事实数据源）。
// 无 release-notes.md 的早期版本走下方 EXTRA 映射（逐字事实，取自版本 bump 记录）。
// 版本日期 = 同目录 latest.json 的 pub_date（缺失回退 git tag 日期）。
// 发新版后重跑：node tools/gen-update-history.mjs
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

// 早期版本（无发行说明留存）：单条事实摘要，措辞取自当时的版本 bump 记录
const EXTRA = {
  "v0.1.5": [
    "早期版本 —— 压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名语句卡规则链大改版、PDF/图片参数界面优化批（发行说明未留存，摘要取自版本 bump 记录）",
  ],
  "v0.1.7": [
    "✨ 新增 安装包升级改覆盖安装 —— 升级安装不再要求先卸载，任务栏固定图标与配置全保留",
  ],
};

const CATS = [
  ["✨", "✨ 新增 "],
  ["⚡", "⚡ 改进 "],
  ["🐛", "🐛 修复 "],
];

function parseNotes(md) {
  const notes = [];
  let prefix = "";
  for (const line of md.split(/\r?\n/)) {
    const head = line.match(/^##\s+(.+)/);
    if (head) {
      prefix = CATS.find(([emo]) => head[1].startsWith(emo))?.[1] ?? "";
      continue;
    }
    if (line.startsWith(">") || !line.trim()) continue;
    const item = line.match(/^\s*\d+\.\s+\*\*(.+?)\*\*\s+——\s+(.+)\s*$/);
    if (item) notes.push(`${prefix}${item[1]} —— ${item[2].trim()}`);
  }
  return notes;
}

function versionDate(dir, ver) {
  const latest = join(dir, "latest.json");
  if (existsSync(latest)) {
    try {
      const pub = JSON.parse(readFileSync(latest, "utf8")).pub_date;
      if (typeof pub === "string") return pub.slice(0, 10);
    } catch {
      /* 回退 git tag 日期 */
    }
  }
  try {
    return execSync(`git log -1 --format=%as ${ver}`, { cwd: ROOT })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

function cmpDesc(a, b) {
  const seg = (v) => v.replace(/^v/, "").split(".").map(Number);
  const [sa, sb] = [seg(a), seg(b)];
  for (let i = 0; i < 3; i++) {
    if ((sa[i] ?? 0) !== (sb[i] ?? 0)) return (sb[i] ?? 0) - (sa[i] ?? 0);
  }
  return 0;
}

const entries = [];
for (const name of readdirSync(join(ROOT, "dist-release"))) {
  if (!/^v\d+\.\d+\.\d+$/.test(name)) continue;
  const dir = join(ROOT, "dist-release", name);
  if (!statIsDir(dir)) continue;
  const notesFile = join(dir, "release-notes.md");
  const notes =
    existsSync(notesFile)
      ? parseNotes(readFileSync(notesFile, "utf8"))
      : (EXTRA[name] ?? null);
  if (!notes) continue; // 无说明且无 EXTRA 摘要的目录（如未发布的 v0.1.6）跳过
  entries.push({ version: name, date: versionDate(dir, name), notes });
}
entries.sort((a, b) => cmpDesc(a.version, b.version));

function statIsDir(p) {
  try {
    return readdirSync(p) !== undefined;
  } catch {
    return false;
  }
}

const body = entries
  .map(
    (e) =>
      `  {\n    version: ${JSON.stringify(e.version)},\n    date: ${JSON.stringify(e.date)},\n    notes: [\n${e.notes
        .map((n) => `      ${JSON.stringify(n)},`)
        .join("\n")}\n    ],\n  },`,
  )
  .join("\n");

const out = `// ⚠ 生成文件（tools/gen-update-history.mjs 扫描 dist-release/*/release-notes.md
// 重建）——勿手改；发布新版本后重跑生成器并在发布提交中一并入库。
// 设置 → 更新历史 的数据源：版本号 / 发布日期 / 更新内容（update.json notes
// 口径 = 「分类前缀 + 双语短标题 —— 中文描述」，英文行不收录）。

export interface UpdateHistoryEntry {
  /** 标签形如 v0.5.0（与发行 tag 一致） */
  version: string;
  /** 发布日期 YYYY-MM-DD（取 latest.json pub_date，早期版本取 git tag 日期） */
  date: string;
  notes: string[];
}

/** 全部已发布版本，新版本在前 */
export const UPDATE_HISTORY: UpdateHistoryEntry[] = [
${body}
];

/** 条目内致谢标注（（感谢@名字））：splitNoteCredit 拆分后由渲染端以主题色单独标记 */
export const NOTE_CREDIT_RE = /（感谢@([^）]+)）/g;

/** 把一条 notes 文本按致谢标注拆分为段（credit=true 的段以主题色渲染） */
export function splitNoteCredit(
  note: string,
): { text: string; credit: boolean }[] {
  const parts: { text: string; credit: boolean }[] = [];
  let last = 0;
  NOTE_CREDIT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NOTE_CREDIT_RE.exec(note))) {
    if (m.index > last) parts.push({ text: note.slice(last, m.index), credit: false });
    parts.push({ text: m[0], credit: true });
    last = m.index + m[0].length;
  }
  if (last < note.length) parts.push({ text: note.slice(last), credit: false });
  return parts.length ? parts : [{ text: note, credit: false }];
}
`;

writeFileSync(join(ROOT, "src", "lib", "updateHistory.ts"), out, "utf8");
console.log(
  `updateHistory.ts: ${entries.length} versions, ${entries.reduce((n, e) => n + e.notes.length, 0)} notes`,
);
