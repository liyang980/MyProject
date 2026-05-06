/**
 * 从测试树提取测试点并生成表格用例：优先级/类型/步骤/预期等启发式推断。
 */
import ExcelJS from "exceljs";
import type { CasePriority, ExportPreviewResponse, ExportPreviewRow, TestCaseItem, TestPointOption, TreeNode } from "../types";
import { classifyProjectModule, inferProjectCaseType } from "../config/project";
import { splitScenarioExpected } from "./tree";

const triggerWords = ["点击", "开启", "关闭", "设置", "切换", "修改", "断开", "恢复", "断电", "上电", "等待", "拔插", "触发", "下发指令"];

export function buildCaseListFromTree(tree: TreeNode): TestCaseItem[] {
  return buildCaseListFromTestPoints(extractTestPoints(tree));
}

export function extractTestPoints(tree: TreeNode): TestPointOption[] {
  // 从导图叶子节点抽取测试点，保留路径用于后续生成 Folder 和模块筛选。
  const points: TestPointOption[] = [];
  const walk = (node: TreeNode, pathNames: string[], indexPath: number[]) => {
    if (node.children?.length) {
      node.children.forEach((child, index) => walk(child, [...pathNames, node.name], [...indexPath, index]));
      return;
    }

    const { scenario, expected } = splitTitleExpected(node.name);
    const names = [...pathNames, node.name];
    const fullText = `${names.join(" > ")} ${expected}`;
    const classified = classifyProjectModule(fullText);
    const moduleRecognition = classified.recognition;

    points.push({
      id: `tp_${indexPath.join("_") || "root"}`,
      title: scenario || node.name,
      fullText: node.name,
      module: classified.module,
      category: classified.subModule,
      priority: inferPriority(fullText),
      path: indexPath,
      pathNames: [classified.module, classified.subModule, classified.scenario, scenario || node.name],
      moduleRecognition
    });
  };
  walk(tree, [], []);
  return points;
}

export function buildCaseListFromTestPoints(points: TestPointOption[]): TestCaseItem[] {
  // Mock/兜底用例生成：真实 DeepSeek 结果会从 API 返回后再归一化。
  return points.map((point, index) => {
    const { scenario, expected } = splitTitleExpected(point.fullText);
    const title = scenario || point.title;
    const recognition = point.moduleRecognition || classifyProjectModule(`${point.pathNames.join(" ")} ${point.fullText}`).recognition;
    const folder = recognition.testPath;
    const text = `${folder} ${title} ${expected}`;
    const steps = inferSteps(title, folder, point.category);

    return {
      id: `case_${index + 1}_${point.path.join("_")}`,
      module: recognition.primaryModule,
      section: recognition.secondaryModule,
      folder,
      title,
      type: inferCaseType(text),
      priority: inferPriority(text),
      preconditions: inferPreconditions(text),
      steps,
      expectedResult: inferExpectedResult(expected || title, steps),
      executionEstimate: "3m",
      manHourEstimate: "3m",
      sourcePath: point.path.map(String),
      status: "待确认"
    };
  });
}

export function buildCaseListFromTreeLegacy(tree: TreeNode): TestCaseItem[] {
  return buildCaseListFromTree(tree);
}

export function splitTitleExpected(value: string) {
  const byUtil = splitScenarioExpected(value);
  if (byUtil.expected) return byUtil;
  const normalized = value.replace(/：/g, ":");
  const index = normalized.indexOf(":");
  if (index < 0) return { scenario: value.trim(), expected: "" };
  return { scenario: normalized.slice(0, index).trim(), expected: normalized.slice(index + 1).trim() };
}

export function inferPriority(text: string): CasePriority {
  if (/故障|报警|告警|异常|断电|断网|边界|互斥|保护|通信异常|升级失败|同步规则/i.test(text)) return "P0-High";
  if (/APP|App|HMI|显示板|状态同步|功能实现|时序逻辑|推送|小爱|自动化|快捷卡片|OTA/i.test(text)) return "P1-Medium";
  if (/UI|文案|展示|提示语|显示文案/i.test(text)) return "P2-Low";
  return "P1-Medium";
}

