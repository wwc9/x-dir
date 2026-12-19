// 生成 src/lib/updateHistory.ts（设置 → 更新历史 的数据源）。
// 数据源 = dist-release/v*/release-notes.md（三段双语格式，docs/release.md §3）：
// 每条取「**双语短标题** —— 中文描述」为 zh 行、缩进的英文行为 en 行
// （EN 标题取短标题尾部拉丁 token，致谢（感谢@x）译作 (Thanks @x)；英文行
// 缺失时 en 回落 zh），前缀分类标签（✨ 新增/✨ Added 等）。
// 文件头的「📌 本版简介」blockquote（zh 行 + Summary 行）解析为条目级
// summary = { zh, en }（2026-12-19 版本简介：关于浮窗更新区与更新历史页展示）。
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
    {
      zh: "早期版本 —— 压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名语句卡规则链大改版、PDF/图片参数界面优化批（发行说明未留存，摘要取自版本 bump 记录）",
      en: "Early releases — three-tier compression with AES-256, RAR/XZ/BZ2 extraction (bundled 7-Zip), a batch-rename rule-chain overhaul and a PDF/image dialog polish batch (notes not retained; summarized from bump records)",
    },
  ],
  "v0.1.7": [
    {
      zh: "✨ 新增 安装包升级改覆盖安装 —— 升级安装不再要求先卸载，任务栏固定图标与配置全保留",
      en: "✨ Added Overwrite-First Upgrade — upgrading no longer requires uninstalling; taskbar pins and all config are preserved",
    },
  ],
};

// 早期版本（无 release-notes.md）的版本简介（2026-12-19 全历史补简介）：与 EXTRA
// 同源的逐字事实压缩，随条目一起发射为 summary 字段
const EXTRA_SUMMARY = {
  "v0.1.5": {
    zh: "早期版本：压缩三档与 AES-256 密码、RAR/XZ/BZ2 解压（内嵌 7-Zip）、批量重命名规则链大改版、PDF/图片参数界面优化批。",
    en: "Early releases — three-tier compression with AES-256, RAR/XZ/BZ2 extraction (bundled 7-Zip), a batch-rename rule-chain overhaul and a PDF/image dialog polish batch.",
  },
  "v0.1.7": {
    zh: "安装包升级改覆盖安装：升级不再要求先卸载，任务栏固定图标与配置全保留。",
    en: "Upgrading switches to overwrite-first installs — no uninstalling first, with taskbar pins and all config preserved.",
  },
};

const CATS = [
  ["✨", "✨ 新增 ", "✨ Added "],
  ["⚡", "⚡ 改进 ", "⚡ Improved "],
  ["🐛", "🐛 修复 ", "🐛 Fixed "],
];

/** 短标题的英文部分 = 最后一个中日韩 token 之后的尾部拉丁 token 串 */
function enTitleOf(zhTitle) {
  const bare = zhTitle.replace(/（感谢@([^）]+)）/g, "").trim();
  const tokens = bare.split(" ");
  let lastCjk = -1;
  tokens.forEach((t, i) => {
    if (/[\u4e00-\u9fff]/.test(t)) lastCjk = i;
  });
  const en = (lastCjk >= 0 ? tokens.slice(lastCjk + 1).join(" ") : bare).trim();
  const credits = [...zhTitle.matchAll(/（感谢@([^）]+)）/g)].map((m) => m[1]);
  return en + credits.map((c) => ` (Thanks @${c})`).join("");
}

/** 文件头版本简介（docs/release.md §3 简约块约定）：
 *  `> **📌 本版简介**：中文一句话` + `> **📌 Summary**: English one-liner`
 *  → { zh, en }；zh 缺失返回 null（条目不带 summary 字段） */
function parseSummary(md) {
  const zh = md.match(/^>\s*\*\*📌 本版简介\*\*[：:]\s*(.+)\s*$/m)?.[1].trim();
  if (!zh) return null;
  const en = md.match(/^>\s*\*\*📌 Summary\*\*[：:]\s*(.+)\s*$/m)?.[1].trim();
  return { zh, en: en || zh };
}

