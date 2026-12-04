// promo 演示树 + 种子配置 bootstrap（promo-video.ps1 的 Build-Demo/种子段 node 移植，
// 2026-12-04）：PS 5.1 无 BOM 写中文文件名会乱码，node 原生 UTF-8 路径根治；
// 纯 node 造合法 PDF（偏移逐段计算，lopdf 可解析）与 xlsx（存储型 ZIP 手写
// 中央目录，预览可渲染）。宿主（promo-video.ps1 / 冒烟 harness）负责 config
// 备份还原——本工具只在空位或 --force 时落 config。
//
// 用法：node tools/promo-demo.mjs [--demo E:\xdir-demo] [--exeDir <调试exe目录>] [--force]
//       [--uiZoom 1.5] [--demoOnly]
//   ① 建 E:\xdir-demo 演示树（合法 PDF×4 / 真实 PNG 副本×6 / 真实 xlsx×3 / 查重对）
//   ② 种 config：settings.json（演示方案 16 内置菜单项/浅色/暂存区复制语义）
//      + workspaces/{演示方案,单窗格}.json（三窗格/单窗格布局）
//   --demoOnly = 只造演示树、不种 config（手动录制用：绝不动真实配置）
//   ⚠ uiZoom 与窗口尺寸必须配套：本机 OS 100% 实测 uiZoom 1.5 的渲染内容约为
//     2385×1632 物理（readme-shots 的 3578 宽截图口径），1440×980 录制窗口装不下
//     → 界面溢出窗框（dpr≈3、gBCR 坐标越界、坐标点击全部落空）。窗口 1440×980
//     的录屏/冒烟用 --uiZoom 1.0（dpr≈2、界面完整落框）。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, copyFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
let demo = "E:\\xdir-demo", exeDir = "", force = false, uiZoom = 1.5, demoOnly = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--demo") demo = argv[++i];
  else if (a === "--exeDir") exeDir = argv[++i];
  else if (a === "--force") force = true;
  else if (a === "--uiZoom") uiZoom = Number(argv[++i]);
  else if (a === "--demoOnly") demoOnly = true;
  else { console.error("未知参数: " + a); process.exit(1); }
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!exeDir) exeDir = resolve(repo, "src-tauri", "target", "debug");

