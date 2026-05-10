/**
 * 与后端对齐的前端类型定义：测试树、解析结果、用例行、导出预览等。
 */

/** 四级测试点树节点（叶子名称常为「场景：预期」）。 */
export interface TreeNode {
  id?: string;
  name: string;
  source_ref?: string | null;
  fullName?: string;
  children?: TreeNode[] | null;
}

// 当前页面支持 Mock 和 DeepSeek 两种模式；真实团队部署通常使用 DeepSeek。
export type AIProvider = "mock" | "deepseek";

export interface ParseResult {
  task_id: string;
  source_type: string;
  text: string;
  estimated_tokens: number;
  sections: Array<{ title: string; level: number; content: string }>;
  warnings: string[];
}

export interface GenerateResponse {
  tree_data: TreeNode | null;
  raw_output: string;
  valid: boolean;
  success: boolean;
  provider: AIProvider | string;
  model: string;
  message: string;
  warnings: string[];
}

export interface ExportPreviewRow {
  // 字段名直接采用 Excel 表头，便于前后端预览和导出共用。
  key: string;
  path: number[];
  Module: string;
  Section: string;
  Folder: string;
  Title: string;
  Type: string;
  Priority: string;
  Preconditions: string;
  Steps: string;
  "Expected Result": string;
  "Execution Estimate": string;
  "Man-hour Estimate": string;
  Status?: string;
  "Quality Warnings"?: string;
}

export interface ExportPreviewResponse {
  cases: ExportPreviewRow[];
  total: number;
  priority_counts: Record<string, number>;
  empty_expected_count: number;
}

export type CasePriority = "P0-High" | "P1-Medium" | "P2-Low";
export type CaseStatus = string;

/** 工作台中的一条可编辑测试用例（由测试点展开或手工维护）。 */
export interface TestCaseItem {
  id: string;
  module: string;
  section: string;
  folder: string;
  title: string;
  type: string;
  priority: CasePriority;
  preconditions: string;
  steps: string;
  expectedResult: string;
  executionEstimate: string;
  manHourEstimate: string;
  sourcePath: string[];
  status: CaseStatus;
  qualityWarnings?: string[];
}

/** 从导图叶子提取的测试点选项，含模块归类与路径信息。 */
export interface TestPointOption {
  id: string;
  title: string;
  fullText: string;
  module: string;
  section?: string;
  group?: string;
  folder?: string;
  category: string;
  priority: CasePriority;
  path: number[];
  pathNames: string[];
  dimension?: string;
  designMethod?: string;
  description?: string;
  briefPrecondition?: string;
  briefAction?: string;
  briefExpected?: string;
  suggestedType?: string;
  suggestedPriority?: CasePriority;
  sourceRequirement?: string;
  needConfirm?: boolean;
  confirmNote?: string;
  selected?: boolean;
  moduleRecognition?: {
    testScope: string;
    primaryModule: string;
    secondaryModule: string;
    scenario: string;
    testPath: string;
    confidence: number;
    ambiguous: boolean;
    candidatePaths: Array<{
      primaryModule: string;
      secondaryModule: string;
      scenario: string;
      testPath: string;
      reason: string;
    }>;
  };
}

export interface TestPointGeneratePayload {
  // 新版两阶段生成的第一阶段入参：需求正文、补充要求、模型名。
  requirementText: string;
  extraRequirement: string;
  model: string;
}

export interface ParseSummary {
  moduleCount: number;
  testPointCount: number;
  riskWarnings: string[];
  needConfirmItems: string[];
  suggestions?: string[];
}

export interface TestPointGenerateResponse {
  moduleTree: TreeNode;
  testPoints: TestPointOption[];
  parseSummary: ParseSummary;
}

export interface TestCaseGeneratePayload {
  requirementText: string;
  extraRequirement: string;
  selectedTestPoints: TestPointOption[];
  generationConfig: {
    caseTypes: string[];
    priorityRange: string[];
    stepStyle: string;
    languageStyle: string;
    strictToRequirement: boolean;
  };
  model: string;
}

export interface TestCaseGenerateResponse {
  cases: Array<Record<string, unknown>>;
  summary?: {
    caseCount?: number;
    needConfirmCount?: number;
    message?: string;
  } | string;
}
