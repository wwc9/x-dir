//! CLI 命令行参数解析（docs/cli-interface.md 为权威定义，本模块 = §3/§4 的实现）。
//! 纯解析层：不触碰 IPC/窗口，独立 cargo 单测锁定行为。
//!
//! 解析口径（§4）：`--x` / `/x` / `-x` 前缀等价、大小写不敏感、`--x=v` ≡ `--x v`；
//! 未知 `--`/`-` 参数报错退出 1 不静默忽略；`/` 前缀在 Windows 上与"当前盘根
//! 相对路径"歧义，仅当名段命中已知标志才认作标志（`/Photos` 保持为路径）。
//! 打开类（位置路径/--select/--new/--minimized）与查询类（--get-selection/
//! --get-cwd）、--check-updates 互斥；--json 仅可与查询类或 --check-updates
//! 组合；--help/--version 优先级最高，出现即执行并忽略其余。

use serde::Serialize;
use std::path::{Path, PathBuf};

/// 位置路径 / 选中目标：解析期完成绝对化与目录/文件判定（§4.4 转发前在发送方
/// 进程做掉，实例侧不再触碰调用方工作目录）；missing = metadata 失败（§3.3
/// 实例内提示，不静默丢弃）
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CliTarget {
    pub path: String,
    pub is_dir: bool,
    pub missing: bool,
}

/// 打开类指令（§3.1）：转发或本进程启动时交给前端应用
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpenInstruction {
    /// --goto <目录>：焦点窗格焦点标签跳转（§3.3）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub goto: Option<CliTarget>,
    /// --locate <路径>…：定位模式（焦点窗格**焦点标签**，§3.3）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locate: Option<Vec<CliTarget>>,
    /// --select <路径>…：新标签定位模式（焦点窗格**新标签**，同父目录合并一个
    /// 标签多选，§3.3）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub select: Option<Vec<CliTarget>>,
    /// --set-selection <名称|路径>…：当前文件夹内选中模式（不导航，§3.3）。
    /// token 原样保留不绝对化——前端按文件名与焦点标签当前目录条目匹配
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set_selection: Option<Vec<CliTarget>>,
    /// 位置路径（1 个 = 焦点窗格新标签；2 个 = 左/右窗格；≥3 截断为前两个；
    /// 文件路径自动按新标签定位处理）
    pub paths: Vec<CliTarget>,
    pub new_instance: bool,
    pub minimized: bool,
}