export function inferCaseType(text: string) {
  return inferProjectCaseType(text);
}

export function inferPreconditions(text: string) {
  if (/APP|App|插件|推送|状态同步|远程|米家|小爱|自动化|快捷卡片/i.test(text)) return "冰箱已上电并联网，APP 已绑定设备";
  if (/HMI|显示板|显示|蜂鸣器|按键|显控板|组合键/i.test(text)) return "冰箱已上电，显示板工作正常";
  if (/OTA|升级|版本/i.test(text)) return "冰箱已联网，当前版本满足升级前置条件";
  if (/NFC/i.test(text)) return "冰箱已上电，NFC板工作正常";
  if (/制冰|制冰机/i.test(text)) return "冰箱已上电，制冰机处于可用状态";
  if (/断电/i.test(text)) return "冰箱当前处于目标运行状态，支持断电重启测试";
  if (/断网|网络/i.test(text)) return "冰箱已绑定 APP，当前网络连接正常";
  return "冰箱已上电，设备处于正常运行状态";
}

export function inferSteps(title: string, folder: string, category: string) {
  const text = `${folder} ${category} ${title}`;
  if (/小爱|语音/.test(text)) return ["打开小爱同学", "下发冰箱控制语音指令", "观察冰箱和 APP 状态"].map(numberLine).join("\n");
  if (/推送|提醒/.test(text)) return ["进入目标测试状态", "触发推送条件", "查看 APP 消息提醒"].map(numberLine).join("\n");
  if (/显示板|HMI|按键|组合键|解锁/.test(text)) return ["确认显示板处于正常显示状态", `执行与“${title}”对应的按键或状态触发动作`, "观察显示屏状态"].map(numberLine).join("\n");
  if (/OTA|升级/.test(text)) return ["进入 OTA 升级入口", "触发升级或异常升级条件", "等待升级流程结束并检查版本"].map(numberLine).join("\n");
  if (/断网/.test(text)) return ["确认设备联网且 APP 已绑定", "断开网络连接", "恢复网络并观察状态同步"].map(numberLine).join("\n");
  if (/断电/.test(text)) return ["确认冰箱处于目标运行状态", "执行断电并重新上电", "观察功能恢复状态"].map(numberLine).join("\n");
  return ["进入对应功能页面或测试状态", `按测试点描述执行具体操作`, "观察设备、APP、显示板状态是否符合预期"].map(numberLine).join("\n");
}

export function inferExpectedResult(rawExpected: string, stepsText: string) {
  const expected = rawExpected.trim() || "功能执行成功，状态显示与规格一致";
  const steps = stepsText.split("\n").filter(Boolean);
  const triggerIndexes = findTriggerStepIndexes(steps);
  const indexes = triggerIndexes.length ? triggerIndexes : [steps.length || 1];
  return indexes.map((index) => `${index}. ${expected}`).join("\n");
}

export function findTriggerStepIndex(steps: string[]) {
  return findTriggerStepIndexes(steps)[0] || steps.length || 1;
}

export function findTriggerStepIndexes(steps: string[]) {
  return steps
    .map((step, index) => ({ step, index: index + 1 }))
    .filter(({ step }) => triggerWords.some((word) => step.includes(word)))
    .map(({ index }) => index);
}

export function analyzeCaseQuality(cases: TestCaseItem[]) {
  // 前端质量检查只提示风险，不阻断用户查看、编辑或导出。
  const titleCounts = new Map<string, number>();
  cases.forEach((item) => titleCounts.set(item.title, (titleCounts.get(item.title) || 0) + 1));
  const missingPreconditions = cases.filter((item) => !item.preconditions.trim()).length;
  const missingSteps = cases.filter((item) => !item.steps.trim()).length;
  const missingExpected = cases.filter((item) => !item.expectedResult.trim()).length;
  const numberingMismatch = cases.filter((item) => !expectedMatchesSteps(item.steps, item.expectedResult)).length;
  const duplicateTitle = cases.filter((item) => (titleCounts.get(item.title) || 0) > 1).length;
  const missingAppSync = cases.filter((item) => /APP|App|推送|远程|米家/.test(caseText(item)) && !/同步|推送|状态|恢复/.test(item.expectedResult)).length;
  const missingHmiCheck = cases.filter((item) => /HMI|显示板|显示|蜂鸣器|按键/i.test(caseText(item)) && !/显示|蜂鸣器|按键|图标|同步/.test(item.expectedResult)).length;

  return {
    missingPreconditions,
    missingSteps,
    missingExpected,
    numberingMismatch,
    duplicateTitle,
    missingAppSync,
    missingHmiCheck,
    totalIssues: missingPreconditions + missingSteps + missingExpected + numberingMismatch + duplicateTitle + missingAppSync + missingHmiCheck
  };
}

