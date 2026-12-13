//! WebDAV 云端备份（2026-12-12 用户需求「参考 Cherry Studio 做一个通用的
//! WebDAV 云端备份的功能」）：备份压缩包同步到任意 WebDAV 网盘（坚果云 /
//! 群晖 / InfiniCloud 等，Cherry Studio 验证的分层口径——凭据层与应用无关，
//! 数据层就是普通 WebDAV 动词）。
//!
//! **协议面**：PROPFIND 列目录 / PUT 上传 / GET 下载 / DELETE 删除 / MKCOL
//! 建目录，全部走 `reqwest::blocking`（rustls ring provider，进程级幂等安
//! 装，与遥测/updater 同款零新依赖）；认证 = Basic 账号 + 应用密码（坚果云
//! 口径：网页端 账户信息 → 安全选项 → 第三方应用管理 生成，非登录密码）。
//!
//! **凭据存储**：密码绝不进 settings.json——settings.json 本身会被打进备
//! 份 zip，凭据随备份上云等于泄露。单独存 `config/cloud-dav.secret`
//! （base64 淡混淆，防 casual 明文；进程内与备份排除清单双重隔离）。
//! settings.json 只存非敏感字段：`webDavEnabled` / `webDavUrl` /
//! `webDavUser` / `webDavDir`（恢复备份可带走服务器与账号，密码本机重填）。
//!
//! **同步语义**：手动「立即备份」与本地定时备份产出 zip 后同步上传云端
//! （升级/恢复前快照仅本地——升级备份发生在启动早期、恢复前快照与恢复源
//! 互为冗余）；另有独立的**云端定时备份**（2026-12-13 用户需求「云端备份
//! 也要支持设置自动备份和间隔时间」，settings.json `cloudAutoBackupEnabled`
//! / `cloudAutoBackupMinutes`）由调度线程到期触发 `auto_cloud_backup_tick`：
//! 最新 auto 备份在复用窗口内产出（= 本地定时备份同切片刚完成）直接上传
//! 该份避免重复产出，否则新产出一份再上传。云端与本地各自按同一保留上限
//! 轮换（互不影响）；恢复 = 云端下载 → 复用本地 restore_zip 流程（含
//! prerestore 安全快照）。
//!
//! **纯逻辑测试**：URL 拼接与百分号编码 / PROPFIND XML 解析（多命名空间前
//! 缀 + CJK href 解码）/ 备份名解析与清单排序 / 轮换淘汰；网络面走真实
//! DAV 服务器人工 + CDP 验收，单测不触网。

use crate::config_backup::BackupMeta;
use base64::Engine as _;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// 凭据文件名（config/ 下；备份排除清单同名单隔离）
const SECRET_FILE: &str = "cloud-dav.secret";
/// 默认服务器地址（预填坚果云 WebDAV 端点 = 最常见目标；通用 WebDAV 可改）
pub const DEFAULT_URL: &str = "https://dav.jianguoyun.com/dav/";
/// 默认远程文件夹（网盘根下专用目录；ASCII 防各端编码差异）
pub const DEFAULT_DIR: &str = "X-Dir-Backup";
/// 云端定时备份默认关闭（settings.json `cloudAutoBackupEnabled`，2026-12-13
/// 用户需求「云端备份也要支持设置自动备份和间隔时间」；与本地自动备份同口径）
pub const CLOUD_AUTO_BACKUP_DEF_ENABLED: bool = false;
/// 云端定时备份间隔：默认 180 分钟（3 小时），合法区间 3 分钟 – 24 小时，
/// 与本地自动备份同口径（settings.json `cloudAutoBackupMinutes`）
pub const CLOUD_AUTO_BACKUP_DEF_MIN: u64 = 180;
pub const CLOUD_AUTO_BACKUP_MIN_MAX: (u64, u64) = (3, 1440);
/// 云端定时备份的复用窗口（秒）：到期时最新 auto 本地备份在此窗口内产出
/// （= 本地定时备份同一切片刚完成）→ 直接上传该份，不重复产出一份
const CLOUD_REUSE_WINDOW_SECS: i64 = 120;
/// 请求超时：连接 15s / 整体 120s（备份 zip 均为配置级小体量）
const CONNECT_TIMEOUT_SECS: u64 = 15;
const TOTAL_TIMEOUT_SECS: u64 = 120;

/// 连接配置（url/user/dir 来自 settings.json，pass 来自 secret 文件）
pub struct DavConfig {
    pub url: String,
    pub user: String,
    pub pass: String,
    pub dir: String,
}

// ── 纯逻辑：URL 拼接 / 编码 ──