/// 查询类（§3.4）：selection/cwd 至少一者 true
#[derive(Clone, Debug, PartialEq)]
pub struct QueryRequest {
    pub selection: bool,
    pub cwd: bool,
    /// --get-recent-files [N]：最近打开的文件（None = 未请求）
    pub recent_files: Option<u32>,
    /// --get-recent-folders [N]：最近访问的文件夹（None = 未请求）
    pub recent_folders: Option<u32>,
    /// --get-open-dirs：全部窗格当前打开的目录
    pub open_dirs: bool,
    pub json: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum CliCommand {
    Open(OpenInstruction),
    Query(QueryRequest),
    CheckUpdates { json: bool },
    Help,
    Version,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CliPlan {
    pub command: CliCommand,
    pub config_dir: Option<PathBuf>,
}

#[derive(Debug, PartialEq)]
pub enum CliError {
    UnknownFlag(String),
    MissingValue(&'static str),
    UnexpectedValue(&'static str),
    BadValue(String),
    Conflict(String),
}

impl CliError {
    /// stderr 输出（退出码 1，§8.4）
    pub fn message(&self) -> String {
        match self {
            CliError::UnknownFlag(t) => format!("未知参数：{t}（--help 查看用法）"),
            CliError::MissingValue(f) => format!("参数 {f} 缺少取值"),
            CliError::UnexpectedValue(f) => format!("参数 {f} 不接受取值"),
            CliError::BadValue(s) => format!("无效取值：{s}"),
            CliError::Conflict(s) => s.clone(),
        }
    }
}

/// --get-recent-* 默认返回条数（§3.1）
const DEFAULT_RECENT_COUNT: u32 = 10;
/// 数量上限 = 存储上限（settings.recentFolders / recentFiles 各自上限 50）
const MAX_RECENT_COUNT: u32 = 50;

/// 可选数量取值（§3.1 [N]）：内联 `=N` 或下一纯数字 token；缺省 = 默认 10，
/// 超界钳到 1..=50（上限与存储上限一致）
fn opt_count(
    val: Option<String>,
    args: &[String],
    i: &mut usize,
    flag: &'static str,
) -> Result<u32, CliError> {
    let raw = match val {
        Some(v) => Some(v),
        None => match args.get(*i) {
            Some(next) if !next.is_empty() && next.chars().all(|c| c.is_ascii_digit()) => {
                *i += 1;
                Some(next.clone())
            }
            _ => None,
        },
    };
    match raw {
        None => Ok(DEFAULT_RECENT_COUNT),
        Some(s) => {
            let n = s
                .parse::<u32>()
                .map_err(|_| CliError::BadValue(format!("{flag} {s}")))?;
            Ok(n.clamp(1, MAX_RECENT_COUNT))
        }
    }
}

/// 已知标志名（小写）；前缀判定以此为白名单（见模块注释）
const KNOWN_FLAGS: &[&str] = &[
    "h",
    "help",
    "version",
    "select",
    "locate",
    "set-selection",
    "goto",
    "new",
    "minimized",
    "config",
    "get-selection",
    "get-cwd",
    "get-recent-files",
    "get-recent-folders",
    "get-open-dirs",
    "json",
    "check-updates",
];

/// 拆标志 token → (小写名, `=` 内联值)。Ok(None) = 不是标志（按位置路径处理）
fn split_flag(raw: &str) -> Result<Option<(String, Option<String>)>, CliError> {
    let rest = if let Some(r) = raw.strip_prefix("--") {
        r
    } else if let Some(r) = raw.strip_prefix('/') {
        let name = r.split('=').next().unwrap_or("").to_ascii_lowercase();
        if !KNOWN_FLAGS.contains(&name.as_str()) {
            return Ok(None); // "/Photos" 等按根相对路径处理
        }
        r
    } else if let Some(r) = raw.strip_prefix('-') {
        r
    } else {
        return Ok(None);
    };
    let (name, val) = match rest.split_once('=') {
        Some((n, v)) => (n.to_ascii_lowercase(), Some(v.to_string())),
        None => (rest.to_ascii_lowercase(), None),
    };
    if !KNOWN_FLAGS.contains(&name.as_str()) {
        return Err(CliError::UnknownFlag(raw.to_string()));
    }
    Ok(Some((name, val)))
}

fn resolve_target(cwd: &Path, raw: &str) -> CliTarget {
    let p = Path::new(raw);
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        cwd.join(p)
    };
    let md = std::fs::metadata(&abs).ok();
    CliTarget {
        path: abs.to_string_lossy().into_owned(),
        is_dir: md.as_ref().is_some_and(|m| m.is_dir()),
        missing: md.is_none(),
    }
}

pub fn parse(args: &[String], cwd: &Path) -> Result<CliPlan, CliError> {
    let mut help = false;
    let mut version = false;
    let mut select_mode = false;
    let mut select_raw: Vec<String> = Vec::new();
    let mut locate_mode = false;
    let mut locate_raw: Vec<String> = Vec::new();
    let mut goto_mode = false;
    let mut goto_target: Option<CliTarget> = None;
    let mut recent_files: Option<u32> = None;
    let mut recent_folders: Option<u32> = None;
    let mut open_dirs = false;
    let mut set_sel_mode = false;
    let mut set_sel_raw: Vec<String> = Vec::new();
    let mut paths_raw: Vec<String> = Vec::new();
    let mut new_instance = false;
    let mut minimized = false;
    let mut selection = false;
    let mut cwd_q = false;
    let mut json = false;
    let mut check_updates = false;
    let mut config_dir: Option<PathBuf> = None;

    let mut i = 0usize;
    while i < args.len() {
        // --help/--version 优先级最高（§4.6）：出现即执行并忽略其余
        if help || version {
            break;
        }
        let raw = &args[i];
        i += 1;
        let Some((name, val)) = split_flag(raw)? else {
            if select_mode {
                select_raw.push(raw.clone());
            } else if locate_mode {
                locate_raw.push(raw.clone());
            } else if set_sel_mode {
                set_sel_raw.push(raw.clone());
            } else {
                paths_raw.push(raw.clone());
            }
            continue;
        };
        match name.as_str() {
            "h" | "help" => help = true,
            "version" => version = true,
            "select" => {
                select_mode = true;
                match val {
                    Some(v) if !v.is_empty() => select_raw.push(v),
                    // `--select=`（空内联值）与裸 `--select` 都等待后续位置路径
                    _ => {}
                }
            }
            "locate" => {
                locate_mode = true;
                match val {
                    Some(v) if !v.is_empty() => locate_raw.push(v),
                    _ => {}
                }
            }
            "set-selection" => {
                set_sel_mode = true;
                match val {
                    Some(v) if !v.is_empty() => set_sel_raw.push(v),
                    _ => {}
                }
            }
            "goto" => {
                let v = match val {
                    Some(v) => v,
                    None => match args.get(i) {
                        Some(next) => {
                            i += 1;
                            next.clone()
                        }
                        None => return Err(CliError::MissingValue("--goto")),
                    },
                };
                if v.is_empty() {
                    return Err(CliError::MissingValue("--goto"));
                }
                goto_target = Some(resolve_target(cwd, &v));
                goto_mode = true;
            }
            "get-recent-files" => {
                recent_files = Some(opt_count(val, args, &mut i, "--get-recent-files")?);
            }
            "get-recent-folders" => {
                recent_folders = Some(opt_count(val, args, &mut i, "--get-recent-folders")?);
            }
            "get-open-dirs" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--get-open-dirs"));
                }
                open_dirs = true;
            }
            "new" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--new"));
                }
                new_instance = true;
            }
            "minimized" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--minimized"));
                }
                minimized = true;
            }
            "get-selection" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--get-selection"));
                }
                selection = true;
            }
            "get-cwd" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--get-cwd"));
                }
                cwd_q = true;
            }
            "json" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--json"));
                }
                json = true;
            }
            "check-updates" => {
                if val.is_some() {
                    return Err(CliError::UnexpectedValue("--check-updates"));
                }
                check_updates = true;
            }
            "config" => {
                let v = match val {
                    Some(v) => v,
                    None => match args.get(i) {
                        Some(next) => {
                            i += 1;
                            next.clone()
                        }
                        None => return Err(CliError::MissingValue("--config")),
                    },
                };
                if v.is_empty() {
                    return Err(CliError::MissingValue("--config"));
                }
                config_dir = Some(resolve_target(cwd, &v).path.into());
            }
            _ => unreachable!("split_flag 已过滤未知标志"),
        }
    }

    if help {
        return Ok(CliPlan {
            command: CliCommand::Help,
            config_dir: None,
        });
    }
    if version {
        return Ok(CliPlan {
            command: CliCommand::Version,
            config_dir: None,
        });
    }

    let has_query =
        selection || cwd_q || recent_files.is_some() || recent_folders.is_some() || open_dirs;
    let has_open = !paths_raw.is_empty()
        || select_mode
        || locate_mode
        || set_sel_mode
        || goto_mode
        || new_instance
        || minimized;
    // 三种定位/选中模式互斥（焦点标签定位 / 新标签定位 / 当前文件夹内选中）
    let locate_like = select_mode as u8 + locate_mode as u8 + set_sel_mode as u8;
    if locate_like > 1 {
        return Err(CliError::Conflict(
            "--locate / --select / --set-selection 互斥（不能混用多种定位或选中模式）".into(),
        ));
    }
    // --goto 独占一次跳转：不能与位置路径/定位选中组合
    if goto_mode && (!paths_raw.is_empty() || locate_like > 0) {
        return Err(CliError::Conflict(
            "--goto 与位置路径 / --locate / --select / --set-selection 互斥".into(),
        ));
    }
    if json && !(has_query || check_updates) {
        return Err(CliError::Conflict(
            "--json 需与查询参数（--get-selection / --get-cwd）或 --check-updates 组合使用".into(),
        ));
    }
    if has_query && (has_open || check_updates) {
        return Err(CliError::Conflict(
            "查询类参数与打开类参数 / --check-updates 互斥".into(),
        ));
    }
    if check_updates && has_open {
        return Err(CliError::Conflict(
            "--check-updates 与打开类参数互斥".into(),
        ));
    }
    if select_mode && select_raw.is_empty() {
        return Err(CliError::MissingValue("--select"));
    }
    if locate_mode && locate_raw.is_empty() {
        return Err(CliError::MissingValue("--locate"));
    }
    if set_sel_mode && set_sel_raw.is_empty() {
        return Err(CliError::MissingValue("--set-selection"));
    }
    // §3.1：≥3 个位置路径仅前两个生效，其余忽略
    paths_raw.truncate(2);
    let paths: Vec<CliTarget> = paths_raw.iter().map(|r| resolve_target(cwd, r)).collect();
    let command = if check_updates {
        CliCommand::CheckUpdates { json }
    } else if has_query {
        CliCommand::Query(QueryRequest {
            selection,
            cwd: cwd_q,
            recent_files,
            recent_folders,
            open_dirs,
            json,
        })
    } else {
        CliCommand::Open(OpenInstruction {
            goto: goto_target,
            locate: locate_mode
                .then(|| locate_raw.iter().map(|r| resolve_target(cwd, r)).collect()),
            set_selection: set_sel_mode.then(|| {
                set_sel_raw
                    .iter()
                    .map(|r| CliTarget {
                        // 名称/路径原样保留（不按调用方 cwd 绝对化），前端按
                        // 文件名与焦点标签当前目录条目匹配
                        path: r.clone(),
                        is_dir: false,
                        missing: false,
                    })
                    .collect()
            }),
            select: select_mode
                .then(|| select_raw.iter().map(|r| resolve_target(cwd, r)).collect()),
            paths,
            new_instance,
            minimized,
        })
    };
    Ok(CliPlan {
        command,
        config_dir,
    })
}