function parseNotes(md) {
  const lines = md.split(/\r?\n/);
  const notes = [];
  let zhPrefix = "";
  let enPrefix = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const head = line.match(/^##\s+(.+)/);
    if (head) {
      const cat = CATS.find(([emo]) => head[1].startsWith(emo));
      zhPrefix = cat?.[1] ?? "";
      enPrefix = cat?.[2] ?? "";
      continue;
    }
    if (line.startsWith(">") || !line.trim()) continue;
    const item = line.match(/^\s*\d+\.\s+\*\*(.+?)\*\*\s+——\s+(.+)\s*$/);
    if (!item) continue;
    // 英文描述行 = 条目行之后首个「缩进的非编号」非空行（发行说明三空格缩进惯例）
    let enDesc = "";
    for (let j = i + 1; j < lines.length; j++) {
      const nx = lines[j];
      if (!nx.trim()) continue;
      if (/^\s+\S/.test(nx) && !/^\s*\d+\.\s/.test(nx) && !nx.startsWith(">")) {
        enDesc = nx.trim();
      }
      break;
    }
    const zh = `${zhPrefix}${item[1].trim()} —— ${item[2].trim()}`;
    // 旧格式（≤v0.1.8）英文行自带粗体标题「**Title** — desc」：粗体名直接上提为
    // EN 标题（enTitleOf 对纯中文标题返回空串，走新格式分支会产生「✨ Added  —
    // **粗体**」的字面星号病）；其余残留星号剥除兜底
    const oldBold = enDesc.match(/^\*\*(.+?)\*\*\s+—\s+(.+)$/);
    const cleanEn = enDesc.replace(/\*\*/g, "").trim();
    const en = oldBold
      ? `${enPrefix}${oldBold[1].trim()} — ${oldBold[2].trim()}`
      : enDesc
        ? `${enPrefix}${enTitleOf(item[1].trim())} — ${cleanEn}`
        : zh;
    notes.push({ zh, en });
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
  entries.push({
    version: name,
    date: versionDate(dir, name),
    notes,
    summary: existsSync(notesFile)
      ? parseSummary(readFileSync(notesFile, "utf8"))
      : (EXTRA_SUMMARY[name] ?? null),
  });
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
  .map((e) => {
    const sum = e.summary
      ? `    summary: { zh: ${JSON.stringify(e.summary.zh)}, en: ${JSON.stringify(e.summary.en)} },\n`
      : "";
    return `  {\n    version: ${JSON.stringify(e.version)},\n    date: ${JSON.stringify(e.date)},\n${sum}    notes: [\n${e.notes
      .map((n) => `      { zh: ${JSON.stringify(n.zh)}, en: ${JSON.stringify(n.en)} },`)
      .join("\n")}\n    ],\n  },`;
  })
  .join("\n");

const out = `// ⚠ 生成文件（tools/gen-update-history.mjs 扫描 dist-release/*/release-notes.md
// 重建）——勿手改；发布新版本后重跑生成器并在发布提交中一并入库。
// 设置 → 更新历史 的数据源：版本号 / 发布日期 / 更新内容（notes = { zh, en }
// 双语行，中文随界面语言切换；条目可含（感谢@名字）致谢标注，EN 为
// (Thanks @名字)，由渲染端 splitNoteCredit 拆分后主题色单独标记）。
// summary = 版本简介（发行说明头部「📌 本版简介」块，2026-12-19）：
// 关于浮窗更新区与更新历史页版本块顶部的简短摘要；早期版本无此字段。

export interface UpdateHistoryEntry {
  /** 标签形如 v0.5.0（与发行 tag 一致） */
  version: string;
  /** 发布日期 YYYY-MM-DD（取 latest.json pub_date，早期版本取 git tag 日期） */
  date: string;
  /** 版本简介（双语一行，zh 随界面语言切换；仅 2026-12 起的版本携带） */
  summary?: { zh: string; en: string };
  /** 更新内容（中文行随界面语言切换为英文行；条目可含（感谢@名字）致谢标注） */
  notes: { zh: string; en: string }[];
}

/** 全部已发布版本，新版本在前 */
export const UPDATE_HISTORY: UpdateHistoryEntry[] = [
${body}
];

/** 条目内致谢标注（中文（感谢@名字）/ 英文 (Thanks @名字)）：splitNoteCredit
 *  拆分后由渲染端以主题色单独标记。
 *  ⚠ 本文件由模板字符串发射：正则内的 ASCII 括号必须双写反斜杠（\\( / \\)），
 *  否则模板转义吃掉反斜杠，发射出的正则退化为裸分组（实测踩过） */
export const NOTE_CREDIT_RE =
  /（感谢@([^）]+)）|\\(Thanks @([^)]+)\\)/g;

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

/** 条目拆解为标题行与描述行（2026-12-07 用户需求：标题/描述换行分开、
 *  描述小一号浅色）。zh 分隔 = 「——」，en 分隔 = 「— 」；无分隔符整条
 *  作为标题（描述为空串不渲染） */
export function splitNoteHeadDesc(note: string): { head: string; desc: string } {
  const zh = note.indexOf("——");
  if (zh >= 0) return { head: note.slice(0, zh).trimEnd(), desc: note.slice(zh + 2).trim() };
  const en = note.indexOf("— ");
  if (en >= 0) return { head: note.slice(0, en).trimEnd(), desc: note.slice(en + 1).trim() };
  return { head: note, desc: "" };
}
`;

writeFileSync(join(ROOT, "src", "lib", "updateHistory.ts"), out, "utf8");
console.log(
  `updateHistory.ts: ${entries.length} versions, ${entries.reduce((n, e) => n + e.notes.length, 0)} notes`,
);
