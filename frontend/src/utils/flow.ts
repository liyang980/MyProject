/**
 * 将四级 `TreeNode` 转为 React Flow 的节点/边布局，供全屏导图编辑器使用。
 */
import type { Edge, Node } from "@xyflow/react";
import type { TreeNode } from "../types";
import { ensureTreeIds, splitScenarioExpected } from "./tree";

export interface MindmapNodeData extends Record<string, unknown> {
  name: string;
  level: number;
  isLeaf: boolean;
  hasWarning: boolean;
  scenario: string;
  expected: string;
  childCount: number;
  collapsed: boolean;
  width: number;
  estimatedHeight: number;
  tags: string[];
}

export type MindmapFlowNode = Node<MindmapNodeData, "mindmapNode">;

const LEVEL_X = 390;
const COLUMN_GAP = 170;
const LEAF_GAP = 42;
const BRANCH_GAP = 26;
const LEVEL_SIZE_LIMITS = [
  { min: 180, max: 220 },
  { min: 140, max: 220 },
  { min: 176, max: 300 },
  { min: 200, max: 340 },
  { min: 280, max: 420 }
];

interface NodeMetric {
  level: number;
  isLeaf: boolean;
  visibleChildren: TreeNode[];
  allChildren: TreeNode[];
  collapsed: boolean;
  scenario: string;
  expected: string;
  width: number;
  height: number;
}

export function treeToFlow(treeData: TreeNode, collapsedIds = new Set<string>()): { nodes: MindmapFlowNode[]; edges: Edge[]; tree: TreeNode } {
  // 布局分两步：先统计每个节点尺寸，再根据子树中心计算坐标。
  const tree = ensureTreeIds(treeData);
  const nodes: MindmapFlowNode[] = [];
  const edges: Edge[] = [];
  const metrics = new Map<string, NodeMetric>();
  const levelWidths: number[] = [];
  let cursorY = 0;

  const collect = (node: TreeNode, level: number) => {
    const allChildren = node.children || [];
    const collapsed = Boolean(node.id && collapsedIds.has(node.id));
    const visibleChildren = collapsed ? [] : allChildren;
    let { scenario, expected } = splitScenarioExpected(node.name);
    if (!expected && node.fullName) {
      const line = node.fullName.split("\n").find((item) => item.startsWith("预期："));
      if (line) {
        const value = line.replace(/^预期：/, "").trim();
        if (value && value !== "未提供") expected = value;
      }
    }
    const isLeaf = allChildren.length === 0;
    const { width, height } = estimateNodeSize({
      level,
      isLeaf,
      name: node.name,
      scenario,
      expected,
      collapsed,
      childCount: allChildren.length
    });
    metrics.set(node.id as string, { level, isLeaf, visibleChildren, allChildren, collapsed, scenario, expected, width, height });
    levelWidths[level] = Math.max(levelWidths[level] || 0, width);
    visibleChildren.forEach((child) => collect(child, level + 1));
  };

  collect(tree, 0);

  const xByLevel: number[] = [];
  let x = 64;
  for (let level = 0; level < levelWidths.length; level += 1) {
    xByLevel[level] = x;
    x += (levelWidths[level] || LEVEL_SIZE_LIMITS[Math.min(level, LEVEL_SIZE_LIMITS.length - 1)].min) + COLUMN_GAP;
  }

  const walk = (node: TreeNode): number => {
    const metric = metrics.get(node.id as string);
    if (!metric) return cursorY;
    const { level, visibleChildren, allChildren, collapsed, scenario, expected, isLeaf, width, height } = metric;
    let centerY: number;

    if (visibleChildren.length) {
      const childYs: number[] = [];
      visibleChildren.forEach((child, index) => {
        edges.push({
          id: `edge_${node.id}_${child.id}`,
          source: node.id as string,
          sourceHandle: "source-right",
          target: child.id as string,
          targetHandle: "target-left",
          type: "smoothstep",
          animated: false,
          style: { stroke: "#a8b6c8", strokeWidth: 1.45 },
          zIndex: 0
        });
        childYs.push(walk(child));
        if (index < visibleChildren.length - 1) cursorY += level <= 1 ? BRANCH_GAP : 10;
      });
      centerY = (childYs[0] + childYs[childYs.length - 1]) / 2;
    } else {
      centerY = cursorY + height / 2;
      cursorY += height + (isLeaf ? LEAF_GAP : BRANCH_GAP);
    }

    nodes.push({
      id: node.id as string,
      type: "mindmapNode",
      position: { x: xByLevel[level] || level * LEVEL_X, y: Math.max(24, centerY - height / 2) },
      data: {
        name: node.name,
        level,
        isLeaf,
        hasWarning: isLeaf && !expected,
        scenario,
        expected,
        childCount: allChildren.length,
        collapsed,
        width,
        estimatedHeight: height,
        tags: isLeaf ? detectTags(`${scenario} ${expected}`) : []
      }
    });
    return centerY;
  };

  walk(tree);
  return { nodes, edges, tree };
}