/// `--help` 输出（§2 用法速览的 CLI 侧镜像；改动须同步文档）
pub const HELP_TEXT: &str = "\
X-Dir 命令行接口（权威定义：docs/cli-interface.md）

用法: X-Dir.exe [选项] [路径...]

打开类:
  X-Dir.exe                              启动；已有实例则仅激活窗口
  X-Dir.exe \"C:\\Photos\"                  打开目录（焦点窗格新标签）
  X-Dir.exe \"C:\\Photos\" \"D:\\Docs\"        左、右窗格各开一个
  X-Dir.exe --locate \"C:\\f.txt\"          焦点标签定位（当前标签导航过去并选中）
  X-Dir.exe --select \"C:\\f.txt\"          新标签定位（打开所在目录并选中）
  X-Dir.exe --set-selection a.jpg b.jpg   当前文件夹内设为选中（不导航）
  X-Dir.exe --goto \"C:\\Photos\"           焦点窗格焦点标签跳转到指定目录
  X-Dir.exe --new \"C:\\Photos\"            强制新实例打开
  --minimized                            最小化启动且不抢焦点（开机自启场景）
  --config <目录>                        指定配置根目录（仅本次启动生效）

查询类（只读、无副作用；无运行实例时退出码 2，不自动拉起）:
  --get-selection                        输出焦点窗格选中项（每行一个路径）
  --get-cwd                              输出焦点窗格当前目录
  --get-recent-files [N]                 最近打开的文件路径（默认 10 个）
  --get-recent-folders [N]               最近访问的文件夹路径（默认 10 个）
  --get-open-dirs                        输出全部窗格当前打开的目录
  --json                                 与查询参数或 --check-updates 组合：JSON 输出

