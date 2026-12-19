// lib/path.ts 纯函数回归测试：Windows 路径拆拼/命名合法性（与 Rust fs/path.rs 行为对齐）
import { describe, expect, it } from "vitest";

import {
  driveRootOf,
  fileNameOf,
  isValidName,
  joinPath,
  normKey,
  parentPath ,
  relativeTo,
  samePathList,
  smartArchiveStem,
  stemOf,
  toExtendedLength,
  toBackSlash,
  toForwardSlash,
  toQuoted,
} from "../path";

describe("fileNameOf", () => {
  it("普通路径取末段", () => {
    expect(fileNameOf("E:\\a\\b\\file.txt")).toBe("file.txt");
  });
  it("尾部反斜杠先裁剪再取末段", () => {
    expect(fileNameOf("E:\\a\\b\\dir\\")).toBe("dir");
  });
  it("多个尾反斜杠同样裁剪", () => {
    expect(fileNameOf("E:\\a\\\\")).toBe("a");
  });
  it("无分隔符的裸名原样返回", () => {
    expect(fileNameOf("file.txt")).toBe("file.txt");
  });
  it("盘符根返回盘符根本身", () => {
    expect(fileNameOf("E:\\")).toBe("E:");
    expect(fileNameOf("E:\\\\")).toBe("E:");
  });
});

describe("parentPath", () => {
  it("深层路径返回父目录", () => {
    expect(parentPath("E:\\a\\b\\c")).toBe("E:\\a\\b");
  });
  it("一级目录返回盘符根", () => {
    expect(parentPath("E:\\a")).toBe("E:\\");
  });
  it("盘符根返回 null", () => {
    expect(parentPath("C:\\")).toBeNull();
    expect(parentPath("C:\\\\")).toBeNull();
  });
  it("无分隔符返回 null", () => {
    expect(parentPath("file.txt")).toBeNull();
  });
  it("尾反斜杠不影响结果", () => {
    expect(parentPath("E:\\a\\b\\")).toBe("E:\\a");
  });
  it("UNC 共享根返回 null（\\server 不是可列目录的路径，2026-11-19 回归）", () => {
    expect(parentPath("\\\\srv\\share")).toBeNull();
    expect(parentPath("\\\\srv\\share\\")).toBeNull(); // 尾反斜杠先裁剪
    expect(parentPath("\\\\server-noshare")).toBeNull();
  });
  it("UNC 子路径回溯到共享根为止", () => {
    expect(parentPath("\\\\srv\\share\\sub")).toBe("\\\\srv\\share");
    expect(parentPath("\\\\srv\\share\\sub\\deeper")).toBe("\\\\srv\\share\\sub");
  });
});

describe("isValidName", () => {
  it("合法名通过", () => {
    expect(isValidName("报告 2026.pdf")).toBe(true);
  });
  it("点开头文件（.gitignore）合法", () => {
    expect(isValidName(".gitignore")).toBe(true);
  });
  it("空名拒绝", () => {
    expect(isValidName("")).toBe(false);
  });
  it("超长名（>255）拒绝", () => {
    expect(isValidName("a".repeat(256))).toBe(false);
    expect(isValidName("a".repeat(255))).toBe(true);
  });
  it("非法字符逐个拒绝", () => {
    for (const ch of ['<', '>', ':', '"', '/', '\\', '|', '?', '*']) {
      expect(isValidName(`a${ch}b`)).toBe(false);
    }
  });
  it("控制字符拒绝", () => {
    expect(isValidName("a\u0007b")).toBe(false);
  });
  it("尾点/尾空格拒绝", () => {
    expect(isValidName("name.")).toBe(false);
    expect(isValidName("name ")).toBe(false);
  });
  it("Windows 保留设备名拒绝（大小写不敏感）", () => {
    for (const n of ["con", "PRN", "aux", "nul", "com1", "COM9", "lpt4"]) {
      expect(isValidName(n)).toBe(false);
      expect(isValidName(`${n}.txt`)).toBe(false);
    }
  });
  it("保留名作为子串不算保留", () => {
    expect(isValidName("console.log")).toBe(true);
    expect(isValidName("com10")).toBe(true);
  });
});

describe("driveRootOf", () => {
  it("深层路径返回大写盘根", () => {
    expect(driveRootOf("e:\\a\\b")).toBe("E:\\");
    expect(driveRootOf("C:\\x")).toBe("C:\\");
  });
  it("无法识别返回 null", () => {
    expect(driveRootOf("relative\\path")).toBeNull();
    expect(driveRootOf("")).toBeNull();
  });
});

describe("joinPath", () => {
  it("普通目录以反斜杠拼接", () => {
    expect(joinPath("E:\\a", "b.txt")).toBe("E:\\a\\b.txt");
  });
  it("盘符根目录（已带尾反斜杠）不重复加", () => {
    expect(joinPath("E:\\", "b.txt")).toBe("E:\\b.txt");
  });
});

// ── samePathList（剪贴板粘贴校验，2026-11-06）──
describe("samePathList", () => {
  it("同集合（顺序无关/大小写不敏感/尾反斜杠）判等", () => {
    expect(samePathList(["C:\\a.txt", "D:\\B"], ["d:\\b\\", "c:\\A.TXT"])).toBe(true);
    expect(samePathList(["C:\\a.txt"], ["C:\\a.txt"])).toBe(true);
  });
  it("不同集合 / 长度不同判不等", () => {
    expect(samePathList(["C:\\a.txt"], ["C:\\b.txt"])).toBe(false);
    expect(samePathList(["C:\\a.txt"], ["C:\\a.txt", "C:\\b.txt"])).toBe(false);
    expect(samePathList([], [])).toBe(true);
  });
});

