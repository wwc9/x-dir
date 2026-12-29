// 根级错误边界（诊断日志 2026-12-29 的兜底）：React 渲染 / 生命周期抛错而
// 无边界接住 = 整棵树卸载、窗口白屏、零线索。此处接住后：错误入诊断时间线
// （Error 级 + 组件栈）并给出可恢复的说明——「重新加载界面」；诊断环形缓冲
// 在 Rust 进程内，重载不丢，之后仍可从 设置 → 诊断日志 导出报告。
// 只接渲染期错误（事件处理器 / 异步代码里的异常由 lib/diag 的全局钩子记）。

import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@blueprintjs/core";

import { t } from "../lib/i18n";
import { diagLog, flushDiag } from "../lib/diag";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class DiagErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    diagLog(
      "E",
      "react",
      `render crash: ${error.name}: ${error.message} ⏎ ${(info.componentStack ?? "").trim()}`,
    );
    void flushDiag();
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="np-crash">
        <div className="np-crash-title">{t("界面出现异常")}</div>
        <div className="np-crash-msg">{this.state.error.message}</div>
        <div className="np-crash-note">
          {t("此次异常已记入诊断日志。重新加载界面后，可在 设置 → 诊断日志 导出报告发给开发者。")}
        </div>
        <Button size="small" intent="primary" text={t("重新加载界面")} onClick={() => window.location.reload()} />
      </div>
    );
  }
}
