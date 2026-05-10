/**
 * ECharts 树图展示测试点结构；支持全文/摘要模式、关键词高亮与展开深度控制。
 */
import ReactECharts from "echarts-for-react";
import { Button, Empty, Space } from "antd";
import { Expand, FoldHorizontal, LocateFixed, Maximize } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ECharts } from "echarts";
import type { TreeNode } from "../types";
import { annotatePaths, splitScenarioExpected } from "../utils/tree";

type MindMapMode = "full" | "summary";

interface Props {
  tree: TreeNode | null;
  keyword: string;
  onSelectPath: (path: number[]) => void;
  mode?: MindMapMode;
  showHeader?: boolean;
  initialDepth?: number;
  fitSignal?: number;
}

const branchPalette = [
  { main: "#3B82F6", soft: "#DBEAFE", pale: "#EFF6FF" },
  { main: "#16A34A", soft: "#DCFCE7", pale: "#F0FDF4" },
  { main: "#F97316", soft: "#FFEDD5", pale: "#FFF7ED" },
  { main: "#8B5CF6", soft: "#EDE9FE", pale: "#F5F3FF" },
  { main: "#06B6D4", soft: "#CFFAFE", pale: "#ECFEFF" },
  { main: "#EC4899", soft: "#FCE7F3", pale: "#FDF2F8" }
];

