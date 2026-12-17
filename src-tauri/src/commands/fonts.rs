//! 系统字体清单枚举（2026-12-14 字体族设置增强「直接加载电脑已有字体」；
//! 2026-12-15 用户需求「只要展示同时支持中英文的字体」加 cjk 判定）：
//! DirectWrite 系统字体集合全量家族名——比注册表 Fonts 键口径全（含每用户
//! 安装与 Store 分发字体），且自带本地化家族名（中文界面直接显示「微软雅黑」
//! 而非 "Microsoft YaHei"）。每族两名字：name = CSS font-family 直用（en 名
//! 优先，跨 UI 语言稳定），display = 展示名（zh 名优先）。cjk = 是否支持
//! 中文（HasCharacter 三探针，前端据此只列中英双语字体）。同 crate 加
//! feature 零新增依赖。

use serde::Serialize;
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FACTORY_TYPE_SHARED, DWriteCreateFactory, IDWriteFactory, IDWriteFontFamily,
    IDWriteLocalizedStrings,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SysFont {
    /// CSS font-family 直用家族名（en 名优先）
    pub name: String,
    /// 界面展示名（zh 本地化名优先）
    pub display: String,
    /// 是否支持中文（覆盖 CJK 汉字字形；2026-12-15 字体清单筛选依据）
    pub cjk: bool,
}

/// 本地化名择优（纯函数配测试）：locale 前缀命中 primary 优先、其次
/// secondary、再退首项；空表 = None。locale 形如 "zh-CN"/"en-us"，大小写
/// 不敏感按前缀匹配（zh 前缀同时命中 zh-Hans/zh-Hant 系）
fn prefer_name(pairs: &[(String, String)], primary: &str, secondary: &str) -> Option<String> {
    let pick = |prefix: &str| {
        pairs
            .iter()
            .find(|(l, _)| l.to_ascii_lowercase().starts_with(prefix))
            .map(|(_, n)| n.clone())
    };
    pick(primary)
        .or_else(|| pick(secondary))
        .or_else(|| pairs.first().map(|(_, n)| n.clone()))
}

/// 中文支持判定（纯函数配测试）：探针字全部命中才算支持。三字刻意覆盖
/// 「基本 CJK 共有字 + 简体特有字」两层——U+4E00(一) 几乎所有日韩字体都有
/// （JIS/KS 汉字与中文常用字高度重叠），仅此一字会把日文字体误判为支持
/// 中文（缺简体码位如 龙/图，选上后大量简体字回落兜底字体，观感混杂）；
/// 加 U+9F99(龙)/U+56FE(图) 两个 GB2312 一级简体字即可排除日韩系
fn supports_cjk(has_char: impl Fn(u32) -> bool) -> bool {
    [0x4E00, 0x9F99, 0x56FE].iter().all(|&ch| has_char(ch))
}

fn family_names(family: &IDWriteFontFamily) -> Result<Vec<(String, String)>, String> {
    unsafe {
        let names: IDWriteLocalizedStrings = family.GetFamilyNames().map_err(|e| e.to_string())?;
        let n = names.GetCount();
        let mut pairs = Vec::with_capacity(n as usize);
        for i in 0..n {
            // windows 0.62 原始出参风格：先取长度（不含终止符），再写 len+1 缓冲
            let llen = names.GetLocaleNameLength(i).map_err(|e| e.to_string())? as usize;
            let mut lbuf = vec![0u16; llen + 1];
            names
                .GetLocaleName(i, &mut lbuf)
                .map_err(|e| e.to_string())?;
            let flen = names.GetStringLength(i).map_err(|e| e.to_string())? as usize;
            let mut fbuf = vec![0u16; flen + 1];
            names.GetString(i, &mut fbuf).map_err(|e| e.to_string())?;
            pairs.push((
                String::from_utf16_lossy(&lbuf[..llen]),
                String::from_utf16_lossy(&fbuf[..flen]),
            ));
        }
        Ok(pairs)
    }
}

/// 族代表字面（index 0 = 常规 weight）的中文支持：IDWriteFont::HasCharacter
/// 按 cmap 查询，无字形即 false。族内各 weight 的字符覆盖一致（同族共享
/// cmap 语义），代表面判定即族判定
fn family_cjk(family: &IDWriteFontFamily) -> bool {
    unsafe {
        let Ok(font) = family.GetFont(0) else {
            return false;
        };
        supports_cjk(|ch| matches!(font.HasCharacter(ch), Ok(b) if b.as_bool()))
    }
}

