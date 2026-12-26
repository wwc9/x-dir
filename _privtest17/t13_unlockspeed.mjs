// 复测 13：删除占用文件 → 解锁弹窗占用者上屏耗时（渐进式验证）
import { mainTarget, connect, waitReady, sleep, key, combo, clickRow } from "./lib.mjs";
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const log = (...a) => console.log(...a);
const assert = (name, ok, detail = "") => {
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  | " + detail : ""}`);
  if (!ok) process.exitCode = 1;
};
const DATA = "C:\\Users\\PRIME\\AppData\\Local\\Temp\\xdir-pvt17\\data";
const SRC = DATA + "\\mvsrc";
const NAME = "locked_占用删除验证.txt";
const goto = (p) => execFileSync("E:\\Code\\AIProject\\x-dir\\src-tauri\\target\\debug\\x-dir.exe", [p], { stdio: "ignore" });

// 锁（独占 120s）
// 先建文件再上锁（独占 120s）
execFileSync("powershell", ["-NoProfile", "-Command",
  `Set-Content -LiteralPath '${SRC}\\${NAME}' -Value 'occupied delete test'`], { timeout: 20000 });
const holder = spawn("powershell", ["-NoProfile", "-Command",
  `$f=[IO.File]::Open('${SRC}\\${NAME}','Open','Read','None'); Start-Sleep -Seconds 120; $f.Close()`],
  { stdio: "ignore" });
let locked = false;
for (let i = 0; i < 40 && !locked; i++) {
  await sleep(400);
  locked = execFileSync("powershell", ["-NoProfile", "-Command",
    `if (-not (Test-Path -LiteralPath '${SRC}\\${NAME}')) { 'MISSING' } else { try { $f=[IO.File]::Open('${SRC}\\${NAME}','Open','Read','None'); $f.Close(); 'NO' } catch { 'YES' } }`],
    { encoding: "utf8" }).trim() === "YES";
}
assert("占用锁生效", locked);

const M = await connect(await mainTarget());
await waitReady(M);
goto(SRC); await sleep(900);
await key(M, "Home"); await sleep(250);
if (!(await clickRow(M, SRC + "\\" + NAME))) { log("FAIL 行不可见"); process.exit(1); }
// Shift+Delete = 永久删除（跳过回收站，失败路径直达占用弹窗；若设置有确认框按住回车确认）
const t0 = Date.now();
await combo(M, "Delete", { shift: true });
await sleep(300);
// 删除确认框（如有）回车
await M.ev(`(() => {
  const btns = Array.from(document.querySelectorAll(".bp6-overlay button")).filter(b => b.offsetParent && /删除|确定/.test(b.textContent));
  btns[0]?.click(); return btns.length;
})()`);
// 逐 100ms 采样：解锁弹窗出现 → 占用者上屏
let tDialog = 0, tLocker = 0, rowText = "";
const seen = new Set();
for (let i = 0; i < 200; i++) {
  await sleep(100);
  const s = await M.ev(`(() => {
    const dlg = Array.from(document.querySelectorAll(".bp6-overlay, [class*=dialog]")).find(o => o.offsetParent && (o.textContent || "").includes("占用"));
    if (!dlg) return null;
    const rows = Array.from(dlg.querySelectorAll("div")).map(d => d.textContent || "").filter(tx => tx.includes(".txt"));
    const hasSearching = (dlg.textContent || "").includes("正在查找占用进程");
    const lockerIn = rows.some(tx => /powershell/i.test(tx));
    return JSON.stringify({ hasSearching, lockerIn, row: rows[0]?.slice(0, 90) ?? "" });
  })()`);
  if (s && !tDialog) { tDialog = Date.now() - t0; }
  const parsed = s ? JSON.parse(s) : null;
  if (parsed) seen.add(parsed.row + (parsed.hasSearching ? " [查找中]" : ""));
  if (parsed?.lockerIn && !tLocker) {
    tLocker = Date.now() - t0;
    rowText = parsed.row;
    break;
  }
  if (i % 20 === 19) log(`  t=${((i + 1) * 100) / 1000 | 0}s 采样: ${JSON.stringify([...seen])}`);
}
assert("解锁弹窗出现", tDialog > 0, `t=${tDialog}ms`);
assert("占用者上屏（powershell.exe）", tLocker > 0, `t=${tLocker}ms（弹窗开→上屏 ${tLocker - tDialog}ms）`);
log(`  行: ${rowText}`);
log(`耗时账：删除触发 → 弹窗 ${tDialog}ms → 占用者可见 ${tLocker}ms`);
// 清场：Esc 关弹窗；解锁并删掉测试文件（结束锁进程）
await key(M, "Escape");
holder.kill();
execFileSync("powershell", ["-NoProfile", "-Command",
  `Remove-Item -LiteralPath '${SRC}\\${NAME}' -Force -ErrorAction SilentlyContinue`], { encoding: "utf8" });
log("── 复测 13 完成 ──");
M.ws.close();
process.exit(process.exitCode ?? 0);