export default function MindMapTree({ tree, keyword, onSelectPath, mode = "full", showHeader = true, initialDepth, fitSignal }: Props) {
  // ECharts 实例保存在 ref 中，用于外部触发适应视图、居中和尺寸重算。
  const chartRef = useRef<ReactECharts>(null);
  const [internalDepth, setInternalDepth] = useState(initialDepth ?? 4);
  const [activeSourceRef, setActiveSourceRef] = useState<string | null>(null);
  const depth = initialDepth ?? internalDepth;

  const displayTree = useMemo(() => {
    // 摘要模式会压缩叶子，只展示每个模块下的代表性测试点。
    if (!tree) return null;
    const normalized = annotatePaths(tree);
    return mode === "summary" ? buildSummaryMindmap(normalized) : normalized;
  }, [mode, tree]);
  const previewTree = useMemo(
    () => (displayTree ? decoratePreviewTree(displayTree, 0, keyword, mode, 0, branchPalette[0].main, activeSourceRef) : null),
    [activeSourceRef, displayTree, keyword, mode]
  );

  useEffect(() => {
    if (initialDepth !== undefined) setInternalDepth(initialDepth);
  }, [initialDepth]);

  useEffect(() => {
    // 解析后或容器尺寸变化时延迟 resize，避免图表在隐藏/刚渲染时计算到 0 宽高。
    const timer = window.setTimeout(() => {
      const instance = chartRef.current?.getEchartsInstance();
      instance?.resize();
      instance?.dispatchAction({ type: "restore" });
    }, 90);
    return () => window.clearTimeout(timer);
  }, [fitSignal, previewTree]);

  if (!tree || !previewTree) {
    return <Empty className="empty-map" description="生成后将在这里展示测试点导图" />;
  }

  const compact = mode === "summary";
  const option = {
    tooltip: {
      trigger: "item",
      triggerOn: "mousemove",
      backgroundColor: "#ffffff",
      borderColor: "#cbd5e1",
      textStyle: { color: "#0f172a" },
      formatter: (params: { data?: PreviewNode }) =>
        `<div style="max-width:520px;white-space:pre-wrap;line-height:1.6">${formatTooltip(params.data)}</div>`
    },
    series: [
      {
        type: "tree",
        data: [previewTree],
        left: compact ? 28 : 64,
        right: compact ? 104 : 220,
        top: compact ? 24 : 58,
        bottom: compact ? 22 : 64,
        orient: "LR",
        roam: true,
        scaleLimit: compact ? { min: 0.4, max: 1.5 } : { min: 0.35, max: 1.7 },
        symbol: "roundRect",
        symbolSize: compact ? [2, 2] : [16, 10],
        expandAndCollapse: true,
        initialTreeDepth: depth,
        nodeGap: compact ? 18 : 48,
        edgeForkPosition: compact ? "44%" : "54%",
        lineStyle: { color: "rgba(100, 116, 139, 0.34)", width: compact ? 1.05 : 1.45, curveness: compact ? 0.34 : 0.56 },
        label: {
          position: "left",
          verticalAlign: "middle",
          align: compact ? "left" : "right",
          width: compact ? 156 : 180,
          overflow: compact ? "break" : "truncate",
          color: "#0f172a",
          fontSize: compact ? 12 : 12,
          lineHeight: compact ? 16 : 18,
          backgroundColor: "#ffffff",
          borderColor: "#dde6f3",
          borderWidth: 1,
          borderRadius: compact ? 8 : 8,
          padding: compact ? [6, 9] : [8, 10],
          formatter: labelFormatter,
          rich: compact ? summaryRichLabel : richLabel
        },
        leaves: {
          label: {
            position: "right",
            align: "left",
            width: compact ? 238 : 360,
            overflow: compact ? "break" : "truncate",
            lineOverflow: "truncate",
            backgroundColor: "#ffffff",
            formatter: labelFormatter,
            rich: compact ? summaryRichLabel : richLabel
          }
        },
        emphasis: {
          focus: "descendant",
          lineStyle: { color: "#3b82f6", width: 2 }
        },
        animationDuration: 220,
        animationDurationUpdate: 220
      }
    ]
  };

  const instance = () => chartRef.current?.getEchartsInstance() as ECharts | undefined;

  return (
    <div className={`tree-preview-shell ${compact ? "summary-tree-shell" : ""}`}>
      {showHeader && (
        <div className="tree-titlebar">
          <div>
            <h2>测试点导图</h2>
            <p>从左到右查看功能模块、子功能、测试类别与测试点</p>
          </div>
          <Space className="tree-preview-tools" wrap>
            <Button size="small" icon={<Expand size={14} />} onClick={() => setInternalDepth(4)}>
              展开全部
            </Button>
            <Button size="small" icon={<FoldHorizontal size={14} />} onClick={() => setInternalDepth(1)}>
              折叠全部
            </Button>
            <Button
              size="small"
              icon={<Maximize size={14} />}
              onClick={() => {
                instance()?.resize();
                instance()?.dispatchAction({ type: "restore" });
              }}
            >
              适应屏幕
            </Button>
            <Button size="small" icon={<LocateFixed size={14} />} onClick={() => instance()?.dispatchAction({ type: "restore" })}>
              居中显示
            </Button>
          </Space>
        </div>
      )}
      <ReactECharts
        ref={chartRef}
        option={option}
        className="tree-chart"
        notMerge
        onEvents={{
          click: (params: { data?: { source_ref?: string } }) => {
            const rawPath = params.data?.source_ref;
            setActiveSourceRef(rawPath || null);
            if (rawPath !== undefined) {
              onSelectPath(rawPath ? rawPath.split(".").filter(Boolean).map(Number) : []);
            }
          },
          mouseover: (params: { data?: { source_ref?: string } }) => {
            setActiveSourceRef(params.data?.source_ref || null);
          },
          mouseout: () => {
            setActiveSourceRef(null);
          },
          dblclick: (params: { data?: { source_ref?: string } }) => {
            const rawPath = params.data?.source_ref;
            if (rawPath !== undefined) {
              onSelectPath(rawPath ? rawPath.split(".").filter(Boolean).map(Number) : []);
            }
          }
        }}
      />
    </div>
  );
}

interface PreviewNode extends TreeNode {
  level?: number;
  scenario?: string;
  expected?: string;
  isLeaf?: boolean;
  matched?: boolean;
  subtreeMatched?: boolean;
  activePath?: boolean;
  tags?: string[];
  tooltipDetails?: TooltipDetails;
  fullName?: string;
  displayName?: string;
  itemStyle?: Record<string, string | number>;
  lineStyle?: Record<string, string | number>;
  label?: Record<string, unknown>;
}

interface SummaryNode extends TreeNode {
  fullName?: string;
}

function buildSummaryMindmap(tree: TreeNode): SummaryNode {
  // 摘要导图限制每个模块的展示数量，保证首页三栏布局里仍能读清。
  const modules = (tree.children || []).slice(0, 6);
  const singleModule = modules.length === 1;
  return {
    id: `${tree.id || "root"}-summary`,
    name: "冰箱软件测试点",
    fullName: tree.name,
    source_ref: tree.source_ref,
    children: modules.map((module, moduleIndex) => buildSummaryModule(module, moduleIndex, singleModule))
  };
}

