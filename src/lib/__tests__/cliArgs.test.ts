// CLI 示例工具（cliArgs.ts）：cliExampleArgs 剥可执行名前缀——设置页「运行」
// 需要把文档示例换成当前真实 exe 路径，只保留实参部分。
import { describe, expect, it } from "vitest";

import { cliExampleArgs } from "../cliArgs";

describe("cliExampleArgs（示例 → 实参串）", () => {
  it("剥掉 X-Dir.exe 前缀，保留实参", () => {
    expect(cliExampleArgs('X-Dir.exe "C:\\Photos" "D:\\Docs"')).toBe('"C:\\Photos" "D:\\Docs"');
    expect(cliExampleArgs("X-Dir.exe --get-selection --json")).toBe("--get-selection --json");
  });

  it("容忍引号包裹的可执行名", () => {
    expect(cliExampleArgs('"X-Dir.exe" --version')).toBe("--version");
  });

  it("大小写不敏感", () => {
    expect(cliExampleArgs("x-dir.exe --get-cwd")).toBe("--get-cwd");
  });

  it("无前缀原样返回", () => {
    expect(cliExampleArgs("--check-updates")).toBe("--check-updates");
    expect(cliExampleArgs("")).toBe("");
  });
});
