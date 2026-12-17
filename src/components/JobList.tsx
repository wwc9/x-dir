// 任务卡列表（灵动岛展开面板，2026-10-15 从旧左下角 JobCenter 迁移）：
// 逐条任务 = 进度条 + 暂停/继续（仅 copy/move）+ 取消；展开开关在 stores/jobs
// （灵动岛 pill 与这里共享）。完成/失败经 toast + 灵动岛回执播报（stores/jobs）。
import { ProgressBar } from "@blueprintjs/core";
import { t } from "../lib/i18n";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Eraser,
  FileDown,
  FileMinus,
  FilePlus,
  FileText,
  FileType,
  FolderInput,
  Grid3x3,
  Images,
  Lock,
  LockOpen,
  Merge,
  Minimize2,
  Pause,
  Play,
  Replace,
  RotateCw,
  Scaling,
  Scissors,
  Sheet,
  Stamp,
  Table,
  TableProperties,
  Trash2,
  X,
} from "lucide-react";

import { JOB_LABELS } from "../lib/island";
import { etaSeconds, etaText } from "../lib/jobsEta";
import { fileNameOf } from "../lib/path";
import { DENSITY } from "../lib/tokens";
import { useJobs, type JobInfo, type JobMode } from "../stores/jobs";
import { AppIcon } from "./AppIcon";

/** 任务类别 → 图标（标签文字在 lib/island 的 JOB_LABELS 单源） */
const MODE_ICONS: Record<JobMode, typeof Copy> = {
  copy: Copy,
  move: FolderInput,
  delete: Trash2,
  pdfmerge: FileText,
  pdfsplit: Scissors,
  pdfwatermark: FileText,
  pdfextract: FileDown,
  pdfremove: FileMinus,
  pdfrotate: RotateCw,
  pdfcompress: Minimize2,
  pdfinsertblank: FilePlus,
  pdfencrypt: Lock,
  pdfdecrypt: LockOpen,
  pdftopng: Images,
  officetopdf: FileText,
  cleanmeta: Eraser,
  officetotext: FileType,
  convertenc: Replace,
  converteol: Replace,
  split: Scissors,
  combine: Merge,
  mergecsv: Table,
  mergetexts: Merge,
  mergexlsx: TableProperties,
  xlsxsplits: Sheet,
  zip: Archive,
  extract: ArchiveRestore,
  imgcompress: Minimize2,
  imgwatermark: Stamp,
  imgconvert: Replace,
  imgresize: Scaling,
  imgmontage: Grid3x3,
};

/** 任务整体进度：优先按字节，无字节总量按文件数；两者皆无 = 不确定态 */
function fractionOf(j: JobInfo): number | null {
  if (j.totalBytes > 0) return j.doneBytes / j.totalBytes;
  if (j.totalFiles > 0) return j.doneFiles / j.totalFiles;
  return null;
}

function percentText(j: JobInfo): string {
  // 排队/暂停是独立状态：覆盖百分比显示，让任务卡一眼可辨
  if (j.phase === "queued") return t("排队中");
  if (j.phase === "paused") return t("已暂停");
  const f = fractionOf(j);
  return f === null ? "…" : `${Math.min(100, Math.round(f * 100))}%`;
}

function JobRow({ job }: { job: JobInfo }) {
  const Icon = MODE_ICONS[job.mode];
  // ETA：每次进度事件驱动重渲染，现场取 now 即可（无需定时器；
  // 100ms 聚合的 job-progress 频率足以让估算肉眼平滑）
  const eta =
    job.phase === "running"
      ? etaSeconds(job.startedAt, fractionOf(job), job.phase, Date.now())
      : null;
  return (
    <div className="np-job-row">
      <span className="np-job-icon">
        <AppIcon icon={Icon} size={DENSITY.iconSm} />
      </span>
      <div className="np-job-main">
        <div className="np-job-line">
          <span className="np-job-label">{t(JOB_LABELS[job.mode])}</span>
          <span className="np-job-file np-ellipsis">
            {job.currentPath ? fileNameOf(job.currentPath) : t("准备中…")}
          </span>
          {eta !== null && (
            <span className="np-job-eta">{t("剩余 {t}", { t: etaText(eta) })}</span>
          )}
          <span className="np-job-pct">{percentText(job)}</span>
        </div>
      </div>
      {(job.mode === "copy" || job.mode === "move") && job.phase !== "queued" && (
        <button
          className="np-job-cancel"
          style={{ gridArea: "pause" }}
          data-tip={t(job.phase === "paused" ? "继续任务" : "暂停任务")}
          onClick={(e) => {
            e.stopPropagation(); // 岛内嵌套（方案 A）：冒泡会误触岛的点击=收起
            job.phase === "paused"
              ? useJobs.getState().resume(job.jobId)
              : useJobs.getState().pause(job.jobId);
          }}
        >
          <AppIcon icon={job.phase === "paused" ? Play : Pause} size={DENSITY.iconXs} />
        </button>
      )}
      <button
        className="np-job-cancel"
        style={{ gridArea: "cancel" }}
        data-tip={t("取消任务")}
        onClick={(e) => {
          e.stopPropagation(); // 同上：不冒泡到岛
          useJobs.getState().cancel(job.jobId);
        }}
      >
        <AppIcon icon={X} size={DENSITY.iconXs} />
      </button>
      {/* 进度条独占第二行（grid-area bar）：与文字行共边满贴（2026-12-17
          用户核准「JobList 双行均满贴无空旷」——条嵌在文字列内时左右缘与
          文字行错位 = 三套缩进轴的拼贴感） */}
      <ProgressBar
        className="np-job-bar"
        stripes={false}
        value={fractionOf(job) ?? undefined}
      />
    </div>
  );
}

/** 展开面板：有活动任务才渲染内容（调用方控制开合时机） */
export function JobList() {
  const order = useJobs((s) => s.order);
  const jobs = useJobs((s) => s.jobs);
  if (!order.length) return null;
  const list = order.map((id) => jobs[id]).filter(Boolean);
  return (
    <div className="np-joblist">
      {list.map((j) => (
        <JobRow key={j.jobId} job={j} />
      ))}
    </div>
  );
}