export function flowToTree(nodes: Node[], edges: Edge[]): TreeNode | null {
  // 保存时按 React Flow 边关系重建树，并用 y 坐标恢复同级节点顺序。
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const childIds = new Set(edges.map((edge) => edge.target));
  const root = nodes.find((node) => !childIds.has(node.id));
  if (!root) return null;

  const childrenMap = new Map<string, string[]>();
  edges.forEach((edge) => {
    const current = childrenMap.get(edge.source) || [];
    current.push(edge.target);
    childrenMap.set(edge.source, current);
  });
  childrenMap.forEach((ids) => {
    ids.sort((a, b) => (byId.get(a)?.position.y || 0) - (byId.get(b)?.position.y || 0));
  });

  const walk = (id: string): TreeNode => {
    const flowNode = byId.get(id);
    const data = flowNode?.data as Partial<MindmapNodeData> | undefined;
    const children = (childrenMap.get(id) || []).map(walk);
    return {
      id,
      name: data?.name || "未命名节点",
      children: children.length ? children : undefined
    };
  };

  return walk(root.id);
}

function estimateNodeSize({
  level,
  isLeaf,
  name,
  scenario,
  expected,
  collapsed,
  childCount
}: {
  level: number;
  isLeaf: boolean;
  name: string;
  scenario: string;
  expected: string;
  collapsed: boolean;
  childCount: number;
}) {
  // 中文字符按更宽视觉长度估算，减少节点文字溢出和频繁换行。
  const limits = LEVEL_SIZE_LIMITS[Math.min(level, LEVEL_SIZE_LIMITS.length - 1)];
  const widthText = isLeaf ? `${scenario} ${expected}` : name;
  const width = clamp(
    Math.ceil(visualLength(widthText) * (isLeaf ? 8.85 : 10.5) + (isLeaf ? 56 : 42)),
    limits.min,
    limits.max
  );

  if (isLeaf) {
    const scenarioLines = estimateLines(scenario, Math.max(16, Math.floor((width - 34) / 14)));
    const expectedLines = expected ? estimateLines(expected, Math.max(18, Math.floor((width - 34) / 12))) : 1;
    return {
      width,
      height: Math.min(144, Math.max(82, 28 + scenarioLines * 20 + expectedLines * 17))
    };
  }
  const widthChars = Math.max(8, Math.floor((width - 28) / 13));
  const lines = estimateLines(name, widthChars);
  return {
    width,
    height: Math.min(96, Math.max(52, 24 + lines * 20 + (childCount > 0 ? 16 : 0) + (collapsed ? 2 : 0)))
  };
}

function estimateLines(text: string, charsPerLine: number) {
  if (!text.trim()) return 1;
  const normalized = text.replace(/\s+/g, " ");
  return Math.max(1, Math.ceil(visualLength(normalized) / charsPerLine));
}

function visualLength(text: string) {
  return Array.from(text).reduce((sum, char) => sum + (/[\x00-\xff]/.test(char) ? 0.55 : 1), 0);
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function detectTags(text: string) {
  const tags: string[] = [];
  if (/APP|插件|推送|同步|远程/i.test(text)) tags.push("APP");
  if (/HMI|显示板|蜂鸣器|图标|按键/i.test(text)) tags.push("HMI");
  if (/边界|阈值|临界|上限|下限/i.test(text)) tags.push("边界");
  if (/异常|故障|报警|断网|断电|保护/i.test(text)) tags.push("异常");
  if (/时序|延时|等待|保持|\d+\s*(s|秒|分钟|min)/i.test(text)) tags.push("时序");
  return tags.slice(0, 2);
}