function buildSummaryModule(module: TreeNode, moduleIndex: number, singleModule: boolean): SummaryNode {
  const directChildren = module.children || [];
  const groups = directChildren.length ? directChildren.slice(0, 4) : collectLeafNodes(module).slice(0, 4);
  return {
    id: `${module.id || module.source_ref || `module-${moduleIndex}`}-summary`,
    name: summaryText(module.name),
    fullName: module.name,
    source_ref: singleModule ? "__single_module__" : module.source_ref,
    children: groups.map((group, groupIndex) => buildSummaryGroup(group, groupIndex, `${moduleIndex}`))
  };
}

function buildSummaryGroup(group: TreeNode, groupIndex: number, prefix: string): SummaryNode {
  const leaves = collectLeafNodes(group).slice(0, 4);
  const keywordNodes = leaves.length ? leaves : (group.children || []).slice(0, 4);
  return {
    id: `${group.id || group.source_ref || `group-${prefix}-${groupIndex}`}-summary`,
    name: summaryText(group.name),
    fullName: group.name,
    source_ref: group.source_ref,
    children: keywordNodes.map((leaf, leafIndex) => ({
      id: `${leaf.id || leaf.source_ref || `leaf-${prefix}-${groupIndex}-${leafIndex}`}-summary`,
      name: summaryText(leaf.name),
      fullName: leaf.name,
      source_ref: leaf.source_ref,
      children: null
    }))
  };
}

function collectLeafNodes(node: TreeNode): TreeNode[] {
  if (!node.children?.length) return [node];
  return node.children.flatMap((child) => collectLeafNodes(child));
}