export function casesToPreview(cases: TestCaseItem[]): ExportPreviewResponse {
  const rows = cases.map(caseToExportRow);
  return {
    cases: rows,
    total: rows.length,
    priority_counts: {
      "P0-High": cases.filter((item) => item.priority === "P0-High").length,
      "P1-Medium": cases.filter((item) => item.priority === "P1-Medium").length,
      "P2-Low": cases.filter((item) => item.priority === "P2-Low").length
    },
    empty_expected_count: cases.filter((item) => !item.expectedResult.trim()).length
  };
}

export function caseToExportRow(item: TestCaseItem, index = 0): ExportPreviewRow {
  return {
    key: `${index}`,
    path: item.sourcePath.map((value) => Number(value)).filter((value) => !Number.isNaN(value)),
    Module: item.module,
    Section: item.section,
    Folder: item.folder,
    Title: item.title,
    Type: item.type,
    Priority: item.priority,
    Preconditions: item.preconditions,
    Steps: item.steps,
    "Expected Result": item.expectedResult,
    "Execution Estimate": item.executionEstimate,
    "Man-hour Estimate": item.manHourEstimate,
    Status: item.status,
    "Quality Warnings": item.qualityWarnings?.join("\n") || ""
  };
}

export async function exportCasesAsExcel(cases: TestCaseItem[]) {
  // Excel 表头必须与平台交付格式保持一致，且导出为标准 xlsx。
  const headers = ["Module", "Section", "Folder", "Title", "Type", "Priority", "Preconditions", "Steps", "Expected Result", "Execution Estimate", "Man-hour Estimate", "Status", "Quality Warnings"];
  const rows = cases.map(caseToExportRow);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Sheet1");
  sheet.addRow(headers);
  rows.forEach((row) => {
    sheet.addRow(headers.map((header) => String(row[header as keyof ExportPreviewRow] ?? "")));
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  const widths = [16, 18, 30, 36, 18, 14, 38, 42, 50, 18, 18, 14, 34];
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  sheet.eachRow((row, rowIndex) => {
    row.eachCell((cell, colNumber) => {
      cell.alignment = { vertical: "top", wrapText: [7, 8, 9, 13].includes(colNumber) };
    });
    if (rowIndex > 1) {
      const maxLines = Math.max(...[7, 8, 9, 13].map((col) => String(row.getCell(col).value || "").split("\n").length));
      row.height = Math.max(18, Math.min(130, maxLines * 16));
    }
  });
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "冰箱软件测试用例.xlsx";
  anchor.click();
  URL.revokeObjectURL(url);
}

function numberLine(step: string, index: number) {
  return `${index + 1}. ${step}`;
}

function expectedMatchesSteps(stepsText: string, expectedText: string) {
  if (!stepsText.trim() || !expectedText.trim()) return false;
  const stepNumbers = new Set((stepsText.match(/^\d+[.、]/gm) || []).map((item) => item.replace(/[.、]/, "")));
  const expectedNumbers = (expectedText.match(/^\d+[.、]/gm) || []).map((item) => item.replace(/[.、]/, ""));
  return expectedNumbers.length > 0 && expectedNumbers.every((item) => stepNumbers.has(item));
}

function caseText(item: TestCaseItem) {
  return `${item.folder} ${item.title} ${item.preconditions} ${item.steps} ${item.expectedResult}`;
}
