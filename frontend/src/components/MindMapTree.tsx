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
  { main: "#2563EB", soft: "#DBEAFE", pale: "#EFF6FF" },
  { main: "#16A34A", soft: "#DCFCE7", pale: "#F0FDF4" },
  { main: "#F97316", soft: "#FFEDD5", pale: "#FFF7ED" },
  { main: "#8B5CF6", soft: "#EDE9FE", pale: "#F5F3FF" },
  { main: "#06B6D4", soft: "#CFFAFE", pale: "#ECFEFF" },
  { main: "#EC4899", soft: "#FCE7F3", pale: "#FDF2F8" }
];

export default function MindMapTree({ tree, keyword, onSelectPath, mode = "full", showHeader = true, initialDepth, fitSignal }: Props) {
  const chartRef = useRef<ReactECharts>(null);
  const [internalDepth, setInternalDepth] = useState(initialDepth ?? 4);
  const depth = initialDepth ?? internalDepth;

  const displayTree = useMemo(() => {
    if (!tree) return null;
    const normalized = annotatePaths(tree);
    return mode === "summary" ? buildSummaryMindmap(normalized) : normalized;
  }, [mode, tree]);
  const previewTree = useMemo(
    () => (displayTree ? decoratePreviewTree(displayTree, 0, keyword, mode, 0, branchPalette[0].main) : null),
    [displayTree, keyword, mode]
  );

  useEffect(() => {
    if (initialDepth !== undefined) setInternalDepth(initialDepth);
  }, [initialDepth]);

  useEffect(() => {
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
        `<div style="max-width:520px;white-space:normal;line-height:1.6">${escapeHtml(params.data?.fullName || params.data?.name || "")}</div>`
    },
    series: [
      {
        type: "tree",
        data: [previewTree],
        left: compact ? 52 : 64,
        right: compact ? 248 : 220,
        top: compact ? 26 : 58,
        bottom: compact ? 24 : 64,
        orient: "LR",
        roam: true,
        symbol: "roundRect",
        symbolSize: compact ? [8, 6] : [16, 10],
        expandAndCollapse: true,
        initialTreeDepth: depth,
        nodeGap: compact ? 22 : 48,
        edgeForkPosition: compact ? "38%" : "54%",
        lineStyle: { color: "#a8b6c8", width: compact ? 1.45 : 1.45, curveness: 0.56 },
        label: {
          position: "left",
          verticalAlign: "middle",
          align: "right",
          width: compact ? 108 : 180,
          overflow: "truncate",
          color: "#0f172a",
          fontSize: compact ? 11 : 12,
          lineHeight: compact ? 15 : 18,
          backgroundColor: "#ffffff",
          borderColor: "#cbd5e1",
          borderWidth: 1,
          borderRadius: compact ? 7 : 8,
          padding: compact ? [4, 7] : [8, 10],
          formatter: labelFormatter,
          rich: compact ? summaryRichLabel : richLabel
        },
        leaves: {
          label: {
            position: "right",
            align: "left",
            width: compact ? 122 : 360,
            overflow: "truncate",
            lineOverflow: "truncate",
            backgroundColor: "#ffffff",
            formatter: labelFormatter,
            rich: compact ? summaryRichLabel : richLabel
          }
        },
        emphasis: {
          focus: "descendant",
          lineStyle: { color: "#2563eb", width: 2 }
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
            if (rawPath !== undefined) {
              onSelectPath(rawPath ? rawPath.split(".").filter(Boolean).map(Number) : []);
            }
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
  tags?: string[];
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
  const modules = (tree.children || []).slice(0, 6);
  const singleModule = modules.length === 1;
  return {
    id: `${tree.id || "root"}-summary`,
    name: "冰箱测试点体系",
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
    name: trimText(summaryText(module.name), 8),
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
    name: trimText(summaryText(group.name), 10),
    fullName: group.name,
    source_ref: group.source_ref,
    children: keywordNodes.map((leaf, leafIndex) => ({
      id: `${leaf.id || leaf.source_ref || `leaf-${prefix}-${groupIndex}-${leafIndex}`}-summary`,
      name: trimText(summaryText(leaf.name), 14),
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

function decoratePreviewTree(node: TreeNode, level: number, keyword: string, mode: MindMapMode, branchIndex: number, inheritedColor: string): PreviewNode {
  const summarySingleModule = mode === "summary" && level === 1 && Boolean(node.source_ref === "__single_module__");
  const branch = branchPalette[branchIndex % branchPalette.length];
  const branchColor = level === 1 && !summarySingleModule ? branch.main : inheritedColor;
  const children = node.children?.map((child, index) => {
    const nextBranch = level === 0 ? index : summarySingleModule ? index : branchIndex;
    const nextColor = summarySingleModule ? branchPalette[index % branchPalette.length].main : branchColor;
    return decoratePreviewTree(child, level + 1, keyword, mode, nextBranch, nextColor);
  });
  const isLeaf = !children?.length;
  const { scenario, expected } = splitScenarioExpected(node.name);
  const fullName = (node as SummaryNode).fullName || node.name;
  const displayName = mode === "summary" ? node.name : node.name;
  const needle = keyword.trim().toLowerCase();
  const matched = Boolean(needle && fullName.toLowerCase().includes(needle));
  const subtreeMatched = matched || Boolean(children?.some((child) => child.subtreeMatched));
  const faded = Boolean(needle && !subtreeMatched);
  const color = faded ? "#cbd5e1" : branchColor;
  const backgroundColor = getNodeBackground(level, mode, branchIndex, matched);

  return {
    ...node,
    name: displayName,
    children,
    level,
    scenario: mode === "summary" ? trimText(scenario || node.name, 14) : scenario,
    expected,
    isLeaf,
    matched,
    subtreeMatched,
    tags: mode === "summary" ? [] : isLeaf ? detectTags(`${scenario} ${expected}`) : [],
    fullName,
    displayName,
    itemStyle: { color, borderColor: color },
    lineStyle: { color: faded ? "#d7dee8" : branchColor, width: mode === "summary" ? 1.5 : 1.35, curveness: 0.56 },
    label: {
      borderColor: matched ? "#f59e0b" : faded ? "#cbd5e1" : color,
      backgroundColor,
      color: level === 0 && mode === "summary" ? "#ffffff" : faded ? "#94a3b8" : "#0f172a",
      width: estimatePreviewWidth(displayName, level, isLeaf, mode),
      shadowColor: matched ? "rgba(245, 158, 11, 0.22)" : "rgba(15, 23, 42, 0.035)",
      shadowBlur: matched ? 8 : 2
    }
  };
}

function getNodeBackground(level: number, mode: MindMapMode, branchIndex: number, matched: boolean) {
  if (matched) return "#fff7ed";
  if (mode !== "summary") {
    const colors = ["#dbeafe", "#ecfdf5", "#ffffff", "#f5f3ff", "#ffffff"];
    return colors[Math.min(level, colors.length - 1)];
  }
  if (level === 0) return "#2563eb";
  if (level === 1) return branchPalette[branchIndex % branchPalette.length].soft;
  if (level === 2) return branchPalette[branchIndex % branchPalette.length].pale;
  return "#ffffff";
}

function labelFormatter(params: { data?: PreviewNode }) {
  const data = params.data;
  if (!data) return "";
  if (data.level === 0) return `{root|${escapeRich(data.name)}}`;
  if (data.isLeaf) {
    const tagText = data.tags?.length ? `{tag|${data.tags.join(" · ")}}\n` : "";
    if (!data.tags?.length && data.displayName) return `{scene|${escapeRich(data.displayName)}}`;
    const expected = data.expected ? `{expected|${escapeRich(data.expected)}}` : "{missing|缺少预期结果}";
    return `${tagText}{scene|${escapeRich(data.scenario || data.name)}}\n${expected}`;
  }
  return `{node|${escapeRich(data.name)}}`;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRich(value: string) {
  return escapeHtml(value).replace(/[{}]/g, "");
}

function detectTags(text: string) {
  const tags: string[] = [];
  if (/APP|App|推送|同步|远程/i.test(text)) tags.push("APP");
  if (/HMI|显示|蜂鸣器|图标|按键/i.test(text)) tags.push("HMI");
  if (/边界|阈值|临界|上限|下限/i.test(text)) tags.push("边界");
  if (/异常|故障|报警|告警|断网|断电|保护/i.test(text)) tags.push("异常");
  if (/时序|延时|等待|保持|\d+\s*(s|秒|分钟|min)/i.test(text)) tags.push("时序");
  return tags.slice(0, 2);
}

function estimatePreviewWidth(text: string, level: number, isLeaf: boolean, mode: MindMapMode) {
  if (mode === "summary") {
    const limits = isLeaf
      ? { min: 92, max: 146 }
      : [
          { min: 118, max: 140 },
          { min: 82, max: 118 },
          { min: 88, max: 132 },
          { min: 92, max: 146 }
        ][Math.min(level, 3)];
    return clamp(Math.ceil(visualLength(text) * 7.6 + 24), limits.min, limits.max);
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
    color: "#2563eb",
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
    fontSize: 12,
    fontWeight: 700,
    color: "#ffffff",
    lineHeight: 17
  },
  node: {
    fontSize: 11,
    fontWeight: 700,
    color: "#0f172a",
    lineHeight: 16
  },
  scene: {
    fontSize: 10,
    fontWeight: 600,
    color: "#0f172a",
    lineHeight: 15
  },
  expected: {
    fontSize: 10,
    color: "#64748b",
    lineHeight: 14
  },
  missing: {
    fontSize: 10,
    color: "#c2410c",
    lineHeight: 14
  },
  tag: {
    fontSize: 9,
    color: "#2563eb",
    backgroundColor: "#eff6ff",
    borderColor: "#bfdbfe",
    borderWidth: 1,
    borderRadius: 4,
    padding: [1, 4],
    lineHeight: 14
  }
};