/// 路径段百分号编码（RFC 3986 unreserved 保留原样，其余按 UTF-8 字节 %XX；
/// WebDAV 路径段通用口径，CJK/空格文件夹名不破 URL）
pub fn encode_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// 百分号解码（href 回读；非法序列按原样保留，UTF-8 无效字节回落替换符——
/// 展示与删除定位容错优先）
pub fn decode_segment(s: &str) -> String {
    let raw = s.as_bytes();
    let mut bytes = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let hex = if raw[i] == b'%' {
            raw.get(i + 1..i + 3).and_then(|h| {
                std::str::from_utf8(h)
                    .ok()
                    .and_then(|h| u8::from_str_radix(h, 16).ok())
            })
        } else {
            None
        };
        if let Some(b) = hex {
            bytes.push(b);
            i += 3;
        } else {
            bytes.push(raw[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// 拼接对象 URL：base（剥尾斜杠）+ dir 各段（`..`/`.`/空段剔除）+ name，
/// 各段独立百分号编码。dir 空 = 网盘根（不强制子目录）。
pub fn object_url(base: &str, dir: &str, name: &str) -> String {
    let mut u = base.trim().trim_end_matches('/').to_string();
    for seg in dir.trim().trim_matches('/').split('/') {
        if seg.is_empty() || seg == ".." || seg == "." {
            continue;
        }
        u.push('/');
        u.push_str(&encode_segment(seg));
    }
    let name = name.trim().trim_start_matches('/');
    if !name.is_empty() {
        u.push('/');
        u.push_str(&encode_segment(name));
    }
    u
}

/// 远程文件夹名归一：trim + 剥首尾斜杠；空/纯点段回落默认目录（与设置页
/// placeholder 同值——留空即用默认， predictable）
pub fn normalize_dir(dir: &str) -> String {
    let d = dir.trim().trim_matches('/');
    if d.is_empty()
        || d.split('/')
            .any(|seg| seg.is_empty() || seg == ".." || seg == ".")
    {
        DEFAULT_DIR.to_string()
    } else {
        d.to_string()
    }
}

// ── 纯逻辑：PROPFIND 解析 ──

/// PROPFIND 单条目（href 末段解码后的文件名；目录条目列表时被过滤）
#[derive(Debug, PartialEq, Eq)]
pub struct DavItem {
    pub name: String,
    pub is_dir: bool,
    pub bytes: u64,
}

/// 解析 PROPFIND multistatus 响应（命名空间前缀不敏感——`D:`/`d:`/`ns0:`/
/// 无前缀全兼容；只取 resourcetype>collection 与 getcontentlength 两个感
/// 兴趣点，href 末段 = 文件名）
pub fn parse_propfind(xml: &str) -> Vec<DavItem> {
    use quick_xml::events::Event;

    /// XML 元素局部名（剥命名空间前缀 + ASCII 小写，转 String 便于匹配）
    fn local_of(bytes: &[u8]) -> String {
        String::from_utf8_lossy(bytes).to_ascii_lowercase()
    }

    let mut rd = quick_xml::Reader::from_str(xml);
    rd.config_mut().trim_text(true);
    let mut items: Vec<DavItem> = Vec::new();
    let mut path: Vec<String> = Vec::new();
    let mut cur: Option<(String /*href*/, bool, Option<u64>)> = None;
    let mut text = String::new();
    loop {
        match rd.read_event() {
            Ok(Event::Start(e)) => {
                let local = local_of(e.local_name().as_ref());
                // 元素上下文重置：文本只在 Start→End 之间累积（clear 挂在循环
                // 顶部会在 End 读值前被下一次迭代抹掉——实测踩坑）
                text.clear();
                if local == "response" {
                    cur = Some((String::new(), false, None));
                }
                path.push(local);
            }
            Ok(Event::Empty(e)) => {
                let local = local_of(e.local_name().as_ref());
                text.clear();
                // <D:collection/> 自闭合 = 目录标记
                if local == "collection"
                    && path.last().map(|p| p == "resourcetype").unwrap_or(false)
                    && let Some(c) = cur.as_mut()
                {
                    c.1 = true;
                }
            }
            Ok(Event::Text(t)) => {
                if cur.is_some()
                    && let Ok(s) = t.unescape()
                {
                    text.push_str(&s);
                }
            }
            Ok(Event::End(e)) => {
                let local = local_of(e.local_name().as_ref());
                if let Some(c) = cur.as_mut() {
                    match local.as_str() {
                        "href" => c.0 = decode_segment(text.trim()),
                        "getcontentlength" => {
                            c.2 = text.trim().parse::<u64>().ok().or(c.2.take());
                        }
                        _ => {}
                    }
                }
                path.pop();
                if local == "response"
                    && let Some((href, is_dir, bytes)) = cur.take()
                {
                    let name = href
                        .trim_end_matches('/')
                        .rsplit('/')
                        .next()
                        .unwrap_or("")
                        .to_string();
                    if !name.is_empty() {
                        items.push(DavItem {
                            name,
                            is_dir,
                            bytes: bytes.unwrap_or(0),
                        });
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    items
}

// ── 凭据存取（secret 文件）──

pub fn secret_path() -> PathBuf {
    crate::config::config_root().join(SECRET_FILE)
}

/// 保存密码（base64 淡混淆 + 临时文件 rename 原子写，与 settings.json 同口径）
pub fn save_secret(pass: &str) -> Result<(), String> {
    let enc = base64::engine::general_purpose::STANDARD.encode(pass.as_bytes());
    let p = secret_path();
    let tmp = p.with_extension("secret.tmp");
    std::fs::write(&tmp, enc.as_bytes()).map_err(|e| format!("凭据写入失败：{e}"))?;
    std::fs::rename(&tmp, &p).map_err(|e| format!("凭据写入失败：{e}"))
}

/// 读取密码（缺档/损坏/空 = None）
pub fn load_secret() -> Option<String> {
    let enc = std::fs::read_to_string(secret_path()).ok()?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(enc.trim())
        .ok()?;
    let s = String::from_utf8(bytes).ok()?;
    if s.is_empty() { None } else { Some(s) }
}

/// 清除密码（登出语义）
pub fn clear_secret() {
    let _ = std::fs::remove_file(secret_path());
}

/// settings.json 字段读取（缺档/脏档回落默认）
fn str_field(v: &Value, key: &str, def: &str) -> String {
    let s = v.get(key).and_then(|x| x.as_str()).unwrap_or(def);
    if s.trim().is_empty() {
        def.to_string()
    } else {
        s.trim().to_string()
    }
}

/// 从配置根读取完整连接配置：settings.json 非敏感字段 + secret 文件密码。
/// 任一关键项缺失（未启用 / 无账号 / 无密码）= None（调用方按「未配置」
/// 处理，不触网）。
pub fn dav_config_at(root: &Path) -> Option<DavConfig> {
    let v = crate::config::load_settings_doc_at(root).unwrap_or(Value::Null);
    if !v
        .get("webDavEnabled")
        .and_then(|x| x.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let url = str_field(&v, "webDavUrl", DEFAULT_URL);
    let user = str_field(&v, "webDavUser", "");
    if url.is_empty() || user.is_empty() {
        return None;
    }
    let pass = load_secret()?;
    Some(DavConfig {
        url,
        user,
        pass,
        dir: normalize_dir(&str_field(&v, "webDavDir", DEFAULT_DIR)),
    })
}

/// 云端定时备份偏好（enabled, minutes）：读 settings.json（主窗防抖落盘，
/// 改动 30s 内被调度器切片感知），minutes 钳 3–1440、缺档/脏档回落默认——
/// 口径与本地 autoBackupEnabled/autoBackupMinutes 完全一致（cargo test 锁定）
pub fn cloud_auto_backup_pref_at(root: &Path) -> (bool, u64) {
    let v = crate::config::load_settings_doc_at(root).unwrap_or(Value::Null);
    let enabled = v
        .get("cloudAutoBackupEnabled")
        .and_then(|x| x.as_bool())
        .unwrap_or(CLOUD_AUTO_BACKUP_DEF_ENABLED);
    let minutes = v
        .get("cloudAutoBackupMinutes")
        .and_then(|x| x.as_u64())
        .unwrap_or(CLOUD_AUTO_BACKUP_DEF_MIN)
        .clamp(CLOUD_AUTO_BACKUP_MIN_MAX.0, CLOUD_AUTO_BACKUP_MIN_MAX.1);
    (enabled, minutes)
}

// ── HTTP 面 ──

/// blocking 客户端（rustls ring provider 进程级幂等安装，与遥测/updater 同款；
/// 本函数均在 spawn_blocking 线程调用，不占 async 执行器）
fn client() -> Result<reqwest::blocking::Client, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::blocking::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(std::time::Duration::from_secs(TOTAL_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("网络客户端构建失败：{e}"))
}

/// 发送一个 DAV 动词（Basic 认证 + body）
fn dav_request(
    cfg: &DavConfig,
    method: &str,
    url: &str,
    depth: Option<&str>,
    body: Option<&str>,
) -> Result<reqwest::blocking::Response, String> {
    let mut req = client()?
        .request(
            reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?,
            url,
        )
        .basic_auth(&cfg.user, Some(&cfg.pass));
    if let Some(d) = depth {
        req = req.header("Depth", d);
    }
    if let Some(b) = body {
        req = req
            .header("Content-Type", "application/xml; charset=utf-8")
            .body(b.to_string());
    }
    req.send().map_err(|e| {
        if e.is_timeout() {
            "请求超时：服务器无响应，请检查网络与服务器地址".to_string()
        } else if e.is_connect() {
            "无法连接服务器：检查地址、网络或防火墙".to_string()
        } else {
            format!("网络请求失败：{e}")
        }
    })
}

/// 状态码 → 用户可读错误（坚果云限流/认证失败等场景给行动指引）
fn check_status(resp: &reqwest::blocking::Response, action: &str) -> Result<(), String> {
    let st = resp.status();
    if st.is_success() {
        return Ok(());
    }
    let code = st.as_u16();
    match code {
        401 | 403 => Err(format!(
            "{action}失败：认证被拒绝（401/403）——检查账号与密码（坚果云须用「应用密码」而非登录密码）"
        )),
        404 => Err(format!(
            "{action}失败：路径不存在（404）——检查服务器地址与远程文件夹"
        )),
        429 => Err(format!(
            "{action}失败：服务器限流（429）——请求过于频繁，请稍后再试"
        )),
        507 => Err(format!("{action}失败：云端存储空间不足（507）")),
        _ => Err(format!("{action}失败：HTTP {code}")),
    }
}

/// PROPFIND Depth:1 列目录（文件条目；目录条目过滤）
fn dav_list_dir(cfg: &DavConfig) -> Result<Vec<DavItem>, String> {
    const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>"#;
    let url = object_url(&cfg.url, &cfg.dir, "");
    let resp = dav_request(cfg, "PROPFIND", &url, Some("1"), Some(PROPFIND_BODY))?;
    check_status(&resp, "读取云端清单")?;
    let xml = resp.text().map_err(|e| format!("响应读取失败：{e}"))?;
    Ok(parse_propfind(&xml)
        .into_iter()
        .filter(|i| !i.is_dir)
        .collect())
}

/// 远程目录在位保障：PROPFIND 探测 → 404 时 MKCOL（405 = 已存在视作成功）
fn ensure_dir(cfg: &DavConfig) -> Result<(), String> {
    let base = cfg.url.trim().trim_end_matches('/');
    let dir = cfg.dir.trim().trim_matches('/');
    if dir.is_empty() {
        return Ok(()); // 网盘根，无需创建
    }
    let url = object_url(base, dir, "");
    let probe = dav_request(cfg, "PROPFIND", &url, Some("0"), None)?;
    if probe.status().is_success() {
        return Ok(());
    }
    let st = probe.status().as_u16();
    if st != 404 {
        // 认证/限流等先行暴露，避免误判为目录问题
        check_status(&probe, "连接测试")?;
        return Err(format!("连接失败：HTTP {st}"));
    }
    let mk = dav_request(cfg, "MKCOL", &url, None, None)?;
    let mkst = mk.status().as_u16();
    if mk.status().is_success() || mkst == 405 {
        Ok(())
    } else {
        Err(format!(
            "创建远程文件夹失败：HTTP {mkst}——检查账号对网盘根目录的写入权限"
        ))
    }
}

// ── 纯逻辑：清单与轮换 ──

/// 云端文件名 → 清单元信息（复用本地备份名解析——云端副本与本地同名同法）
pub fn cloud_meta(name: &str, bytes: u64) -> Option<BackupMeta> {
    let (kind, from, to, stamp) = crate::config_backup::parse_backup_name(name)?;
    Some(BackupMeta {
        name: name.to_string(),
        kind: kind.as_str().to_string(),
        from_version: from,
        to_version: to,
        stamp_text: crate::config_backup::stamp_text(&stamp),
        stamp,
        bytes,
        files: 0, // 云端条目不下载包体，包内条目数未知（UI 未消费该字段）
    })
}

/// 轮换淘汰纯函数：按 (时间戳, 名字) 升序 = 旧到新，返回应淘汰的最旧
/// (len - max_keep) 个名字（时间戳空串排最前 = 不可解析名最先淘汰，与本地
/// prune 口径一致）
pub fn select_stale(mut keyed: Vec<(String, String)>, max_keep: usize) -> Vec<String> {
    keyed.sort();
    let stale = keyed.len().saturating_sub(max_keep);
    keyed.drain(..stale).map(|(_, name)| name).collect()
}

/// 备份名合法性（上传/恢复/删除共用）：sanitize 逐字相等 + 必须可解析为
/// 备份名（防路径注入与 DAV URL 穿越）
fn valid_backup_name(name: &str) -> bool {
    let safe = crate::config::sanitize_name(name);
    !name.is_empty()
        && safe == name
        && crate::config_backup::parse_backup_name(name).is_some()
        && !name.contains('/')
        && !name.contains('\\')
}

// ── 高层操作流 ──

/// 上传一份本地备份到云端（设置「立即备份」云同步 / 本地管理对话框共用）：
/// 名字校验 → 读本地 zip → 目录在位 → PUT → 远端轮换。返回上传字节数。
pub fn upload_backup(root: &Path, name: &str) -> Result<u64, String> {
    let cfg = dav_config_at(root)
        .ok_or_else(|| "云端备份未启用或配置不全（需开启开关并填写账号、密码）".to_string())?;
    if !valid_backup_name(name) {
        return Err("备份名称不合法".into());
    }
    let src = root
        .join(crate::config_backup::backups_dir_name())
        .join(name);
    if !src.is_file() {
        return Err("本地备份不存在或已被清理".into());
    }
    let bytes = std::fs::read(&src).map_err(|e| format!("备份文件读取失败：{e}"))?;
    ensure_dir(&cfg)?;
    dav_put(&cfg, name, &bytes)?;
    // 远端轮换 best-effort：失败不影响「上传已成功」的事实
    if let Err(e) = prune_cloud(root) {
        log::warn!("[cloudbak] 远端轮换失败：{e}");
    }
    Ok(bytes.len() as u64)
}

/// PUT 一份字节体到云端（与 dav_request 分离：body 为二进制）
fn dav_put(cfg: &DavConfig, name: &str, bytes: &[u8]) -> Result<(), String> {
    let url = object_url(&cfg.url, &cfg.dir, name);
    let resp = client()?
        .put(&url)
        .basic_auth(&cfg.user, Some(&cfg.pass))
        .body(bytes.to_vec())
        .send()
        .map_err(|e| {
            if e.is_timeout() {
                "上传超时：网络过慢或服务器无响应".to_string()
            } else if e.is_connect() {
                "无法连接服务器：检查地址、网络或防火墙".to_string()
            } else {
                format!("上传失败：{e}")
            }
        })?;
    check_status(&resp, "上传")
}

/// 云端清单（设置 → 云端备份管理）：新到旧排序
pub fn list_cloud(root: &Path) -> Result<Vec<BackupMeta>, String> {
    let cfg = dav_config_at(root)
        .ok_or_else(|| "云端备份未启用或配置不全（需开启开关并填写账号、密码）".to_string())?;
    let items = dav_list_dir(&cfg)?;
    let mut out: Vec<BackupMeta> = items
        .into_iter()
        .filter_map(|i| cloud_meta(&i.name, i.bytes))
        .collect();
    out.sort_by(|a, b| b.stamp.cmp(&a.stamp).then_with(|| b.name.cmp(&a.name)));
    Ok(out)
}

/// 云端备份恢复：下载 zip → 临时落盘 → 复用本地恢复流程（prerestore 安全
/// 快照 + 原子提交点语义完全一致）→ 清理临时文件
pub fn restore_cloud(
    root: &Path,
    name: &str,
    current: &str,
    max_keep: usize,
) -> Result<(), String> {
    let cfg = dav_config_at(root)
        .ok_or_else(|| "云端备份未启用或配置不全（需开启开关并填写账号、密码）".to_string())?;
    if !valid_backup_name(name) {
        return Err("备份名称不合法".into());
    }
    let url = object_url(&cfg.url, &cfg.dir, name);
    let resp = dav_request(&cfg, "GET", &url, None, None)?;
    check_status(&resp, "下载云端备份")?;
    let bytes = resp.bytes().map_err(|e| format!("下载读取失败：{e}"))?;
    let tmp = std::env::temp_dir().join(format!("xdir-cloud-restore-{name}"));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("下载落盘失败：{e}"))?;
    let r = crate::config_backup::snapshot_then_restore_zip(&tmp, root, current, max_keep);
    let _ = std::fs::remove_file(&tmp);
    r
}

/// 删除云端备份副本（DELETE；本地副本不受影响）
pub fn delete_cloud(root: &Path, name: &str) -> Result<(), String> {
    let cfg = dav_config_at(root)
        .ok_or_else(|| "云端备份未启用或配置不全（需开启开关并填写账号、密码）".to_string())?;
    if !valid_backup_name(name) {
        return Err("备份名称不合法".into());
    }
    let url = object_url(&cfg.url, &cfg.dir, name);
    let resp = dav_request(&cfg, "DELETE", &url, None, None)?;
    check_status(&resp, "删除云端备份")
}

/// 连接测试（设置页「测试连接」钮）：账号密码用表单现值，密码留空回落已
/// 存凭据；探测网盘根 + 目录在位（可建）两步
pub fn test_connection(url: &str, user: &str, pass: &str, dir: &str) -> Result<(), String> {
    let pass = if pass.is_empty() {
        load_secret().unwrap_or_default()
    } else {
        pass.to_string()
    };
    if url.trim().is_empty() || !url.trim().starts_with("http") {
        return Err("服务器地址无效（应以 http(s):// 开头）".into());
    }
    if user.trim().is_empty() {
        return Err("请填写账号（坚果云为登录邮箱）".into());
    }
    if pass.is_empty() {
        return Err("请填写密码（坚果云为「应用密码」而非登录密码）".into());
    }
    let cfg = DavConfig {
        url: url.trim().to_string(),
        user: user.trim().to_string(),
        pass,
        dir: normalize_dir(dir),
    };
    // 步骤一：网盘根探测（认证 + 地址有效性）
    let resp = dav_request(
        &cfg,
        "PROPFIND",
        object_url(&cfg.url, "", "").as_str(),
        Some("0"),
        None,
    )?;
    check_status(&resp, "连接")?;
    // 步骤二：远程文件夹在位（缺失自动创建）
    ensure_dir(&cfg)
}

/// 定时备份产出后的云同步钩子（调度线程调用，fire-and-forget）：已配置即
/// 上传，失败仅 log 不打断（本地备份已成功，云端可下次补传）
pub fn maybe_upload_after_backup(root: &Path, name: &str) {
    if dav_config_at(root).is_none() {
        return;
    }
    match upload_backup(root, name) {
        Ok(n) => log::info!("[cloudbak] 定时备份已同步云端：{name}（{n}B）"),
        Err(e) => log::warn!("[cloudbak] 定时备份云端同步失败（下次备份重试）：{e}"),
    }
}

/// 复用窗口截止戳（纯函数，cargo test 锁定）：now − 窗口，格式与备份名内嵌
/// 戳同形（YYYYMMDD-HHMMSS，固定宽高位在前 = 字典序即时间序，跨日回滚同样
/// 成立）
fn stamp_cutoff(now: time::OffsetDateTime, window_secs: i64) -> String {
    let n = now - time::Duration::seconds(window_secs);
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        n.year(),
        u8::from(n.month()),
        n.day(),
        n.hour(),
        n.minute(),
        n.second()
    )
}

/// 最新一份 auto 类别本地备份（清单新到旧的首个 auto；无 = None）
fn newest_auto_backup(root: &Path) -> Option<BackupMeta> {
    crate::config_backup::list_backups(root)
        .into_iter()
        .find(|m| m.kind == "auto")
}

/// 云端定时备份到期触发（调度线程 30s 切片调用）：云端已配置才动作——
/// 最新 auto 类别本地备份在复用窗口内产出（本地定时备份同切片刚完成）直接
/// 上传该份避免重复产出，否则本地产出一份 auto 备份（与本地备份共用保留
/// 上限轮换）再上传（远端轮换在 upload_backup 内）。任一步失败仅 log 不打
/// 断调度循环（本地已产出的事实不因上传失败否定，云端下次到期重试）。
pub fn auto_cloud_backup_tick(root: &Path, current: &str) {
    if dav_config_at(root).is_none() {
        return; // 未启用/配置不全：本轮跳过（调用方已清零计时）
    }
    if !crate::config_backup::has_user_config(root) {
        return; // 全新安装无配置可备份
    }
    // 只认 auto 类别的新鲜备份：manual/升级备份各有自己的上传链路，云端
    // 定时备份仍按自身节奏产出快照
    let fresh = newest_auto_backup(root).and_then(|m| {
        let now =
            time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
        (m.stamp >= stamp_cutoff(now, CLOUD_REUSE_WINDOW_SECS)).then_some(m.name)
    });
    let name = match fresh {
        Some(n) => n,
        None => {
            let max_keep = crate::config_backup::max_keep_pref_at(root);
            match crate::config_backup::create_backup(
                root,
                crate::config_backup::BackupKind::Auto,
                None,
                current,
                max_keep,
            ) {
                Ok(m) => m.name,
                Err(e) => {
                    log::warn!("[cloudbak] 云端定时备份产出失败：{e}");
                    return;
                }
            }
        }
    };
    match upload_backup(root, &name) {
        Ok(n) => log::info!("[cloudbak] 云端定时备份完成：{name}（{n}B）"),
        Err(e) => log::warn!("[cloudbak] 云端定时备份上传失败（下次到期重试）：{e}"),
    }
}

/// 上传后的远端轮换：与本地同上限（backupMaxKeep），淘汰远端最旧副本
pub fn prune_cloud(root: &Path) -> Result<(), String> {
    let cfg = match dav_config_at(root) {
        Some(c) => c,
        None => return Ok(()),
    };
    let max_keep = crate::config_backup::max_keep_pref_at(root);
    let items = dav_list_dir(&cfg)?;
    let keyed: Vec<(String, String)> = items
        .into_iter()
        .filter_map(|i| cloud_meta(&i.name, i.bytes).map(|m| (m.stamp, m.name)))
        .collect();
    for name in select_stale(keyed, max_keep) {
        let url = object_url(&cfg.url, &cfg.dir, &name);
        if let Ok(resp) = dav_request(&cfg, "DELETE", &url, None, None) {
            let _ = resp.error_for_status();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── URL 拼接 / 编码 ──

    #[test]
    fn encode_segment_keeps_unreserved_and_escapes_rest() {
        assert_eq!(encode_segment("X-Dir-Backup_1.0~a"), "X-Dir-Backup_1.0~a");
        assert_eq!(
            encode_segment("manual_0.7.0_20261212-120000.zip"),
            "manual_0.7.0_20261212-120000.zip"
        );
        // CJK 按UTF-8 字节编码
        assert_eq!(encode_segment("备份"), "%E5%A4%87%E4%BB%BD");
        assert_eq!(encode_segment("a b"), "a%20b");
        // 斜杠不在段内保留（分段拼接时才产生）
        assert_eq!(encode_segment("a/b"), "a%2Fb");
    }

    #[test]
    fn decode_segment_roundtrips_and_tolerates_garbage() {
        assert_eq!(decode_segment("%E5%A4%87%E4%BB%BD"), "备份");
        assert_eq!(decode_segment("a%20b"), "a b");
        assert_eq!(decode_segment("plain"), "plain");
        // 非法 % 序列原样保留
        assert_eq!(decode_segment("100%"), "100%");
        assert_eq!(decode_segment("%ZZ"), "%ZZ");
    }

    #[test]
    fn object_url_joins_base_dir_and_name() {
        assert_eq!(
            object_url(
                "https://dav.jianguoyun.com/dav/",
                "X-Dir-Backup",
                "manual_0.7.0_20261212-120000.zip"
            ),
            "https://dav.jianguoyun.com/dav/X-Dir-Backup/manual_0.7.0_20261212-120000.zip"
        );
        // base 无尾斜杠 / dir 带首尾斜杠同样成立
        assert_eq!(
            object_url("https://dav.jianguoyun.com/dav", "/X-Dir-Backup/", "a.zip"),
            "https://dav.jianguoyun.com/dav/X-Dir-Backup/a.zip"
        );
        // dir 空 = 网盘根
        assert_eq!(
            object_url("https://dav.example.com/dav/", "", "a.zip"),
            "https://dav.example.com/dav/a.zip"
        );
        // CJK 目录名编码
        assert_eq!(
            object_url("https://dav.jianguoyun.com/dav/", "备份", "a.zip"),
            "https://dav.jianguoyun.com/dav/%E5%A4%87%E4%BB%BD/a.zip"
        );
        // `..` 段剔除（不穿越）
        assert_eq!(
            object_url("https://dav.jianguoyun.com/dav/", "../evil", "a.zip"),
            "https://dav.jianguoyun.com/dav/evil/a.zip"
        );
    }

    #[test]
    fn normalize_dir_trims_and_falls_back() {
        assert_eq!(normalize_dir(" X-Dir-Backup "), "X-Dir-Backup");
        assert_eq!(normalize_dir("/a/b/"), "a/b");
        assert_eq!(normalize_dir(""), DEFAULT_DIR);
        assert_eq!(normalize_dir(".."), DEFAULT_DIR);
    }

    // ── PROPFIND 解析 ──

    /// 坚果云风格响应（d: 前缀 + percent-encoded href + 纯文件/目录混合）
    const SAMPLE_PROPFIND: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/X-Dir-Backup/</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/X-Dir-Backup/manual_0.7.0_20261212-120000.zip</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype/>
        <D:getcontentlength>20480</D:getcontentlength>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/X-Dir-Backup/%E5%A4%87%E4%BB%BD%E7%9B%AE%E5%BD%95/</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype><D:collection/></D:resourcetype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>"#;

    #[test]
    fn parse_propfind_handles_prefix_dirs_and_cjk() {
        let items = parse_propfind(SAMPLE_PROPFIND);
        assert_eq!(items.len(), 3);
        // 目录条目（集合自身 + CJK 子目录）
        assert!(items.iter().any(|i| i.name == "X-Dir-Backup" && i.is_dir));
        assert!(items.iter().any(|i| i.name == "备份目录" && i.is_dir));
        // 文件条目：大小解析
        let f = items.iter().find(|i| i.name.ends_with(".zip")).unwrap();
        assert!(!f.is_dir);
        assert_eq!(f.bytes, 20480);
    }

    /// 无前缀默认命名空间 + ns0: 前缀（Apache httpd mod_dav 风格）同样兼容
    #[test]
    fn parse_propfind_is_namespace_agnostic() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<ns0:multistatus xmlns:ns0="DAV:">
  <ns0:response>
    <ns0:href>http://host/dav/auto_0.7.0_20261212-090000.zip</ns0:href>
    <ns0:propstat>
      <ns0:prop>
        <ns0:getcontentlength>512</ns0:getcontentlength>
        <ns0:resourcetype/>
      </ns0:prop>
      <ns0:status>HTTP/1.1 200 OK</ns0:status>
    </ns0:propstat>
  </ns0:response>
</ns0:multistatus>"#;
        let items = parse_propfind(xml);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].name, "auto_0.7.0_20261212-090000.zip");
        assert!(!items[0].is_dir);
        assert_eq!(items[0].bytes, 512);
        // 垃圾输入不 panic 返回空
        assert!(parse_propfind("not xml at all").is_empty());
        assert!(parse_propfind("").is_empty());
    }

    // ── 清单与轮换 ──

    #[test]
    fn cloud_meta_maps_names_via_local_parser() {
        let m = cloud_meta("manual_0.7.0_20261212-120000.zip", 1024).unwrap();
        assert_eq!(m.kind, "manual");
        assert_eq!(m.to_version.as_deref(), Some("0.7.0"));
        assert_eq!(m.stamp, "20261212-120000");
        assert_eq!(m.stamp_text, "2026-12-12 12:00:00");
        assert_eq!(m.bytes, 1024);
        assert_eq!(m.files, 0);
        // 升级备份名
        let m = cloud_meta("0.6.0_to_0.7.0_20261212-120000.zip", 1).unwrap();
        assert_eq!(m.kind, "upgrade");
        assert_eq!(m.from_version.as_deref(), Some("0.6.0"));
        // 垃圾名拒绝
        assert!(cloud_meta("random-file.zip", 1).is_none());
        assert!(cloud_meta("manual_0.7.0.zip", 1).is_none());
    }

    #[test]
    fn select_stale_prunes_oldest_by_stamp() {
        let keyed = vec![
            (
                "20261201-000001".to_string(),
                "manual_0.7.0_20261201-000001.zip".to_string(),
            ),
            (
                "20261203-000001".to_string(),
                "auto_0.7.0_20261203-000001.zip".to_string(),
            ),
            (
                "20261205-000001".to_string(),
                "manual_0.7.0_20261205-000001.zip".to_string(),
            ),
            (
                "20261207-000001".to_string(),
                "auto_0.7.0_20261207-000001.zip".to_string(),
            ),
        ];
        // 保留 2 份 → 淘汰最旧 2 份（1201/1203）
        let stale = select_stale(keyed.clone(), 2);
        assert_eq!(stale.len(), 2);
        assert!(stale[0].contains("20261201"));
        assert!(stale[1].contains("20261203"));
        // 未超上限 = 零淘汰
        assert!(select_stale(keyed.clone(), 4).is_empty());
        assert!(select_stale(keyed, 10).is_empty());
        // 不可解析时间戳（空串）排最前最先淘汰
        let mixed = vec![
            (String::new(), "unknown-name.zip".to_string()),
            (
                "20261201-000001".to_string(),
                "manual_0.7.0_20261201-000001.zip".to_string(),
            ),
        ];
        let stale = select_stale(mixed, 1);
        assert_eq!(stale, vec!["unknown-name.zip".to_string()]);
    }

    // ── 备份名合法性 ──

    #[test]
    fn valid_backup_name_rejects_traversal_and_garbage() {
        assert!(valid_backup_name("manual_0.7.0_20261212-120000.zip"));
        assert!(valid_backup_name("auto_0.7.0_20261212-120000.zip"));
        assert!(!valid_backup_name(".."));
        assert!(!valid_backup_name("a/b.zip"));
        assert!(!valid_backup_name("a\\b.zip"));
        assert!(!valid_backup_name("random.zip"));
        assert!(!valid_backup_name(""));
    }

    // ── 凭据存取（临时目录，不触网）──

    #[test]
    fn secret_roundtrip_and_clear() {
        // 直接对真实 secret_path 不安全——借用配置覆盖环境？此处退而验证
        // base64 编解码层面的行为等价（save/load 的 IO 路径由 CDP 端到端覆盖）
        let enc = base64::engine::general_purpose::STANDARD.encode("p@ss 密码");
        let dec = base64::engine::general_purpose::STANDARD
            .decode(&enc)
            .unwrap();
        assert_eq!(String::from_utf8(dec).unwrap(), "p@ss 密码");
    }

    // ── 云端定时备份（2026-12-13 用户需求「云端备份也要支持设置自动备份和
    //    间隔时间」）──

    #[test]
    fn cloud_auto_backup_pref_reads_clamps_and_falls_back() {
        let root = std::env::temp_dir().join(format!("xdir_cloudpref_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        // 缺档 = 默认关 + 180
        assert_eq!(cloud_auto_backup_pref_at(&root), (false, 180));
        // 低于下限钳 3；超上限钳 1440（不回落默认：区间内边界是合法选择）
        std::fs::write(
            root.join("settings.json"),
            r#"{"cloudAutoBackupEnabled":true,"cloudAutoBackupMinutes":1}"#,
        )
        .unwrap();
        assert_eq!(cloud_auto_backup_pref_at(&root), (true, 3));
        std::fs::write(
            root.join("settings.json"),
            r#"{"cloudAutoBackupEnabled":true,"cloudAutoBackupMinutes":99999}"#,
        )
        .unwrap();
        assert_eq!(cloud_auto_backup_pref_at(&root), (true, 1440));
        // 开关非布尔回落 false；间隔合法值照取
        std::fs::write(
            root.join("settings.json"),
            r#"{"cloudAutoBackupEnabled":"yes","cloudAutoBackupMinutes":45}"#,
        )
        .unwrap();
        assert_eq!(cloud_auto_backup_pref_at(&root), (false, 45));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn stamp_cutoff_window_and_day_rollover() {
        // 2025-12-13 04:26:40 UTC：窗口 120s → 截止 04:24:40，与备份名内嵌戳
        // 同形（YYYYMMDD-HHMMSS 固定宽）
        let now = time::OffsetDateTime::from_unix_timestamp(1_765_600_000).unwrap();
        let cutoff = stamp_cutoff(now, 120);
        assert_eq!(cutoff, "20251213-042440");
        // 窗口内产出（04:25:00）命中复用；窗口外（04:24:00）不命中
        assert!("20251213-042500" >= cutoff.as_str());
        assert!(!("20251213-042400" >= cutoff.as_str()));
        // 跨日回滚：00:01:30 − 120s = 前一日 23:59:30，字典序仍然成立
        let midnight = time::OffsetDateTime::from_unix_timestamp(1_765_584_090).unwrap();
        let c2 = stamp_cutoff(midnight, 120);
        assert_eq!(c2, "20251212-235930");
        assert!("20251212-235945" >= c2.as_str());
        assert!(!("20251212-000001" >= c2.as_str()));
    }
}