describe("smartArchiveStem（压缩包智能默认名干，2026-11-08）", () => {
  it("单对象 = 对象名（文件去扩展名、文件夹全名）", () => {
    expect(smartArchiveStem([{ name: "报告.docx", isDir: false }], "工作")).toBe("报告");
    expect(smartArchiveStem([{ name: "数据.csv.gz", isDir: false }], "工作")).toBe("数据.csv");
    expect(smartArchiveStem([{ name: "README", isDir: false }], "工作")).toBe("README"); // 无扩展名
    expect(smartArchiveStem([{ name: "项目", isDir: true }], "工作")).toBe("项目");
  });
  it("多对象 = 所在目录名", () => {
    const items = [
      { name: "a.txt", isDir: false },
      { name: "b.png", isDir: false },
    ];
    expect(smartArchiveStem(items, "工作")).toBe("工作");
    expect(smartArchiveStem([...items, { name: "子夹", isDir: true }], "工作")).toBe("工作");
  });
  it("目录名不可用回退归档", () => {
    expect(smartArchiveStem([{ name: "a.txt", isDir: false }, { name: "b.txt", isDir: false }], "D:")).toBe("归档"); // 盘根
    expect(smartArchiveStem([{ name: "a.txt", isDir: false }, { name: "b.txt", isDir: false }], null)).toBe("归档");
  });
  it("空清单走目录名/归档分支", () => {
    expect(smartArchiveStem([], "工作")).toBe("工作");
  });
});

// ── 复制路径变体（2026-11-09「复制路径变体」，路径纯函数行为锁定）──
describe("toForwardSlash / toQuoted", () => {
  it("反斜杠全量转正斜杠", () => {
    expect(toForwardSlash("E:\\a\\b\\c.txt")).toBe("E:/a/b/c.txt");
    expect(toForwardSlash("C:\\")).toBe("C:/");
  });
  it("双引号包裹", () => {
    expect(toQuoted("E:\\a b\\c.txt")).toBe('"E:\\a b\\c.txt"');
  });
});

describe("toBackSlash（导航入口归一，2026-12-19 文件图标空白根因修复）", () => {
  it("正斜杠全量转反斜杠", () => {
    expect(toBackSlash("E:/a/b/c.txt")).toBe("E:\\a\\b\\c.txt");
    expect(toBackSlash("E:/")).toBe("E:\\");
  });
  it("UNC 双斜杠开头归一为 \\\\ 开头", () => {
    expect(toBackSlash("//srv/share/a.txt")).toBe("\\\\srv\\share\\a.txt");
  });
  it("已是反斜杠与 shell 命名空间哨兵原样通过", () => {
    expect(toBackSlash("E:\\a\\b")).toBe("E:\\a\\b");
    expect(toBackSlash("::{RecycleBin}")).toBe("::{RecycleBin}");
  });
});

describe("toExtendedLength", () => {
  it("本地盘加 \\\\?\\ 前缀", () => {
    expect(toExtendedLength("E:\\a.txt")).toBe("\\\\?\\E:\\a.txt");
  });
  it("UNC 路径走 \\\\?\\UNC\\ 前缀", () => {
    expect(toExtendedLength("\\\\srv\\share\\a.txt")).toBe(
      "\\\\?\\UNC\\srv\\share\\a.txt",
    );
  });
  it("已带前缀幂等", () => {
    const p = "\\\\?\\E:\\a.txt";
    expect(toExtendedLength(p)).toBe(p);
  });
});

describe("relativeTo", () => {
  it("子路径取相对（保持原大小写）", () => {
    expect(relativeTo("E:\\Docs\\a\\b.txt", "E:\\Docs")).toBe("a\\b.txt");
    expect(relativeTo("E:\\DOCS\\x.txt", "E:\\docs")).toBe("x.txt"); // 大小写不敏感比对
  });
  it("尾部斜杠的 base 也可命中", () => {
    expect(relativeTo("E:\\Docs\\a.txt", "E:\\Docs\\")).toBe("a.txt");
  });
  it("非子路径/空 base 返回 null", () => {
    expect(relativeTo("E:\\Other\\a.txt", "E:\\Docs")).toBeNull();
    expect(relativeTo("E:\\Docs\\a.txt", "")).toBeNull();
  });
});

describe("stemOf", () => {
  it("去最后一个扩展名", () => {
    expect(stemOf("archive.tar.gz")).toBe("archive.tar");
    expect(stemOf("readme.txt")).toBe("readme");
  });
  it("隐藏文件/无扩展名主干 = 全名", () => {
    expect(stemOf(".gitignore")).toBe(".gitignore");
    expect(stemOf("Makefile")).toBe("Makefile");
  });
});

describe("normKey（路径键归一，缓存键与 Rust norm_key 同语义）", () => {
  it("尾反斜杠归一 + 大小写折叠", () => {
    expect(normKey("E:\\Data\\A\\")).toBe("e:\\data\\a");
    expect(normKey("E:\\DATA")).toBe("e:\\data");
    expect(normKey("e:\\data")).toBe(normKey("E:\\Data\\"));
  });
});
