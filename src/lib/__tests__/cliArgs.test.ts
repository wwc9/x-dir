// CLI 示例工具（cliArgs.ts）：cliExampleArgs 剥可执行名前缀 + {dir} 占位替换——
// 设置页「复制完整命令」需拼出按当前程序目录生成的可直跑命令。
import { describe, expect, it } from "vitest";

import { cliExampleArgs } from "../cliArgs";

describe("cliExampleArgs（示例 → 实参串）", () => {
  it("剥掉 X-Dir.exe 前缀，保留实参", () => {
    expect(cliExampleArgs('X-Dir.exe --get-selection --json', "E:\\x")).toBe("--get-selection --json");
  });

  it("{dir} 占位替换为程序目录", () => {
    expect(cliExampleArgs('X-Dir.exe --goto "{dir}\\config"', "E:\\x-dir\\debug")).toBe(
      '--goto "E:\\x-dir\\debug\\config"',
    );
    expect(cliExampleArgs('X-Dir.exe "{dir}"', "E:\\x")).toBe('"E:\\x"');
  });

  it("目录未就绪时保留 {dir} 原样", () => {
    expect(cliExampleArgs('X-Dir.exe --goto "{dir}\\config"')).toBe('--goto "{dir}\\config"');
  });

  it("大小写不敏感", () => {
    expect(cliExampleArgs("x-dir.exe --get-cwd", "E:\\x")).toBe("--get-cwd");
  });

  it("无前缀原样返回", () => {
    expect(cliExampleArgs("--check-updates", "E:\\x")).toBe("--check-updates");
    expect(cliExampleArgs("", "E:\\x")).toBe("");
  });
});