/// 全量系统字体（DirectWrite 共享工厂，线程安全免 COM 初始化）。枚举失败
/// 的单个家族静默跳过（坏字体不拖垮整表）；按展示名排序（大小写不敏感）
pub fn system_fonts() -> Result<Vec<SysFont>, String> {
    unsafe {
        let factory: IDWriteFactory =
            DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).map_err(|e| e.to_string())?;
        let mut coll: Option<windows::Win32::Graphics::DirectWrite::IDWriteFontCollection> = None;
        factory
            .GetSystemFontCollection(&mut coll, false)
            .map_err(|e| e.to_string())?;
        let coll = coll.ok_or_else(|| "GetSystemFontCollection returned null".to_string())?;
        let count = coll.GetFontFamilyCount();
        let mut out = Vec::with_capacity(count as usize);
        for i in 0..count {
            let Ok(family) = coll.GetFontFamily(i) else {
                continue;
            };
            let Ok(pairs) = family_names(&family) else {
                continue;
            };
            let Some(display) = prefer_name(&pairs, "zh", "en") else {
                continue;
            };
            let name = prefer_name(&pairs, "en", "zh").unwrap_or_else(|| display.clone());
            let cjk = family_cjk(&family);
            out.push(SysFont { name, display, cjk });
        }
        out.sort_by_key(|f| f.display.to_lowercase());
        Ok(out)
    }
}

/// async + spawn_blocking（2026-12-17 私测6 实测：sync 命令跑在主线程，第二次
/// 枚举把事件循环卡死后**全部 IPC 永久挂起**（save_settings/list_dir 一并停摆，
/// 页面侧无从感知）——DirectWrite 全量枚举 + 逐族 HasCharacter 探针耗时不可控，
/// 与 save_settings/cliphist_save_size 同约定移出主线程）
#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<SysFont>, String> {
    tauri::async_runtime::spawn_blocking(system_fonts)
        .await
        .map_err(|e| format!("字体枚举线程失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(l, n)| (l.to_string(), n.to_string()))
            .collect()
    }

    #[test]
    fn prefer_name_zh_first() {
        let p = pairs(&[("en-us", "Microsoft YaHei"), ("zh-cn", "微软雅黑")]);
        assert_eq!(prefer_name(&p, "zh", "en"), Some("微软雅黑".to_string()));
        // 反序同结果（择优按 locale 不按序）
        let p2 = pairs(&[("zh-cn", "微软雅黑"), ("en-us", "Microsoft YaHei")]);
        assert_eq!(prefer_name(&p2, "zh", "en"), Some("微软雅黑".to_string()));
    }

    #[test]
    fn prefer_name_fallbacks() {
        // 无 zh：回落 en
        let p = pairs(&[("en-us", "Arial"), ("fr-fr", "Arial FR")]);
        assert_eq!(prefer_name(&p, "zh", "en"), Some("Arial".to_string()));
        // 无 zh 无 en：退首项
        let p2 = pairs(&[("ja-jp", "メイリオ"), ("fr-fr", "Meiryo FR")]);
        assert_eq!(prefer_name(&p2, "zh", "en"), Some("メイリオ".to_string()));
        // 空表 = None
        assert_eq!(prefer_name(&[], "zh", "en"), None);
    }

    #[test]
    fn prefer_name_locale_case_insensitive() {
        let p = pairs(&[("ZH-CN", "雅黑"), ("EN-US", "YaHei")]);
        assert_eq!(prefer_name(&p, "zh", "en"), Some("雅黑".to_string()));
    }

    #[test]
    fn supports_cjk_needs_all_probes() {
        // 全命中 = 支持
        assert!(supports_cjk(|ch| [0x4E00, 0x9F99, 0x56FE].contains(&ch)));
        // 日文字体典型形态：有基本区共有字（一）与部分汉字（龙）但缺简体特有字（图）= 不支持
        assert!(!supports_cjk(|ch| ch == 0x4E00 || ch == 0x9F99));
        // 缺任一探针 = 不支持
        assert!(!supports_cjk(|ch| ch != 0x56FE));
        // 全不命中（纯 Latin）= 不支持
        assert!(!supports_cjk(|_| false));
    }

    /// 真机探针（无 DirectWrite/空集合环境自然跳过，同 overlay 探针口径）：
    /// 枚举非空、常见 Windows 自带字体在场、cjk 判定双向可证——雅黑支持
    /// 中文、Arial 不支持；中文字体族是全集的非空真子集
    #[test]
    fn real_machine_font_probe() {
        let Ok(fonts) = system_fonts() else {
            return;
        };
        if fonts.is_empty() {
            return;
        }
        assert!(fonts.len() > 10, "system font families suspiciously few");
        let by_name = |needle: &str| {
            fonts
                .iter()
                .find(|f| f.name.contains(needle) || f.display.contains(needle))
        };
        assert!(
            by_name("YaHei").is_some() || by_name("雅黑").is_some(),
            "Microsoft YaHei missing from system fonts"
        );
        // cjk 双向：雅黑 true；Arial/Segoe（纯 Latin）false（在表才验）
        assert_eq!(by_name("YaHei").map(|f| f.cjk), Some(true));
        if let Some(arial) = by_name("Arial") {
            assert!(!arial.cjk, "Arial must not be flagged CJK");
        }
        // 中文字体 = 全集真子集且非空（本机 217 族中通常 10~30 族）
        let cjk = fonts.iter().filter(|f| f.cjk).count();
        assert!(
            cjk > 0 && cjk < fonts.len(),
            "cjk subset empty or full: {cjk}/{}",
            fonts.len()
        );
        // name/display 均非空
        assert!(
            fonts
                .iter()
                .all(|f| !f.name.is_empty() && !f.display.is_empty())
        );
    }
}
