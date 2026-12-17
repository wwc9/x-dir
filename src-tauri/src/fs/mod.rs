pub mod analyze;
pub mod archive;
pub mod cache;
pub mod cloud;
pub mod entry;
pub mod filetools;
pub mod listing;
pub mod matcher;
#[cfg(all(test, windows))] // 占用溯源真机探针（#[ignore] 手跑，不入 CI/产物）
mod occupancy_probe;
pub mod overlay;
pub mod path;
pub mod search;
pub mod sevenzip;
pub mod sort;
pub mod textops;
pub mod xlsx;
pub mod xlsx_split;
pub mod xlsx_style;
#[cfg(all(test, windows))] // 压缩真机基准（#[ignore] 手跑，环境变量指定源）
mod zip_bench;
