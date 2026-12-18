//! CLI --check-updates（docs/cli-interface.md §3.5）：独立执行不经运行实例——
//! 复用 update.rs 的 PowerShell 直取通道（WebView fetch 被 Gitee WAF 403/代理态
//! 拦，见 commands/update.rs 模块注释），拉仓库根 latest.json（updater 端点同源，
//! 相比 update.json 多 platforms 平台安装包 url，满足"下载地址"输出项）。
//! 只报告不下载不安装（CLI 触发静默安装 = 预留 --self-update，§7）。
//! 退出码：0 检查成功（"已是最新"与"有更新"由输出区分）；2 检查失败。

use serde_json::{Value, json};

use crate::cli_instance::{print_err_ln, print_out};
use crate::commands::update::ps_fetch;

/// 双源 latest.json（与 src-tauri/tauri.conf.json plugins.updater.endpoints 同源；
/// update.rs MANIFEST_SOURCES 同址异文件——改端点须三处同步）。
/// appver 缓存穿透必带（同 update.rs MANIFEST_SOURCES 注释：raw CDN 恒定 URL
/// 有 TTL 旧缓存窗，发版后拿到旧清单即误判「已是最新」）
const LATEST_SOURCES: &[(&str, &str)] = &[
    (
        "Gitee",
        concat!(
            "https://raw.giteeusercontent.com/wwc9/x-dir/raw/main/latest.json",
            "?appver=",
            env!("CARGO_PKG_VERSION")
        ),
    ),
    (
        "GitHub",
        concat!(
            "https://raw.githubusercontent.com/wwc9/x-dir/main/latest.json",
            "?appver=",
            env!("CARGO_PKG_VERSION")
        ),
    ),
];

/// 本地版本：Cargo.toml version（tauri.conf.json 同值，tools/bump-version.mjs
/// 五处同 bump + --check 强制一致，单一来源口径成立）
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

pub struct LatestInfo {
    pub version: String,
    pub notes: Vec<String>,
    pub url: Option<String>,
    pub source: String,
}

/// 解析 latest.json（updater 清单）：version 必需；notes 数组可选；
/// platforms["windows-x86_64"].url 可选（缺失 = 清单未带安装包地址）
pub fn parse_latest(text: &str, source: &str) -> Result<LatestInfo, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("响应格式异常（{e}）"))?;
    let version = v
        .get("version")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    if version.is_empty() {
        return Err("version 为空".into());
    }
    let notes = v
        .get("notes")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let url = v
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|p| p.get("url"))
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(LatestInfo {
        version,
        notes,
        url,
        source: source.to_string(),
    })
}

/// 三段式 semver 比较（宽松）：逐段取前导数字比大小（缺段补 0），无数字段按
/// 字符串比；tolerate "v" 前缀。返回 a 是否大于 b
pub fn semver_gt(a: &str, b: &str) -> bool {
    let parse = |s: &str| -> Vec<(u64, String)> {
        s.trim()
            .trim_start_matches('v')
            .trim_start_matches('V')
            .split('.')
            .map(|seg| {
                let digits: String = seg.chars().take_while(char::is_ascii_digit).collect();
                let rest = &seg[digits.len()..];
                // 解析失败两种：空数字段（"beta"）按 0 走字符串比；超长数字段
                // （u64 溢出）按 u64::MAX——两侧同段溢出归等，防误报有更新
                let n = if digits.is_empty() {
                    0
                } else {
                    digits.parse::<u64>().unwrap_or(u64::MAX)
                };
                (n, rest.to_string())
            })
            .collect()
    };
    let av = parse(a);
    let bv = parse(b);
    let len = av.len().max(bv.len());
    for i in 0..len {
        let zero = (0u64, String::new());
        let (an, ar) = av.get(i).unwrap_or(&zero);
        let (bn, br) = bv.get(i).unwrap_or(&zero);
        if an != bn {
            return an > bn;
        }
        if ar != br {
            return ar > br;
        }
    }
    false
}

/// 输出比较结论（有更新 = latest > current）
fn report(info: &LatestInfo, json: bool) -> i32 {
    let update_available = semver_gt(&info.version, CURRENT_VERSION);
    if json {
        let body = json!({
            "schema": "xdir.check/1",
            "current": CURRENT_VERSION,
            "latest": info.version,
            "updateAvailable": update_available,
            "source": info.source,
            "notes": info.notes,
            "url": info.url,
        });
        if let Ok(s) = serde_json::to_string_pretty(&body) {
            print_out(&format!("{s}\n"));
        }
        return 0;
    }
    print_out(&format!("X-Dir 当前版本 {}\n", CURRENT_VERSION));
    print_out(&format!(
        "最新版本 {}（来源 {}）\n",
        info.version, info.source
    ));
    if update_available {
        print_out("有可用更新：可在应用内「设置 → 关于」安装\n");
        if let Some(url) = &info.url {
            print_out(&format!("下载安装包：\n  {url}\n"));
        }
    } else {
        print_out("已是最新版本\n");
    }
    0
}

/// 命令入口（lib.rs 打开类分支之外即时执行并 exit）：逐源尝试，全失败退出码 2
pub fn run(json: bool) -> i32 {
    let mut errors: Vec<String> = Vec::new();
    for (label, url) in LATEST_SOURCES {
        match ps_fetch(url) {
            Err(msg) => errors.push(format!("{label}：{msg}")),
            Ok(text) => match parse_latest(&text, label) {
                Ok(info) => return report(&info, json),
                Err(msg) => errors.push(format!("{label}：{msg}")),
            },
        }
    }
    print_err_ln(&format!("更新检查失败：{}", errors.join("；")));
    2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_latest_full() {
        let info = parse_latest(
            r#"{"version":"0.6.0","notes":["新增 A","修复 B"],"pub_date":"x","platforms":{"windows-x86_64":{"signature":"sig","url":"https://dl/x-setup.exe"}}}"#,
            "Gitee",
        )
        .unwrap();
        assert_eq!(info.version, "0.6.0");
        assert_eq!(info.notes.len(), 2);
        assert_eq!(info.url.as_deref(), Some("https://dl/x-setup.exe"));
    }

    #[test]
    fn parse_latest_minimal_and_errors() {
        let info = parse_latest(r#"{"version":"1.0"}"#, "GitHub").unwrap();
        assert_eq!(info.version, "1.0");
        assert!(info.url.is_none());
        assert!(parse_latest(r#"{"notes":[]}"#, "G").is_err());
        assert!(parse_latest("not json", "G").is_err());
    }

    #[test]
    fn semver_compare() {
        assert!(semver_gt("0.6.0", "0.5.0"));
        assert!(semver_gt("v0.10.0", "0.9.9"));
        assert!(!semver_gt("0.5.0", "0.6.0"));
        assert!(!semver_gt("0.5.0", "0.5.0"));
        assert!(semver_gt("1.0", "0.9.9.9"));
        assert!(semver_gt("0.5.1", "0.5"));
        // 非数字尾段字符串比
        assert!(semver_gt("0.5.0-beta2", "0.5.0-beta1"));
        // u64 溢出段按 MAX 归等比后续段：两侧同为溢出段时归等（防误报有更新），
        // 由更细的分段决出
        assert!(!semver_gt(
            "99999999999999999999.0",
            "99999999999999999998.0.1"
        ));
        // 溢出段对普通段：MAX 本就大于任何正常段号（超大版本确实更新，非误报）
        assert!(semver_gt("0.99999999999999999999", "0.6.0"));
        assert!(semver_gt("1.99999999999999999999", "1.5"));
    }
}
