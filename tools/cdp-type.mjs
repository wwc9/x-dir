// CDP 打字助手：Input.dispatchKeyEvent keyDown(text)+keyUp 逐字符（与真实键入
// 同一条输入管线）。用法：node tools/cdp-type.mjs <port> <文本>
const [port, text] = process.argv.slice(2);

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
  let n = 0;
  ws.onopen = () => {
    for (const ch of text ?? "") {
      n += 1;
      ws.send(JSON.stringify({
        id: n,
        method: "Input.dispatchKeyEvent",
        params: { type: "keyDown", key: ch, text: ch, unmodifiedText: ch },
      }));
      n += 1;
      ws.send(JSON.stringify({
        id: n,
        method: "Input.dispatchKeyEvent",
        params: { type: "keyUp", key: ch },
      }));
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
