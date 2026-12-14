import type { OOS_REASONS, SpecialReport } from "../contracts.ts";
import type { Text } from "./common.tsx";

export function reasonLabel(reason: (typeof OOS_REASONS)[number], t: Text) {
  return {
    curved: t("主要墙体为曲面或明显非正交", "Curved or non-orthogonal main walls"),
    levels: t("多层地面或天花无法分开", "Inseparable floor or ceiling levels"),
    open: t("开放区域缺少闭合边界", "Open area without a clear boundary"),
    evidence: t("关键结构证据不足", "Insufficient structural evidence"),
    other: t("其他原因", "Other reason"),
  }[reason];
}

export function reportLabel(report: SpecialReport, t: Text) {
  return report.kind === "doorway"
    ? t("门洞交界", "Doorway viewpoint")
    : "OOS · " + reasonLabel(report.reason, t);
}
