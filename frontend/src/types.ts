/**
 * 与后端对齐的前端类型定义：测试树、解析结果、用例行、导出预览等。
 */

/** 四级测试点树节点（叶子名称常为「场景：预期」）。 */
export interface TreeNode {
  id?: string;
  name: string;
  source_ref?: string | null;
  children?: TreeNode[] | null;
}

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
}

export interface ExportPreviewResponse {
  cases: ExportPreviewRow[];
  total: number;
  priority_counts: Record<string, number>;
  empty_expected_count: number;
}

export type CasePriority = "P0-High" | "P1-Medium" | "P2-Low";
export type CaseStatus = "待确认" | "已确认" | "已修改";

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
}

/** 从导图叶子提取的测试点选项，含模块归类与路径信息。 */
export interface TestPointOption {
  id: string;
  title: string;
  fullText: string;
  module: string;
  category: string;
  priority: CasePriority;
  path: number[];
  pathNames: string[];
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
