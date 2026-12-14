// 字体族选择器（2026-12-14「直接加载电脑已有字体」；2026-12-15 用户需求
// 「只要展示同时支持中英文的字体」收敛清单）：数据 = DirectWrite 枚举的
// 系统已装字体（api.listSystemFonts，会话级模块缓存——字体是静态安装集），
// 「支持中文的字体」区只列 cjk 命中族（三汉字探针含简体特有字，纯 Latin
// 与纯日韩字体排除），搜索框过滤（display/en 名大小写不敏感），每项以自身
// 字体渲染（选前见实际观感，Word/Files 同款）。预设四档 + 系统默认保留为
// 「常用」快速选择位；触发钮与弹层骨架复用 NpSelect 同款语言（np-select
// 填充钮 + PopoverNext bottom-end 弹层，弹层载体已入强霜家族）。
import { useState } from "react";
import { Button, PopoverNext } from "@blueprintjs/core";
import { Check, ChevronDown } from "lucide-react";

import { api, type SysFont } from "../lib/ipc";
import { FONT_PRESETS, isDefaultFontFace } from "../lib/fonts";
import { t } from "../lib/i18n";
import { ic } from "./AppIcon";

/** 会话级缓存（模块级）：设置页多次开合不打 IPC */
let fontsCache: SysFont[] | null = null;

/** 全量字体单次渲染上限：无筛选时全列表可能 400+ 行，超限截断引导继续输入 */
const FONTS_RENDER_CAP = 200;

export function FontPicker({
  value,
  onChange,
}: {
  value: string;
  onChange(v: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [fonts, setFonts] = useState<SysFont[] | null>(fontsCache);
  const [query, setQuery] = useState("");

  const onOpen = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setQuery("");
    if (fontsCache) {
      setFonts(fontsCache);
      return;
    }
    void api
      .listSystemFonts()
      .then((fs) => {
        fontsCache = fs;
        setFonts(fs);
      })
      .catch(() => setFonts([]));
  };

  const q = query.trim().toLowerCase();
  // 只列支持中文的字体（2026-12-15 用户需求「只要展示同时支持中英文的字体」）：
  // cjk = Rust 端 HasCharacter 三汉字探针（含简体特有字，日韩字体排除）——
  // CJK 字体必然含 Latin，命中即「中英双语」
  const hits = (fonts ?? []).filter(
    (f) =>
      f.cjk &&
      (!q || f.display.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)),
  );
  const current =
    fonts?.find((f) => f.name === value)?.display ??
    (isDefaultFontFace(value) ? t("系统默认") : value);

  const row = (
    key: string,
    label: string,
    val: string,
    family: string | null,
    selected: boolean,
  ) => (
    <button
      key={key}
      type="button"
      className={`np-font-item${selected ? " is-on" : ""}`}
      onClick={() => {
        onOpen(false);
        if (val !== value) onChange(val);
      }}
    >
      <span
        className="np-font-item-face"
        style={family ? { fontFamily: `"${family}", system-ui` } : undefined}
      >
        {label}
      </span>
      {selected && <span className="np-font-item-check">{ic(Check)}</span>}
    </button>
  );

  return (
    <PopoverNext
      isOpen={open}
      onInteraction={onOpen}
      // bottom-end：菜单右缘对齐触发钮右缘（NpSelect 同款，设置浮窗右缘不越界）
      placement="bottom-end"
      arrow={false}
      content={
        <div className="np-fontpick">
          <div className="np-fontpick-search">
            <input
              className="bp6-input"
              type="text"
              value={query}
              placeholder={t("搜索字体…")}
              aria-label={t("搜索字体…")}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onOpen(false);
              }}
            />
          </div>
          <div className="np-fontpick-list">
            {fonts === null ? (
              <div className="np-fontpick-note">{t("正在读取系统字体…")}</div>
            ) : (
              <>
                {!q && (
                  <>
                    <div className="np-fontpick-gtitle">{t("常用")}</div>
                    {FONT_PRESETS.map((p) =>
                      row(
                        p.id,
                        t(p.label),
                        p.family ?? "default",
                        p.family,
                        (p.family ?? "default") === value,
                      ),
                    )}
                    <div className="np-fontpick-gtitle">{t("支持中文的字体")}</div>
                  </>
                )}
                {hits.length === 0 && q ? (
                  <div className="np-fontpick-note">{t("没有匹配的字体")}</div>
                ) : (
                  <>
                    {hits.slice(0, FONTS_RENDER_CAP).map((f) =>
                      row(f.name, f.display, f.name, f.name, f.name === value),
                    )}
                    {hits.length > FONTS_RENDER_CAP && (
                      <div className="np-fontpick-note">
                        {t("仅显示前 {n} 项，请继续输入筛选", { n: FONTS_RENDER_CAP })}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      }
    >
      <Button
        minimal
        size="small"
        className={`np-select${open ? " is-open" : ""}`}
        text={current}
        rightIcon={<span className="np-select-chev">{ic(ChevronDown)}</span>}
      />
    </PopoverNext>
  );
}
