/**
 * 测试树在前端的不可变更新工具：按路径/ID 增删改、导出 Markdown、
 * 叶子「场景：预期」拆分、导出前结构校验与简单质量统计。
 */
import type { ExportPreviewRow, TreeNode } from "../types";

export function cloneTree(tree: TreeNode): TreeNode {
  return JSON.parse(JSON.stringify(tree)) as TreeNode;
}

export function createNodeId(): string {
  return `node_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function ensureTreeIds(tree: TreeNode): TreeNode {
  // 导图编辑器依赖稳定 id；这里顺手去重，避免模型返回重复 id。
  const used = new Set<string>();
  const walk = (node: TreeNode): TreeNode => {
    let id = node.id || createNodeId();
    while (used.has(id)) id = createNodeId();
    used.add(id);
    return {
      id,
      name: node.name,
      source_ref: node.source_ref,
      fullName: node.fullName,
      children: node.children?.map(walk)
    };
  };
  return walk(cloneTree(tree));
}

export function getNodeByPath(tree: TreeNode, path: number[]): TreeNode {
  let current = tree;
  for (const index of path) {
    current = current.children?.[index] as TreeNode;
  }
  return current;
}

export function updateNode(tree: TreeNode, path: number[], updater: (node: TreeNode) => void): TreeNode {
  const next = cloneTree(tree);
  updater(getNodeByPath(next, path));
  return next;
}

export function deleteNode(tree: TreeNode, path: number[]): TreeNode {
  const next = cloneTree(tree);
  const parent = getNodeByPath(next, path.slice(0, -1));
  parent.children = (parent.children || []).filter((_, index) => index !== path[path.length - 1]);
  return next;
}

export function addChild(tree: TreeNode, path: number[]): TreeNode {
  return updateNode(tree, path, (node) => {
    node.children = node.children || [];
    node.children.push({ id: createNodeId(), name: "新节点" });
  });
}

export function addSibling(tree: TreeNode, path: number[]): TreeNode {
  const next = cloneTree(tree);
  const parent = getNodeByPath(next, path.slice(0, -1));
  parent.children = parent.children || [];
  parent.children.splice(path[path.length - 1] + 1, 0, { id: createNodeId(), name: "新节点" });
  return next;
}

export function findPathById(tree: TreeNode, id: string): number[] | null {
  const walk = (node: TreeNode, path: number[]): number[] | null => {
    if (node.id === id) return path;
    for (let index = 0; index < (node.children || []).length; index += 1) {
      const found = walk((node.children || [])[index], [...path, index]);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []);
}

export function getNodeById(tree: TreeNode, id: string): TreeNode | null {
  const path = findPathById(tree, id);
  return path ? getNodeByPath(tree, path) : null;
}

export function updateNodeById(tree: TreeNode, id: string, updater: (node: TreeNode) => void): TreeNode {
  const path = findPathById(tree, id);
  if (!path) return tree;
  return updateNode(tree, path, updater);
}

export function deleteNodeById(tree: TreeNode, id: string): TreeNode {
  const path = findPathById(tree, id);
  if (!path || path.length === 0) return tree;
  return deleteNode(tree, path);
}

export function addChildById(tree: TreeNode, id: string): { tree: TreeNode; newId: string } {
  const newId = createNodeId();
  const next = updateNodeById(tree, id, (node) => {
    node.children = node.children || [];
    node.children.push({ id: newId, name: "新节点" });
  });
  return { tree: next, newId };
}

export function addSiblingById(tree: TreeNode, id: string): { tree: TreeNode; newId: string } {
  const path = findPathById(tree, id);
  if (!path || path.length === 0) return { tree, newId: id };
  const newId = createNodeId();
  const next = cloneTree(tree);
  const parent = getNodeByPath(next, path.slice(0, -1));
  parent.children = parent.children || [];
  parent.children.splice(path[path.length - 1] + 1, 0, { id: newId, name: "新节点" });
  return { tree: next, newId };
}

export function annotatePaths(tree: TreeNode): TreeNode {
  const walk = (node: TreeNode, path: number[]): TreeNode => ({
    ...node,
    source_ref: node.source_ref ?? path.join("."),
    children: node.children?.map((child, index) => walk(child, [...path, index]))
  });
  return walk(tree, []);
}

export function countLeaves(tree: TreeNode): number {
  if (!tree.children?.length) return 1;
  return tree.children.reduce((sum, child) => sum + countLeaves(child), 0);
}

export function toMarkdown(tree: TreeNode): string {
  const lines: string[] = [];
  const walk = (node: TreeNode, depth: number) => {
    lines.push(`${"  ".repeat(depth)}- ${node.name}`);
    node.children?.forEach((child) => walk(child, depth + 1));
  };
  walk(tree, 0);
  return lines.join("\n");
}

export function splitScenarioExpected(name: string): { scenario: string; expected: string } {
  const index = Math.max(name.lastIndexOf("："), name.lastIndexOf(":"));
  if (index < 0) return { scenario: name.trim(), expected: "" };
  return {
    scenario: name.slice(0, index).trim(),
    expected: name.slice(index + 1).trim()
  };
}

export function joinScenarioExpected(scenario: string, expected: string): string {
  return `${scenario.trim()}：${expected.trim()}`;
}

export function getPathNames(tree: TreeNode, path: number[]): string[] {
  const names = [tree.name];
  let current = tree;
  for (const index of path) {
    current = current.children?.[index] as TreeNode;
    if (current) names.push(current.name);
  }
  return names;
}

export function getPathNamesById(tree: TreeNode, id: string): string[] {
  const path = findPathById(tree, id);
  return path ? getPathNames(tree, path) : [tree.name];
}

export function flattenForPreview(tree: TreeNode): ExportPreviewRow[] {
  // 将四级树拍平成导出预览行，字段名与后端/Excel 表头保持一致。
  const rows: ExportPreviewRow[] = [];
  const walk = (node: TreeNode, namePath: string[], indexPath: number[]) => {
    if (node.children?.length) {
      node.children.forEach((child, index) => walk(child, [...namePath, node.name], [...indexPath, index]));
      return;
    }
    const [module = "", section = "", folder = ""] = namePath.slice(1, 4);
    const { scenario, expected } = splitScenarioExpected(node.name);
    rows.push({
      key: `${rows.length}`,
      path: indexPath,
      Module: module,
      Section: section,
      Folder: folder,
      Title: `${module}>${section}-${scenario}`,
      Type: "Functionality",
      Priority: "P0 - High",
      Preconditions: "冰箱已上电并绑定 APP",
      Steps: scenarioToSteps(scenario),
      "Expected Result": expected,
      "Execution Estimate": "2.0m",
      "Man-hour Estimate": "3.0m"
    });
  };
  walk(tree, [], []);
  return rows;
}

export function scenarioToSteps(scenario: string): string {
  const parts = scenario
    .replace(/；/g, ";")
    .replace(/。/g, ";")
    .split(";")
    .map((part: string) => part.trim().replace(/^[，,；;。]+|[，,；;。]+$/g, ""))
    .filter(Boolean);
  const steps = parts.length ? parts : [scenario.trim()];
  return steps.map((step: string, index: number) => `${index + 1}. ${step}`).join("\n");
}

export function analyzeQuality(tree: TreeNode) {
  // 质量检查是启发式提示：用于暴露缺口，不阻断用户继续编辑或导出。
  const rows = flattenForPreview(tree);
  const actionWords = ["点击", "打开", "关闭", "进入", "退出", "断电", "上电", "拔插", "设置", "等待", "保持", "触发"];
  const expectedWords = ["应", "显示", "推送", "响", "停止", "恢复", "保持", "降至", "不触发", "同步", "报警"];
  const textOf = (row: ExportPreviewRow) => `${row.Title} ${row.Steps} ${row["Expected Result"]}`;
  return {
    total: rows.length,
    missingExpected: rows.filter((row) => !row["Expected Result"]).length,
    missingAction: rows.filter((row) => !actionWords.some((word) => row.Steps.includes(word))).length,
    missingExpectedKeyword: rows.filter((row) => !expectedWords.some((word) => row["Expected Result"].includes(word))).length,
    missingAppSync: rows.filter((row) => !/APP|米家|推送|同步|远程/.test(textOf(row))).length,
    missingBoundary: rows.filter((row) => !/边界|阈值|前一秒|后一秒|\d+\s*(s|秒|分钟|分)/i.test(textOf(row))).length
  };
}

export function coverageStats(tree: TreeNode) {
  const rows = flattenForPreview(tree);
  const count = (regexp: RegExp) => rows.filter((row) => regexp.test(`${row.Folder} ${row.Title} ${row.Steps} ${row["Expected Result"]}`)).length;
  return {
    app: count(/APP|米家|推送|同步|远程/),
    hmi: count(/HMI|显示|图标|蜂鸣|按键|灯/),
    boundary: count(/边界|异常|故障|阈值|开路|断网|超时/),
    timing: count(/时序|延时|等待|保持|\d+\s*(s|秒|分钟|分)/i),
    power: count(/断电|上电|掉电|恢复/),
  };
}

export function validateExportTree(tree: TreeNode): string[] {
  // 导出前校验四级结构，叶子节点必须能拆出「场景：预期」。
  const problems: string[] = [];
  const walk = (node: TreeNode, depth: number, path: string[]) => {
    const nextPath = [...path, node.name || "(未命名)"];
    if (depth > 4) {
      problems.push(`层级超过四级：${nextPath.join(" > ")}`);
      return;
    }
    if (node.children?.length) {
      if (depth === 4) problems.push(`第 4 层节点不能再有子节点：${nextPath.join(" > ")}`);
      node.children.forEach((child) => walk(child, depth + 1, nextPath));
      return;
    }
    if (depth < 4) problems.push(`叶子节点层级不足四级：${nextPath.join(" > ")}`);
    if (!node.name.includes("：") && !node.name.includes(":")) problems.push(`叶子节点缺少冒号用于拆分预期结果：${nextPath.join(" > ")}`);
  };
  tree.children?.forEach((child) => walk(child, 1, [tree.name]));
  return problems;
}
