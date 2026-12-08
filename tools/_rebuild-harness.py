# 重建 reorder-harness.html：编译真引擎 + 注入指定驱动脚本
# 用法：python tools/_rebuild-harness.py [driver.js]（缺省 tools/_driver3.js）
# 运行：引擎几何回归试验台——必须从工作区根起静态服务
# （python -m http.server 8901）后访问 /tools/reorder-harness.html，
# 页面以 /src/index.css 根绝对路径取真站点样式；驱动结果写在 #out。
# 驱动可用 CDP 读取：node tools/cdp-eval.mjs <port> -c "document.getElementById('out').textContent" reorder-harness
import io
import subprocess
import sys

driver_path = sys.argv[1] if len(sys.argv) > 1 else "tools/_driver3.js"

# 1) 引擎 TS → JS（去掉 react-dom 依赖，flushSync 由页面全局供给；挂到 globalThis）
src = io.open("src/lib/reorderAnim.ts", encoding="utf-8").read()
src = src.replace('import { flushSync } from "react-dom";', "")
src += "\nglobalThis.startReorder = startReorder;\n"
io.open("tools/_engine.ts", "w", encoding="utf-8", newline="").write(src)
r = subprocess.run(
    "npx esbuild tools/_engine.ts --format=iife --target=es2022", shell=True,
    capture_output=True, text=True,
)
assert r.returncode == 0, r.stderr

# 2) 拼装页面：head/DOM 保留，引擎块与驱动块替换
html = io.open("tools/reorder-harness.html", encoding="utf-8").read()
first = html.index("<script>")
end = html.index("</script>", first) + len("</script>")
engine_block = "<script>window.flushSync = (fn) => fn();\n" + r.stdout + "</script>"
html = html[:first] + engine_block + html[end:]

driver = io.open(driver_path, encoding="utf-8").read()
idx = html.rindex("<script>")
html = (
    html[:idx]
    + "<script>\n(async () => {\n" + driver
    + "\n})().catch(e => { document.getElementById(\"out\").textContent = \"DRIVER ERROR: \" + (e && e.stack); });\n</script>\n</body>"
)
io.open("tools/reorder-harness.html", "w", encoding="utf-8", newline="").write(html)
print("harness rebuilt with", driver_path, "engine bytes:", len(r.stdout))
