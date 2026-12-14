//! 系统字体清单枚举（2026-12-14 字体族设置增强「直接加载电脑已有字体」）：
//! DirectWrite 系统字体集合全量家族名——比注册表 Fonts 键口径全（含每用户
//! 安装与 Store 分发字体），且自带本地化家族名（中文界面直接显示「微软雅黑」
//! 而非 "Microsoft YaHei"）。每族两名字：name = CSS font-family 直用（en 名
//! 优先，跨 UI 语言稳定），display = 展示名（zh 名优先）。同 crate 加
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
            out.push(SysFont { name, display });
        }
        out.sort_by_key(|f| f.display.to_lowercase());
        Ok(out)
    }
}

#[tauri::command]
pub fn list_system_fonts() -> Result<Vec<SysFont>, String> {
    system_fonts()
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

    /// 真机探针（无 DirectWrite/空集合环境自然跳过，同 overlay 探针口径）：
    /// 枚举非空且常见 Windows 自带字体在场
    #[test]
    fn real_machine_font_probe() {
        let Ok(fonts) = system_fonts() else {
            return;
        };
        if fonts.is_empty() {
            return;
        }
        assert!(fonts.len() > 10, "system font families suspiciously few");
        let names: Vec<&str> = fonts.iter().map(|f| f.name.as_str()).collect();
        assert!(
            names
                .iter()
                .any(|n| n.contains("YaHei") || n.contains("雅黑")),
            "Microsoft YaHei missing from system fonts"
        );
        // name/display 均非空
        assert!(
            fonts
                .iter()
                .all(|f| !f.name.is_empty() && !f.display.is_empty())
        );
    }
}
