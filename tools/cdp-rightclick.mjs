// CDP 右键助手：Input.dispatchMouseEvent 发真实（trusted）右键按下/抬起，
// Chromium 在右键抬起后自动派发 contextmenu。用法：
//   node tools/cdp-rightclick.mjs <port> <x> <y>
const [port, xs, ys] = process.argv.slice(2);
const x = Number(xs);
const y = Number(ys);

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === "page" && t.title === "X-Dir")
  ?? list.find((t) => t.type === "page");
if (!page?.webSocketDebuggerUrl) {
  console.error("no page target");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("cdp timeout 15s")), 15000);
  const seq = [
    { type: "mouseMoved", x, y },
    { type: "mousePressed", x, y, button: "right", clickCount: 1 },
    { type: "mouseReleased", x, y, button: "right", clickCount: 1 },
  ];
  let n = 0;
  ws.onopen = () => {
    for (const s of seq) {
      n += 1;
      ws.send(JSON.stringify({ id: n, method: "Input.dispatchMouseEvent", params: s }));
    }
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && (msg.result || msg.error)) {
      if (msg.error) { clearTimeout(timer); reject(new Error(JSON.stringify(msg.error))); }
      if (msg.id === n) { clearTimeout(timer); resolve("ok"); }
    }
  };
  ws.onerror = () => { clearTimeout(timer); reject(new Error("ws error")); };
});
ws.close();
console.log(result);
