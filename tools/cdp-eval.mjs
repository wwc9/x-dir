// CDP evaluate 助手（readme-shots.ps1 配套）：--remote-debugging-port 起来后，
// 对主窗（index.html target）执行一段 JS 并回传结果值。
// 用法：node tools/cdp-eval.mjs <port> <js 表达式文件路径 | -c "表达式"> [目标窗口标题] [同标题序号]
//   [目标窗口标题] 可选：传了就按标题（先全等后包含）选 page target——
//   用于截图覆盖窗（「X-Dir 截图」）/剪贴板浮窗（「X-Dir 剪贴板」）等伴生页；
//   传 "*" = 不过滤，遍历全部 page target（配合 [同标题序号] 全池轮询）。
//   [同标题序号] 可选：「X-Dir 截图」有多个同标题 target（覆盖窗 + 预热伴生
//   窗），按 /json/list 顺序取第 N 个（缺省 0）；配合外层逐序号轮询，命中
//   带工具栏的覆盖窗页为止。
//   不传标题 = 主窗（标题恰为 X-Dir），行为与旧版完全一致。
// 输出：JSON 结果字符串（stdout）；失败退出码 1 并输出错误到 stderr
import { readFileSync } from "node:fs";

const port = process.argv[2];
const arg = process.argv[3];
if (!port || !arg) {
  console.error("usage: node cdp-eval.mjs <port> <-c expr | file> [targetTitle] [sameTitleIdx]");
  process.exit(1);
}
const expr = arg === "-c" ? process.argv[4] : readFileSync(arg, "utf8");
const targetTitle = process.argv[5] || "";
const sameIdx = parseInt(process.argv[6] ?? "0", 10) || 0;

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
// 主窗 target = 标题恰为 X-Dir（剪贴板/截图浮窗带后缀；主窗 URL 是
// http://localhost:1420/ 不带 index.html，按 URL 过滤会落空）
const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
const pool = targetTitle === "*"
  ? pages
  : targetTitle
    ? pages.filter((t) => t.title === targetTitle || t.title.includes(targetTitle))
    : pages.filter((t) => t.title === "X-Dir");
const page = pool[sameIdx]
  ?? (targetTitle ? null : (pages.find((t) => t.type === "page") ?? null));
if (!page?.webSocketDebuggerUrl) {
  console.error("no page target: " + JSON.stringify(list.map((t) => t.url)));
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("cdp timeout 15s")), 15000);
  ws.onopen = () => {
    ws.send(JSON.stringify({
      id: 1,
      method: "Runtime.evaluate",
      params: { expression: expr, awaitPromise: true, returnByValue: true },
    }));
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) {
      clearTimeout(timer);
      if (msg.error) reject(new Error(msg.error.message));
      else if (msg.result?.exceptionDetails) {
        reject(new Error(msg.result.exceptionDetails.exception?.description ?? "page exception"));
      } else resolve(msg.result?.result?.value);
    }
  };
  ws.onerror = () => { clearTimeout(timer); reject(new Error("ws error")); };
});
ws.close();
console.log(typeof result === "undefined" ? "undefined" : JSON.stringify(result));
