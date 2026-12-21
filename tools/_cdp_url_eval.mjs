// 按 URL 子串选 target 的 CDP evaluate（cdp-eval 的 URL 过滤变体，诊断用）
// 用法：node tools/_cdp_url_eval.mjs <port> <url子串> <js文件路径>
import { readFileSync } from "node:fs";

const [port, urlPart, file] = process.argv.slice(2);
const expr = readFileSync(file, "utf8");
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
const pool = urlPart === "*" ? pages : pages.filter((t) => t.url.includes(urlPart));
if (!pool.length) {
  console.error("no target; all: " + JSON.stringify(pages.map((t) => t.url)));
  process.exit(1);
}
const page = pool[0];
const ws = new WebSocket(page.webSocketDebuggerUrl);
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("cdp timeout 15s")), 15000);
  ws.onopen = () =>
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id === 1) {
      clearTimeout(timer);
      if (msg.error) reject(new Error(msg.error.message));
      else if (msg.result?.exceptionDetails)
        reject(new Error(msg.result.exceptionDetails.exception?.description ?? "page exception"));
      else resolve(msg.result?.result?.value);
    }
  };
  ws.onerror = () => reject(new Error("ws error"));
});
console.log(typeof result === "string" ? result : JSON.stringify(result));
process.exit(0);