// ── 存储型 ZIP 写入器（xlsx 用；CRC32 + 手写中央目录，条目不压缩）────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStored(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);   // UTF-8 文件名旗标
    lh.writeUInt16LE(0, 8);        // store 不压缩
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(e.data.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, e.data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(e.data.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

// ── 最小合法单页 PDF（与 promo-video.ps1 Make-ValidPdf 同构）────────────
function makePdf(path, line1, line2) {
  const stream = `BT /F1 22 Tf 72 760 Td (${line1}) Tj 0 -34 Td /F1 13 Tf (${line2}) Tj ET`;
  const objs = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
  ];
  const header = "%PDF-1.4\n";
  let body = "";
  const offsets = [];
  let pos = header.length;
  objs.forEach((o, i) => {
    const seg = `${i + 1} 0 obj\n${o}\nendobj\n`;
    offsets.push(pos);
    body += seg;
    pos += seg.length;
  });
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += String(off).padStart(10, "0") + " 00000 n \n";
  const tail = `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${pos}\n%%EOF`;
  writeFileSync(path, header + body + xref + tail, "latin1");
}

// ── 最小 xlsx（双工作表，首行/首列 inlineStr，数值格直写）────────────────
function sheetXml(rows) {
  let sb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
  rows.forEach((row, r) => {
    sb += `<row r="${r + 1}">`;
    row.forEach((cell, c) => {
      const ref = String.fromCharCode(65 + c) + (r + 1);
      if (r === 0 || c === 0) sb += `<c r="${ref}" t="inlineStr"><is><t>${cell}</t></is></c>`;
      else sb += `<c r="${ref}"><v>${cell}</v></c>`;
    });
    sb += "</row>";
  });
  return sb + "</sheetData></worksheet>";
}
function makeXlsx(path, rows) {
  const ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  const wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="费用汇总" sheetId="1" r:id="rId1"/><sheet name="明细示例" sheetId="2" r:id="rId2"/></sheets></workbook>';
  const wbrels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>';
  const emptySheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';
  const zip = zipStored([
    { name: "[Content_Types].xml", data: Buffer.from(ct, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rels, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(wb, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(wbrels, "utf8") },
    { name: "xl/worksheets/sheet1.xml", data: Buffer.from(sheetXml(rows), "utf8") },
    { name: "xl/worksheets/sheet2.xml", data: Buffer.from(emptySheet, "utf8") },
  ]);
  writeFileSync(path, zip);
}

// ── 演示树 ─────────────────────────────────────────────────────────────
function buildDemo() {
  if (existsSync(demo)) {
    for (let i = 0; i < 8 && existsSync(demo); i++) {
      try { rmSync(demo, { recursive: true, force: true }); } catch { }
      if (existsSync(demo)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
    if (existsSync(demo)) throw new Error("演示目录删除失败（仍被占用）: " + demo);
  }
  const pdfDir = resolve(demo, "PDF 报告");
  const imgDir = resolve(demo, "图片素材");
  const xlsDir = resolve(demo, "报表");
  const prjDir = resolve(demo, "项目资料");
  for (const d of [pdfDir, imgDir, xlsDir, resolve(prjDir, "投标文件"), resolve(prjDir, "验收资料")]) {
    mkdirSync(d, { recursive: true });
  }
  makePdf(resolve(pdfDir, "2026年度审计报告.pdf"), "2026 Annual Audit Report", "Demo sample for X-Dir promo - page 1/1");
  makePdf(resolve(pdfDir, "合同扫描件.pdf"), "Contract Scan", "Demo sample for X-Dir promo - page 1/1");
  makePdf(resolve(pdfDir, "内控评价报告.pdf"), "Internal Control Review", "Demo sample for X-Dir promo - page 1/1");
  makePdf(resolve(pdfDir, "子公司财务决算.pdf"), "Subsidiary Final Accounts", "Demo sample for X-Dir promo - page 1/1");
  // 真实 PNG 副本（仓库已发布截图，隐私口径同 readme-shots）
  const shots = resolve(repo, "docs", "screenshots");
  const src = ["main.png", "gsearch.png", "preview.png", "sidebar.png", "layout.png", "context-menu.png"];
  const names = ["封面设计.png", "产品图-01.png", "产品图-02.png", "海报草稿.png", "宣传横幅.png", "图标设计.png"];
  for (let i = 0; i < 6; i++) {
    const from = resolve(shots, src[i]);
    if (!existsSync(from)) throw new Error("截图缺失（先跑 readme-shots.ps1）: " + from);
    copyFileSync(from, resolve(imgDir, names[i]));
  }
  makeXlsx(resolve(xlsDir, "1月销售明细.xlsx"), [
    ["部门", "一月销售额", "同比"], ["研发部", "128400", "+12%"], ["市场部", "86200", "+8%"], ["财务部", "52300", "+3%"],
  ]);
  makeXlsx(resolve(xlsDir, "2月销售明细.xlsx"), [
    ["部门", "二月销售额", "同比"], ["研发部", "132100", "+15%"], ["市场部", "91400", "+9%"], ["财务部", "49800", "+2%"],
  ]);
  makeXlsx(resolve(xlsDir, "演示表格.xlsx"), [
    ["部门", "一季度", "二季度", "三季度", "四季度", "全年合计"],
    ["研发部", "128400", "132100", "145200", "150800", "556500"],
    ["市场部", "86200", "91400", "88700", "95300", "361600"],
    ["财务部", "52300", "49800", "54100", "55600", "211800"],
    ["人事部", "41200", "43600", "42900", "44700", "172400"],
    ["行政部", "38900", "40200", "39500", "41800", "160400"],
  ]);
  // 查重对：同字节 docx×2 + 大 zip + 长文本
  const dup = Buffer.alloc(1843 * 1024);
  Buffer.from(Math.random().toString()).copy(dup); // 种子随意，重点是两份同字节
  writeFileSync(resolve(prjDir, "投标文件", "商务标.docx"), dup);
  writeFileSync(resolve(prjDir, "验收资料", "商务标.docx"), dup);
  writeFileSync(resolve(prjDir, "验收资料", "竣工图纸.zip"), Buffer.alloc(4096 * 1024));
  writeFileSync(resolve(prjDir, "验收资料", "会议纪要.txt"), ("行\n".repeat(512)), "utf8");
  console.log("demo tree ready: " + demo);
}

// ── 种子配置（镜像 promo-video.ps1 种子段；调用方负责备份还原）──────────
function seedConfig() {
  const cfgDir = resolve(exeDir, "config");
  if (!force && existsSync(resolve(cfgDir, "settings.json"))) {
    throw new Error("config 已存在（先备份或带 --force）: " + cfgDir);
  }
  const seedEntries = ["open", "preview", "cut", "copy", "paste", "copyPath", "copyName", "delete", "rename",
    "shelfAdd", "pdfWatermark", "imgMontage", "xlsxMerge", "batchRename", "findDuplicates", "dirSizes"]
    .map((id) => ({ id: "builtin:" + id, kind: "builtin", area: "sel", cond: { exts: "", maxCount: 0, minCount: 1, target: "all" } }));
  mkdirSync(resolve(cfgDir, "workspaces"), { recursive: true });
  const settings = {
    menuEntries: seedEntries,
    activeScheme: "演示方案",
    welcomeSeen: true,
    confirmClosePane: false,
    uiZoom,
    theme: "light",
    stagingMode: "copy",
  };
  writeFileSync(resolve(cfgDir, "settings.json"), JSON.stringify(settings), "utf8");
  const tree3 = {
    type: "split", id: "s0", dir: "vertical", ratio: 0.34, sizes: [1, 2], children: [
      { type: "pane", id: "pp1", activeTab: 0, tabs: [{ id: "tt1", path: resolve(demo, "PDF 报告") }] },
      { type: "split", id: "s1", dir: "horizontal", ratio: 0.5, children: [
        { type: "pane", id: "pp2", activeTab: 0, tabs: [{ id: "tt2", path: resolve(demo, "图片素材") }] },
        { type: "pane", id: "pp3", activeTab: 0, tabs: [{ id: "tt3", path: resolve(demo, "报表") }] },
      ] },
    ],
  };
  writeFileSync(resolve(cfgDir, "workspaces", "演示方案.json"),
    JSON.stringify({ name: "演示方案", tree: tree3 }), "utf8");
  const tree1 = { type: "pane", id: "sp1", activeTab: 0, tabs: [{ id: "st1", path: resolve(demo, "报表") }] };
  writeFileSync(resolve(cfgDir, "workspaces", "单窗格.json"),
    JSON.stringify({ name: "单窗格", tree: tree1 }), "utf8");
  console.log("config seeded: " + cfgDir);
}

buildDemo();
if (!demoOnly) seedConfig();