function summaryText(value: string) {
  const { scenario } = splitScenarioExpected(value);
  return (scenario || value)
    .replace(/^\d+([.)、-])?\s*/, "")
    .replace(/预期[:：].*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decoratePreviewTree(
  node: TreeNode,
  level: number,
  keyword: string,
  mode: MindMapMode,
  branchIndex: number,
  inheritedColor: string,
  activeSourceRef: string | null
): PreviewNode {
  // 给 ECharts 节点补充颜色、匹配状态和 tooltip 所需信息，不改动原始树。
  const summarySingleModule = mode === "summary" && level === 1 && Boolean(node.source_ref === "__single_module__");
  const branch = branchPalette[branchIndex % branchPalette.length];
  const branchColor = level === 1 && !summarySingleModule ? branch.main : inheritedColor;
  const children = node.children?.map((child, index) => {
    const nextBranch = level === 0 ? index : summarySingleModule ? index : branchIndex;
    const nextColor = summarySingleModule ? branchPalette[index % branchPalette.length].main : branchColor;
    return decoratePreviewTree(child, level + 1, keyword, mode, nextBranch, nextColor, activeSourceRef);
  });
  const isLeaf = !children?.length;
  const { scenario, expected } = splitScenarioExpected(node.name);
  const fullName = (node as SummaryNode).fullName || node.name;
  const displayName = mode === "summary" ? node.name : node.name;
  const needle = keyword.trim().toLowerCase();
  const matched = Boolean(needle && fullName.toLowerCase().includes(needle));
  const subtreeMatched = matched || Boolean(children?.some((child) => child.subtreeMatched));
  const activeMatched = Boolean(activeSourceRef && (node.source_ref === activeSourceRef || children?.some((child) => child.activePath)));
  const faded = Boolean((needle && !subtreeMatched) || (activeSourceRef && !activeMatched));
  const color = faded ? "#cbd5e1" : branchColor;
  const backgroundColor = getNodeBackground(level, mode, branchIndex, matched || activeMatched);
  const parsed = parseFullNameDetails(fullName);
  const tags = isLeaf ? detectTags(`${scenario} ${expected} ${fullName}`, mode, parsed).slice(0, 2) : [];

  return {
    ...node,
    name: displayName,
    children,
    level,
    scenario: mode === "summary" ? summaryText(scenario || node.name) : scenario,
    expected,
    isLeaf,
    matched,
    subtreeMatched,
    activePath: activeMatched,
    tags,
    tooltipDetails: parsed,
    fullName,
    displayName,
    itemStyle: { color, borderColor: color },
    lineStyle: {
      color: faded ? "rgba(203, 213, 225, 0.42)" : transparentize(branchColor, mode === "summary" ? 0.34 : 0.72),
      width: activeMatched ? 1.9 : mode === "summary" ? 1.05 : 1.35,
      curveness: mode === "summary" ? 0.34 : 0.56
    },
    label: {
      borderColor: matched || activeMatched ? "#f59e0b" : faded ? "#d7dee8" : level === 0 ? "#1d4ed8" : transparentize(branchColor, 0.52),
      backgroundColor,
      color: level === 0 && mode === "summary" ? "#ffffff" : faded ? "#94a3b8" : "#0f172a",
      width: estimatePreviewWidth(displayName, level, isLeaf, mode),
      shadowColor: matched ? "rgba(245, 158, 11, 0.22)" : "rgba(15, 23, 42, 0.035)",
      shadowBlur: matched || activeMatched ? 8 : isLeaf && mode === "summary" ? 5 : 2
    }
  };
}

function getNodeBackground(level: number, mode: MindMapMode, branchIndex: number, matched: boolean) {
  if (matched) return "#fff7ed";
  if (mode !== "summary") {
    const colors = ["#dbeafe", "#ecfdf5", "#ffffff", "#f5f3ff", "#ffffff"];
    return colors[Math.min(level, colors.length - 1)];
  }
  if (level === 0) return "#3b82f6";
  if (level === 1) return branchPalette[branchIndex % branchPalette.length].soft;
  if (level === 2) return branchPalette[branchIndex % branchPalette.length].pale;
  return "#ffffff";
}

function labelFormatter(params: { data?: PreviewNode }) {
  const data = params.data;
  if (!data) return "";
  if (data.level === 0) return `{root|${escapeRich(data.name)}}`;
  if (data.isLeaf) {
    const tagText = data.tags?.length ? `{tag|${escapeRich(data.tags.join("  "))}}\n` : "";
    const title = `{scene|${escapeRich(data.scenario || data.displayName || data.name)}}`;
    if (data.expected) return `${tagText}${title}\n{expected|${escapeRich(summaryExpected(data.expected))}}`;
    return `${tagText}${title}`;
  }
  return `{node|${escapeRich(data.name)}}`;
}

interface TooltipDetails {
  title: string;
  precondition: string;
  action: string;
  expected: string;
  dimension: string;
  designMethod: string;
}

function parseFullNameDetails(value: string): TooltipDetails {
  const lines = value.split("\n").map((item) => item.trim()).filter(Boolean);
  const get = (label: string) => {
    const line = lines.find((item) => item.startsWith(`${label}：`) || item.startsWith(`${label}:`));
    return line ? line.replace(new RegExp(`^${label}[：:]\\s*`), "").trim() : "";
  };
  const { scenario, expected } = splitScenarioExpected(lines[0] || value);
  return {
    title: scenario || lines[0] || value,
    precondition: get("前置"),
    action: get("触发"),
    expected: get("预期") || expected,
    dimension: get("维度"),
    designMethod: get("方法") || get("设计方法"),
  };
}

function formatTooltip(data?: PreviewNode) {
  // tooltip 里展示完整信息，弥补节点标签被截断的阅读成本。
  if (!data) return "";
  const details = data.tooltipDetails || parseFullNameDetails(data.fullName || data.name || "");
  const rows = [
    ["标题", details.title || data.name],
    ["维度", details.dimension],
    ["设计方法", details.designMethod],
    ["前置", details.precondition],
    ["触发", details.action],
    ["预期", details.expected],
  ].filter(([, value]) => value && value !== "未提供");
  return rows.map(([label, value]) => `<b>${escapeHtml(label)}：</b>${escapeHtml(value)}`).join("<br/>");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRich(value: string) {
  return escapeHtml(value).replace(/[{}]/g, "");
}

function detectTags(text: string, mode: MindMapMode, details?: TooltipDetails) {
  const tags: string[] = [];
  const dimension = normalizeTag(details?.dimension || text.match(/维度[:：]\s*([^\n]+)/)?.[1] || "");
  const method = normalizeTag(details?.designMethod || text.match(/(?:设计方法|方法)[:：]\s*([^\n]+)/)?.[1] || "");
  if (dimension) tags.push(dimension);
  if (method && method !== dimension) tags.push(method);
  if (mode === "summary" && tags.length >= 2) return tags.slice(0, 2);
  if (/APP|App|推送|同步|远程/i.test(text)) tags.push("APP");
  if (/HMI|显示|蜂鸣器|图标|按键/i.test(text)) tags.push("HMI");
  if (/边界|阈值|临界|上限|下限/i.test(text)) tags.push("边界");
  if (/异常|故障|报警|告警|断网|断电|保护/i.test(text)) tags.push("异常");
  if (/时序|延时|等待|保持|\d+\s*(s|秒|分钟|min)/i.test(text)) tags.push("时序");
  return Array.from(new Set(tags)).slice(0, 2);
}

function normalizeTag(value: string) {
  const text = value.trim();
  if (!text || text === "未提供") return "";
  if (/边界/.test(text)) return "边界";
  if (/异常|无效|错误/.test(text)) return "异常";
  if (/状态迁移/.test(text)) return "状态";
  if (/功能路径/.test(text)) return "功能";
  if (/UI|文案|图标|显示/.test(text)) return "UI";
  if (/多端|同步|一致/.test(text)) return "同步";
  if (/可靠|稳定/.test(text)) return "稳定";
  return trimText(text, 6);
}

function summaryExpected(value: string) {
  return trimText(value.replace(/^预期[:：]\s*/, ""), 22);
}

function transparentize(hex: string, alpha: number) {
  const normalized = hex.replace("#", "");
  if (normalized.length !== 6) return hex;
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function estimatePreviewWidth(text: string, level: number, isLeaf: boolean, mode: MindMapMode) {
  if (mode === "summary") {
    const limits = isLeaf
      ? { min: 220, max: 260 }
      : [
          { min: 130, max: 156 },
          { min: 140, max: 180 },
          { min: 150, max: 190 },
          { min: 150, max: 190 }
        ][Math.min(level, 3)];
    return clamp(Math.ceil(visualLength(text) * (isLeaf ? 7.8 : 8.4) + (isLeaf ? 42 : 28)), limits.min, limits.max);
  }

  const limits = isLeaf
    ? { min: 280, max: 420 }
    : [
        { min: 180, max: 220 },
        { min: 140, max: 220 },
        { min: 160, max: 260 },
        { min: 140, max: 220 }
      ][Math.min(level, 3)];
  return clamp(Math.ceil(visualLength(text) * (isLeaf ? 8.2 : 10.5) + (isLeaf ? 44 : 42)), limits.min, limits.max);
}

function trimText(text: string, max: number) {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}...` : chars.join("");
}

function visualLength(text: string) {
  return Array.from(text).reduce((sum, char) => sum + (/[\x00-\xff]/.test(char) ? 0.55 : 1), 0);
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

const richLabel = {
  root: {
    fontSize: 12,
    fontWeight: 700,
    color: "#ffffff",
    lineHeight: 18
  },
  node: {
    fontSize: 12,
    fontWeight: 600,
    color: "#0f172a",
    lineHeight: 20
  },
  scene: {
    fontSize: 12,
    fontWeight: 700,
    color: "#0f172a",
    lineHeight: 19
  },
  expected: {
    fontSize: 11,
    color: "#64748b",
    lineHeight: 17
  },
  missing: {
    fontSize: 11,
    color: "#c2410c",
    lineHeight: 17
  },
  tag: {
    fontSize: 10,
    color: "#3b82f6",
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 4,
    padding: [2, 5],
    lineHeight: 18
  }
};

const summaryRichLabel = {
  root: {
    fontSize: 13,
    fontWeight: 800,
    color: "#ffffff",
    lineHeight: 18
  },
  node: {
    fontSize: 12,
    fontWeight: 700,
    color: "#0f172a",
    lineHeight: 17
  },
  scene: {
    fontSize: 12,
    fontWeight: 650,
    color: "#0f172a",
    lineHeight: 16
  },
  expected: {
    fontSize: 10,
    color: "#64748b",
    lineHeight: 15
  },
  missing: {
    fontSize: 10,
    color: "#c2410c",
    lineHeight: 14
  },
  tag: {
    fontSize: 10,
    color: "#3b82f6",
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 4,
    padding: [1, 5],
    lineHeight: 15
  }
};