工具类:
  --check-updates                        检查更新（只报告，不下载不安装）
  --help, -h                             显示本说明
  --version                              显示版本号

规则: --x / /x / -x 前缀等价、大小写不敏感；--x=v 与 --x v 等价
      位置路径为文件时自动按 --select 处理（新标签页定位）
退出码: 0 成功（含转发）  1 参数错误  2 查询失败（无实例/超时/检查失败）
";

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }
    fn cwd() -> PathBuf {
        // 存在的目录（metadata 探测需要）；系统临时目录恒在
        std::env::temp_dir()
    }

    #[test]
    fn empty_args_defaults_to_open() {
        let p = parse(&s(&[]), &cwd()).unwrap();
        assert_eq!(
            p.command,
            CliCommand::Open(OpenInstruction {
                goto: None,
                locate: None,
                select: None,
                set_selection: None,
                paths: vec![],
                new_instance: false,
                minimized: false,
            })
        );
        assert_eq!(p.config_dir, None);
    }

    #[test]
    fn locate_mode_collects_positional_and_conflicts_with_select() {
        let p = parse(&s(&["--locate", "C:\\a.jpg", "C:\\b.jpg"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert_eq!(o.locate.as_ref().unwrap().len(), 2);
        assert!(o.select.is_none());
        // 两种定位模式互斥（焦点标签 / 新标签）
        assert!(matches!(
            parse(&s(&["--locate", "C:\\a", "--select", "C:\\b"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        // 裸 --locate 无目标 = 缺值
        assert!(matches!(
            parse(&s(&["--locate"]), &cwd()),
            Err(CliError::MissingValue("--locate"))
        ));
        // 前缀/大小写/内联值等价
        let a = parse(&s(&["/locate=C:\\a.jpg"]), &cwd()).unwrap();
        let b = parse(&s(&["--LOCATE", "C:\\a.jpg"]), &cwd()).unwrap();
        assert_eq!(a.command, b.command);
    }

    #[test]
    fn single_dir_positional() {
        let dir = cwd().to_string_lossy().replace('/', "\\");
        let p = parse(&s(&[&dir]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert_eq!(o.paths.len(), 1);
        assert!(o.paths[0].is_dir);
        assert!(!o.paths[0].missing);
    }

    #[test]
    fn three_positional_truncated_to_two() {
        let p = parse(&s(&["C:\\a", "C:\\b", "C:\\c"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert_eq!(o.paths.len(), 2);
        assert!(o.paths.iter().all(|t| t.missing)); // 不存在的路径标记 missing
    }

    #[test]
    fn file_and_missing_flags() {
        let p = parse(&s(&["no_such_file.xyz"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert!(!o.paths[0].is_dir);
        assert!(o.paths[0].missing);
    }

    #[test]
    fn select_mode_collects_all_positional() {
        let p = parse(&s(&["--select", "C:\\a.jpg", "C:\\b.jpg"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert_eq!(o.select.as_ref().unwrap().len(), 2);
        assert!(o.paths.is_empty());
    }

    #[test]
    fn select_inline_value_and_prefix_equivalence() {
        let a = parse(&s(&["--select=C:\\a.jpg"]), &cwd()).unwrap();
        let b = parse(&s(&["/select=C:\\a.jpg"]), &cwd()).unwrap();
        let c = parse(&s(&["-select", "C:\\a.jpg"]), &cwd()).unwrap();
        assert_eq!(a.command, b.command);
        assert_eq!(b.command, c.command);
    }

    #[test]
    fn case_insensitive_flags() {
        let a = parse(&s(&["--SELECT", "C:\\a.jpg"]), &cwd()).unwrap();
        let b = parse(&s(&["--select", "C:\\a.jpg"]), &cwd()).unwrap();
        assert_eq!(a.command, b.command);
    }

    #[test]
    fn slash_unknown_is_positional_but_dash_unknown_errors() {
        // "/Photos" 是合法的盘根相对路径 → 位置参数；"-Photos" 是未知参数 → 报错
        let p = parse(&s(&["/Photos"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert_eq!(o.paths.len(), 1);
        assert!(matches!(
            parse(&s(&["-Photos"]), &cwd()),
            Err(CliError::UnknownFlag(_))
        ));
        assert!(matches!(
            parse(&s(&["--nope"]), &cwd()),
            Err(CliError::UnknownFlag(_))
        ));
    }

    #[test]
    fn relative_resolved_against_cwd() {
        let p = parse(&s(&["sub\\dir"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert!(
            o.paths[0]
                .path
                .to_ascii_lowercase()
                .starts_with(&cwd().to_string_lossy().to_ascii_lowercase())
        );
    }

    #[test]
    fn help_overrides_everything_including_unknown_later() {
        let p = parse(&s(&["--help", "--nope"]), &cwd()).unwrap();
        assert_eq!(p.command, CliCommand::Help);
        let p = parse(&s(&["--version", "--select"]), &cwd()).unwrap();
        assert_eq!(p.command, CliCommand::Version);
    }

    #[test]
    fn json_requires_query_or_check_updates() {
        assert!(matches!(
            parse(&s(&["--json"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        let p = parse(&s(&["--get-selection", "--json"]), &cwd()).unwrap();
        assert_eq!(
            p.command,
            CliCommand::Query(QueryRequest {
                selection: true,
                cwd: false,
                recent_files: None,
                recent_folders: None,
                open_dirs: false,
                json: true,
            })
        );
        let p = parse(&s(&["--check-updates", "--json"]), &cwd()).unwrap();
        assert_eq!(p.command, CliCommand::CheckUpdates { json: true });
    }

    #[test]
    fn query_conflicts_with_open_and_check() {
        assert!(matches!(
            parse(&s(&["--get-cwd", "C:\\a"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        assert!(matches!(
            parse(&s(&["--get-selection", "--new"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        assert!(matches!(
            parse(&s(&["--check-updates", "--get-cwd"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        assert!(matches!(
            parse(&s(&["--check-updates", "--minimized"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
    }

    #[test]
    fn valueless_flag_rejects_inline_value() {
        assert!(matches!(
            parse(&s(&["--new=1"]), &cwd()),
            Err(CliError::UnexpectedValue("--new"))
        ));
    }

    #[test]
    fn config_space_and_inline_and_missing() {
        let p = parse(&s(&["--config", "cfg2", "C:\\a"]), &cwd()).unwrap();
        assert_eq!(p.config_dir, Some(cwd().join("cfg2")));
        let p = parse(&s(&["--config=D:\\cfg"]), &cwd()).unwrap();
        assert_eq!(p.config_dir, Some(PathBuf::from("D:\\cfg")));
        assert!(matches!(
            parse(&s(&["--config"]), &cwd()),
            Err(CliError::MissingValue("--config"))
        ));
        assert!(matches!(
            parse(&s(&["--config="]), &cwd()),
            Err(CliError::MissingValue("--config"))
        ));
    }

    #[test]
    fn select_without_paths_errors() {
        assert!(matches!(
            parse(&s(&["--select"]), &cwd()),
            Err(CliError::MissingValue("--select"))
        ));
    }

    #[test]
    fn set_selection_mode_and_three_way_conflict() {
        let p = parse(&s(&["--set-selection", "a.jpg", "b.jpg"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        // token 原样保留（名称不按调用方 cwd 绝对化）
        let sel = o.set_selection.as_ref().unwrap();
        assert_eq!(sel.len(), 2);
        assert_eq!(sel[0].path, "a.jpg");
        // 三种定位/选中模式两两互斥
        for pair in [
            vec!["--locate", "C:\\a", "--select", "C:\\b"],
            vec!["--locate", "C:\\a", "--set-selection", "b.jpg"],
            vec!["--select", "C:\\a", "--set-selection", "b.jpg"],
        ] {
            assert!(
                matches!(parse(&s(&pair), &cwd()), Err(CliError::Conflict(_))),
                "应冲突：{:?}",
                pair
            );
        }
        // 裸 --set-selection 无目标 = 缺值
        assert!(matches!(
            parse(&s(&["--set-selection"]), &cwd()),
            Err(CliError::MissingValue("--set-selection"))
        ));
    }

    #[test]
    fn recent_query_flags_with_optional_count() {
        // 缺省 = 默认 10
        let p = parse(&s(&["--get-recent-files"]), &cwd()).unwrap();
        assert_eq!(
            p.command,
            CliCommand::Query(QueryRequest {
                selection: false,
                cwd: false,
                recent_files: Some(10),
                recent_folders: None,
                open_dirs: false,
                json: false,
            })
        );
        // 空格数字与内联数字两种传法
        let p = parse(&s(&["--get-recent-folders", "3"]), &cwd()).unwrap();
        let CliCommand::Query(q) = p.command else {
            panic!("应为 Query")
        };
        assert_eq!(q.recent_folders, Some(3));
        let p = parse(&s(&["--get-recent-files=25"]), &cwd()).unwrap();
        let CliCommand::Query(q) = p.command else {
            panic!("应为 Query")
        };
        assert_eq!(q.recent_files, Some(25));
        // 钳制 1..=50
        let p = parse(&s(&["--get-recent-files", "999"]), &cwd()).unwrap();
        let CliCommand::Query(q) = p.command else {
            panic!("应为 Query")
        };
        assert_eq!(q.recent_files, Some(50));
        // 组合与 json
        let p = parse(&s(&["--get-open-dirs", "--json"]), &cwd()).unwrap();
        let CliCommand::Query(q) = p.command else {
            panic!("应为 Query")
        };
        assert!(q.open_dirs && q.json);
        // 与打开类互斥
        assert!(matches!(
            parse(&s(&["--get-recent-files", "C:\\a"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
    }

    #[test]
    fn goto_single_target_and_conflicts() {
        let p = parse(&s(&["--goto", "C:\\Windows"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert!(o.goto.as_ref().is_some_and(|t| t.is_dir));
        assert!(o.locate.is_none() && o.select.is_none() && o.paths.is_empty());
        // 与位置路径 / 定位选中互斥
        assert!(matches!(
            parse(&s(&["--goto", "C:\\a", "C:\\b"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        assert!(matches!(
            parse(&s(&["--goto", "C:\\a", "--locate", "C:\\b"]), &cwd()),
            Err(CliError::Conflict(_))
        ));
        // 裸 --goto 无目标 = 缺值
        assert!(matches!(
            parse(&s(&["--goto"]), &cwd()),
            Err(CliError::MissingValue("--goto"))
        ));
    }

    #[test]
    fn minimized_and_new_combine_with_paths() {
        let p = parse(&s(&["--minimized", "--new", "C:\\a"]), &cwd()).unwrap();
        let CliCommand::Open(o) = p.command else {
            panic!("应为 Open")
        };
        assert!(o.minimized && o.new_instance && o.paths.len() == 1);
        assert!(o.locate.is_none() && o.select.is_none());
    }
}
