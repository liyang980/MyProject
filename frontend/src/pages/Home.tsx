/**
 * 冰箱软件测试用例平台主页面：规格解析、测试点导图/列表、用例生成与导出。
 * 数据流为「上传/粘贴 → 后端解析与 LLM 生成树 → 本地编辑与用例展开 → 导出」；
 * 导图与用例列表会写入 localStorage 以便刷新后恢复。
 */
import { Alert, Button, Cascader, Checkbox, Drawer, Dropdown, Empty, Input, Layout, Modal, Popconfirm, Radio, Select, Segmented, Space, Statistic, Switch, Table, Tag, Tooltip, Upload, message } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { UploadProps } from "antd";
import { AlertTriangle, Bot, CheckCircle2, Clock3, Copy, Download, FileSpreadsheet, FileText, Layers3, Lightbulb, ListChecks, Maximize2, Search, Snowflake, UploadCloud } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Key, type ReactNode } from "react";
import { clearAuthToken } from "../api/auth";
import { downloadExcel, exportMarkdown, parseFile, parseText, previewExcel } from "../api/client";
import { generateTestCases, generateTestPoints } from "../api/testGeneration";
import MindMapEditor from "../components/MindMapEditor";
import MindMapTree from "../components/MindMapTree";
import NodeEditor from "../components/NodeEditor";
import type { AIProvider, CasePriority, ExportPreviewResponse, ExportPreviewRow, ParseResult, TestCaseItem, TestPointOption, TreeNode } from "../types";
import { CASE_GENERATION_PROMPT_TEMPLATE, CASE_TYPE_OPTIONS, COMMON_CASE_TYPES, DEFAULT_MOCK_TEST_POINTS, PROJECT_MODULES, TEST_SCOPE, SPEC_PARSE_PROMPT_TEMPLATE, buildProjectTreeFromTestPoints, moduleCascaderOptions } from "../config/project";
import { analyzeCaseQuality, buildCaseListFromTestPoints, buildCaseListFromTree, casesToPreview, exportCasesAsExcel, extractTestPoints } from "../utils/cases";
import { analyzeQuality, countLeaves, coverageStats, ensureTreeIds, toMarkdown, validateExportTree } from "../utils/tree";

type AppModule = "spec" | "cases" | "cases_old" | "exports" | "settings";
type ParseStatus = "idle" | "loading" | "success" | "error";
type ViewMode = "map" | "list";
type TestPointViewMode = "mindmap" | "list";
type CasePreviewFocus = "base" | "steps";

/** 本地存储：当前测试点树（JSON） */
const STORAGE_KEY = "fridge-testpoint-tree";
/** 本地存储：用例工作台行数据 */
const CASE_STORAGE_KEY = "fridge-test-cases";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const moduleTabs: Array<{ key: AppModule; label: string }> = [
  { key: "spec", label: "规格解析" },
  { key: "cases", label: "用例生成" },
  { key: "exports", label: "导出记录（预留）" },
  { key: "settings", label: "设置" }
];

const statusMeta: Record<ParseStatus, { label: string; color: string; text: string }> = {
  idle: { label: "未解析", color: "default", text: "上传或粘贴规格书后，点击 AI解析规格书 开始识别测试模块、关键规则和测试点结构。" },
  loading: { label: "解析中", color: "processing", text: "AI正在识别控制逻辑、状态切换、异常场景和测试点结构，请稍候..." },
  success: { label: "解析成功", color: "success", text: "解析完成，已识别测试模块、关键规则和测试点结构。" },
  error: { label: "解析失败", color: "error", text: "AI解析失败，请检查 API Key、网络连接或稍后重试。" }
};

export default function Home() {
  // 页面采用单页工作台结构：规格解析、用例生成、导出预留、设置共用同一份状态。
  const [activeModule, setActiveModule] = useState<AppModule>("spec");
  const [text, setText] = useState("");
  const [customPrompt, setCustomPrompt] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [parseStatus, setParseStatus] = useState<ParseStatus>("idle");
  const [parseDuration, setParseDuration] = useState<number | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [apiTestPoints, setApiTestPoints] = useState<TestPointOption[]>([]);
  const [apiParseSummary, setApiParseSummary] = useState<{ moduleCount: number; testPointCount: number; riskWarnings: string[]; needConfirmItems: string[]; suggestions?: string[] } | null>(null);
  const [selectedPath, setSelectedPath] = useState<number[] | null>(null);
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>("map");
  const [testPointViewMode, setTestPointViewMode] = useState<TestPointViewMode>("mindmap");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exportPreview, setExportPreview] = useState<ExportPreviewResponse | null>(null);
  const [listPreview, setListPreview] = useState<ExportPreviewResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [aiProvider, setAiProvider] = useState<AIProvider>("deepseek");
  const [apiConnected, setApiConnected] = useState<boolean | null>(null);
  const [summaryDepth, setSummaryDepth] = useState(3);
  const [summaryFitSignal, setSummaryFitSignal] = useState(0);
  const [summaryExpanded, setSummaryExpanded] = useState(true);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [caseList, setCaseList] = useState<TestCaseItem[]>([]);
  const [selectedCaseIds, setSelectedCaseIds] = useState<Key[]>([]);
  const [editingCase, setEditingCase] = useState<TestCaseItem | null>(null);
  const [caseDraft, setCaseDraft] = useState<TestCaseItem | null>(null);
  const [caseKeyword, setCaseKeyword] = useState("");
  const [caseModuleFilter, setCaseModuleFilter] = useState<string>("all");
  const [casePriorityFilter, setCasePriorityFilter] = useState<string>("all");
  const [caseTypeFilter, setCaseTypeFilter] = useState<string>("all");
  const [caseIssueFilter, setCaseIssueFilter] = useState<string>("all");
  const [caseRange, setCaseRange] = useState("all");
  const [caseTypeOption, setCaseTypeOption] = useState("all");
  const [priorityStrategy, setPriorityStrategy] = useState("auto");
  const [stepMode, setStepMode] = useState("concise");
  const [testObject, setTestObject] = useState("冰箱主控软件 V1.0");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(COMMON_CASE_TYPES);
  const [selectedPriorities, setSelectedPriorities] = useState<CasePriority[]>(["P0-High", "P1-Medium", "P2-Low"]);
  const [templateType, setTemplateType] = useState("standard");
  const [textStyle, setTextStyle] = useState("spec");
  const [testPointGroupMode, setTestPointGroupMode] = useState<"module" | "priority">("module");
  const [selectedTestPointIds, setSelectedTestPointIds] = useState<string[]>([]);
  const [expandedTestModules, setExpandedTestModules] = useState<string[]>([]);
  const [coverageMode, setCoverageMode] = useState("full");
  const [dedupeCases, setDedupeCases] = useState(true);
  const [autoPreconditions, setAutoPreconditions] = useState(true);
  const [autoExpected, setAutoExpected] = useState(true);
  const [consistencyCheck, setConsistencyCheck] = useState(true);
  const [strategyExpanded, setStrategyExpanded] = useState(false);
  const [previewCaseId, setPreviewCaseId] = useState<string | null>(null);
  const [previewDraftCase, setPreviewDraftCase] = useState<TestCaseItem | null>(null);
  const [previewEditing, setPreviewEditing] = useState(false);
  const [previewPanelOpen, setPreviewPanelOpen] = useState(false);
  const [previewFocus, setPreviewFocus] = useState<CasePreviewFocus>("base");
  const [caseGenerating, setCaseGenerating] = useState(false);
  const [qualityModalOpen, setQualityModalOpen] = useState(false);
  const [selectedSpecTestPointIds, setSelectedSpecTestPointIds] = useState<string[]>([]);
  const [excludedSpecTestPointIds, setExcludedSpecTestPointIds] = useState<string[]>([]);
  const [testPointOverrides, setTestPointOverrides] = useState<Record<string, Partial<TestPointOption>>>({});
  const [testPointDrawerOpen, setTestPointDrawerOpen] = useState(false);
  const [activeTestPoint, setActiveTestPoint] = useState<TestPointOption | null>(null);
  const [testPointDraft, setTestPointDraft] = useState<TestPointOption | null>(null);
  const [testPointModuleFilter, setTestPointModuleFilter] = useState("all");
  const [testPointPriorityFilter, setTestPointPriorityFilter] = useState("all");
  const [testPointTypeFilter, setTestPointTypeFilter] = useState("all");
  const [testPointRiskOnly, setTestPointRiskOnly] = useState(false);
  const [testPointUnconfirmedOnly, setTestPointUnconfirmedOnly] = useState(false);
  const [modulesExpanded, setModulesExpanded] = useState(false);
  const [rulesExpanded, setRulesExpanded] = useState(false);

  function handleLogout() {
    clearAuthToken();
    window.location.reload();
  }
  const [suggestionExpanded, setSuggestionExpanded] = useState(false);

  const leafCount = useMemo(() => (tree ? countLeaves(tree) : 0), [tree]);
  const modules = useMemo(() => {
    // 模块统计优先使用本次 API 返回的测试点，树结构只作为兼容旧数据的兜底。
    if (apiTestPoints.length > 0) return Array.from(new Set(apiTestPoints.map((point) => point.module).filter(Boolean)));
    return extractModules(tree);
  }, [apiTestPoints, tree]);
  const keyRules = useMemo(() => {
    // 关键规则用于左侧摘要和测试点详情，不参与后端生成，只辅助人工理解。
    if (apiTestPoints.length > 0) {
      const titles = apiTestPoints.map((point) => point.title).filter(Boolean);
      const controlPatterns = /自动|无操作|无按键|分钟|分钟后|阈值|边界|门关|门开|不触发|保持|互斥|联动|同步|状态|若|当.*则/;
      const rules = titles.filter((title) => controlPatterns.test(title)).slice(0, 6);
      return rules.length >= 2 ? rules : titles.slice(0, 6);
    }
    return extractKeyRules(tree);
  }, [apiTestPoints, tree]);
  const parseSuggestions = useMemo(() => {
    if (apiParseSummary?.suggestions?.length) return apiParseSummary.suggestions;
    const t = (text || "").trim();
    if (!t && !apiTestPoints.length) return ["补充温度阈值的上下限边界", "补充极端环境温度场景", "补充模式切换组合动作", "补充 App / 云端异常恢复条件"];
    const suggestions: string[] = [];
    if (!/边界|阈值|上限|下限|超过|低于/.test(t)) suggestions.push("补充边界值场景（阈值前、阈值点、阈值后）");
    if (!/App|APP|插件|米家/.test(t)) suggestions.push("补充 App 联动与远程控制场景");
    if (!/断电|断网|异常|故障/.test(t)) suggestions.push("补充断电恢复、断网重连等异常场景");
    if (!/OTA|升级|版本/.test(t)) suggestions.push("补充 OTA 升级后核心功能回归验证");
    if (!/互斥|优先级|同时|冲突/.test(t)) suggestions.push("补充多功能并发时的互斥逻辑");
    if (/显示屏|显示板|点亮|熄灭/.test(t) && !/App|APP/.test(t)) suggestions.push("建议补充 App 查看显示屏状态的联动验证");
    if (!suggestions.length) suggestions.push("建议验证各模块之间的状态联动", "建议补充长时间稳定性测试");
    return suggestions.slice(0, 5);
  }, [apiParseSummary?.suggestions, apiTestPoints.length, text]);
  const riskTips = useMemo(() => extractRiskTips(warnings, tree), [tree, warnings]);
  const filteredRows = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    const rows = listPreview?.cases || [];
    if (!needle) return rows;
    return rows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(needle));
  }, [keyword, listPreview]);
  const quality = useMemo(() => (tree ? analyzeQuality(tree) : null), [tree]);
  const coverage = useMemo(() => (tree ? coverageStats(tree) : null), [tree]);
  const searchMatches = useMemo(() => (tree ? countTreeMatches(tree, keyword) : 0), [keyword, tree]);
  const qualityHasIssues = Boolean(
    quality && (quality.missingExpected || quality.missingAction || quality.missingExpectedKeyword || quality.missingAppSync || quality.missingBoundary)
  );
  const caseQuality = useMemo(() => analyzeCaseQuality(caseList), [caseList]);
  const caseModules = useMemo(() => Array.from(new Set(caseList.map((item) => splitCasePath(item.folder).primaryModule))), [caseList]);
  const filteredCaseList = useMemo(() => {
    const needle = caseKeyword.trim().toLowerCase();
    return caseList.filter((item) => {
      const pathInfo = splitCasePath(item.folder);
      const haystack = `${item.title} ${item.folder} ${item.preconditions} ${item.steps} ${item.expectedResult}`.toLowerCase();
      if (needle && !haystack.includes(needle)) return false;
      if (caseModuleFilter !== "all" && !`${pathInfo.primaryModule} > ${pathInfo.secondaryModule}`.includes(caseModuleFilter) && !item.folder.includes(caseModuleFilter)) return false;
      if (casePriorityFilter !== "all" && item.priority !== casePriorityFilter) return false;
      if (caseTypeFilter !== "all" && item.type !== caseTypeFilter) return false;
      if (caseIssueFilter === "missingExpected" && item.expectedResult.trim()) return false;
      if (caseIssueFilter === "numberingMismatch" && analyzeCaseQuality([item]).numberingMismatch === 0) return false;
      if (caseIssueFilter === "pending" && resolveCaseStatus(item) !== "待确认") return false;
      return true;
    });
  }, [caseIssueFilter, caseKeyword, caseList, caseModuleFilter, casePriorityFilter, caseTypeFilter]);
  const caseStats = useMemo(
    () => ({
      total: caseList.length,
      p0: caseList.filter((item) => item.priority === "P0-High").length,
      p1: caseList.filter((item) => item.priority === "P1-Medium").length,
      p2: caseList.filter((item) => item.priority === "P2-Low").length,
      pending: caseList.filter((item) => resolveCaseStatus(item) === "待确认").length,
      missingExpected: caseList.filter((item) => !item.expectedResult.trim()).length
    }),
    [caseList]
  );
  const rawTestPoints = useMemo(() => apiTestPoints, [apiTestPoints]);
  const testPoints = useMemo(
    // 删除、编辑、勾选都不直接改 API 原始结果，而是通过 override/excluded 合成当前视图。
    () => rawTestPoints.filter((point) => !excludedSpecTestPointIds.includes(point.id)).map((point) => ({ ...point, ...testPointOverrides[point.id] })),
    [excludedSpecTestPointIds, rawTestPoints, testPointOverrides]
  );
  const specSelectedTestPoints = useMemo(
    () => testPoints.filter((point) => selectedSpecTestPointIds.includes(point.id)),
    [selectedSpecTestPointIds, testPoints]
  );
  const testPointModules = useMemo(() => Array.from(new Set(testPoints.map((point) => point.module))), [testPoints]);
  const testPointTypes = useMemo(() => Array.from(new Set(testPoints.map((point) => point.category))), [testPoints]);
  const filteredSpecTestPoints = useMemo(() => {
    return testPoints.filter((point) => {
      if (testPointModuleFilter !== "all" && point.module !== testPointModuleFilter) return false;
      if (testPointPriorityFilter !== "all" && point.priority !== testPointPriorityFilter) return false;
      if (testPointTypeFilter !== "all" && point.category !== testPointTypeFilter) return false;
      if (testPointRiskOnly && !isRiskTestPoint(point)) return false;
      if (testPointUnconfirmedOnly && !point.needConfirm) return false;
      return true;
    });
  }, [selectedSpecTestPointIds, testPointModuleFilter, testPointPriorityFilter, testPointRiskOnly, testPointTypeFilter, testPointUnconfirmedOnly, testPoints]);
  const projectMindmapTree = useMemo(() => (testPoints.length ? buildProjectTreeFromTestPoints(testPoints) : tree), [testPoints, tree]);
  const parseQualityChecks = useMemo(() => {
    // 解析质量提示只用于前端展示，帮助用户补充需求，不会阻断进入用例生成。
    const allText = tree ? collectTreeText(tree) : "";
    return [
      { label: "功能模块", ok: modules.length > 0 },
      { label: "控制条件", ok: /控制|启停|开启|关闭|切换|设置|运行/.test(allText) },
      { label: "边界条件", ok: /边界|阈值|上限|下限|高于|低于|达到/.test(allText) },
      { label: "异常场景", ok: /异常|故障|报警|告警|断电|断网/.test(allText) },
      { label: "互斥逻辑", ok: /互斥|不可同时|自动退出|优先级/.test(allText) }
    ];
  }, [modules.length, tree]);
  const selectedTestPoints = useMemo(
    // 用例生成严格以用户当前勾选的测试点为边界，防止隐含生成未确认内容。
    () => testPoints.filter((point) => selectedTestPointIds.includes(point.id)),
    [selectedTestPointIds, testPoints]
  );
  const previewCase = useMemo(
    () => caseList.find((item) => item.id === previewCaseId) || previewDraftCase || caseList[0] || buildCaseListFromTestPoints(selectedTestPoints.slice(0, 1))[0] || null,
    [caseList, previewCaseId, previewDraftCase, selectedTestPoints]
  );
  const estimatedCaseCount = caseList.length || Math.max(0, selectedTestPoints.length) * Math.max(1, selectedScopes.length || 1);
  const highPriorityCount = caseList.length
    ? caseStats.p0 + caseStats.p1
    : selectedTestPoints.filter((point) => point.priority !== "P2-Low").length;
  const metricLine = [
    `字数 ${(parseResult?.text || text).length || 0}`,
    `Token ${parseResult?.estimated_tokens || 0}`,
    `测试点 ${leafCount}`,
    `模块 ${modules.length}`,
    `耗时 ${parseDuration ? `${(parseDuration / 1000).toFixed(1)}s` : "-"}`
  ].join("｜");

  // 当前产品要求每次打开都从空白工作台开始，因此主动清掉历史草稿。
  useEffect(() => {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(CASE_STORAGE_KEY);
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    try {
      const restored = ensureTreeIds(JSON.parse(raw) as TreeNode);
      return;
      setTree(restored);
      setSelectedPath([]);
      setParseStatus("success");
      message.info("已恢复上次编辑的导图");
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  // 仅在解析成功后持久化导图，避免失败或重新解析时展示上一轮结果。
  useEffect(() => {
    if (tree && parseStatus === "success") localStorage.setItem(STORAGE_KEY, JSON.stringify(tree));
    if (!tree || parseStatus !== "success") localStorage.removeItem(STORAGE_KEY);
  }, [parseStatus, tree]);

  // 用例草稿与测试点树一样按浏览器隔离，不上传到服务端。
  useEffect(() => {
    localStorage.removeItem(CASE_STORAGE_KEY);
  }, []);

  useEffect(() => {
    if (caseList.length) localStorage.setItem(CASE_STORAGE_KEY, JSON.stringify(caseList));
    else localStorage.removeItem(CASE_STORAGE_KEY);
  }, [caseList]);

  useEffect(() => {
    void activeModule;
  }, [activeModule, caseList.length, tree]);

  useEffect(() => {
    // 解析成功后自动展开前几个模块，让用户先看到可操作的测试点分组。
    if (!testPoints.length || expandedTestModules.length) return;
    const moduleKeys = Array.from(new Set(testPoints.map((point) => `module:${point.module || "未识别模块"}`)));
    const sectionKeys = Array.from(
      new Set(testPoints.map((point) => `section:${point.module || "未识别模块"}:${point.section || point.category || "功能校验"}`))
    );
    setExpandedTestModules([...moduleKeys.slice(0, 3), ...sectionKeys.slice(0, 6)]);
  }, [expandedTestModules.length, testPoints]);

  // 这里保留自动全选逻辑的旧代码，但当前交互改为由解析结果 selected 字段控制。
  useEffect(() => {
    return;
    if (!testPoints.length || selectedSpecTestPointIds.length) return;
    setSelectedSpecTestPointIds(testPoints.map((point) => point.id));
  }, [selectedSpecTestPointIds.length, testPoints]);

  useEffect(() => {
    // 列表视图预览复用后端 Excel flatten 逻辑，保证页面与导出字段一致。
    if (parseStatus !== "success" || !tree || !testPoints.length) {
      setListPreview(null);
      return;
    }
    let ignore = false;
    setListLoading(true);
    previewExcel(tree)
      .then((result) => {
        if (!ignore) setListPreview(result);
      })
      .catch((error) => {
        if (!ignore) message.error(error instanceof Error ? error.message : "生成列表视图失败");
      })
      .finally(() => {
        if (!ignore) setListLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [tree]);

  const uploadProps: UploadProps = {
    accept: ".docx,.pdf,.txt,.md",
    showUploadList: selectedFile ? { showRemoveIcon: true } : false,
    maxCount: 1,
    beforeUpload: (file) => {
      if (file.size > MAX_UPLOAD_BYTES) {
        message.error("文件过大，请上传不超过 50MB 的文件");
        return Upload.LIST_IGNORE;
      }
      setSelectedFile(file);
      return false;
    },
    onRemove: () => {
      setSelectedFile(null);
    }
  };

  async function runSpecParse() {
    if (!selectedFile && !text.trim()) {
      message.warning("请先上传规格书或输入规格书内容");
      return;
    }

    const startedAt = performance.now();
    setLoading(true);
    setParseStatus("loading");
    // 每次重新解析都先清空旧结果，避免输入新需求后仍展示上一轮导图或用例。
    setParseDuration(null);
    setParseResult(null);
    setTree(null);
    setApiTestPoints([]);
    setApiParseSummary(null);
    setWarnings([]);
    setSelectedPath([]);
    setSelectedSpecTestPointIds([]);
    setSelectedTestPointIds([]);
    setExcludedSpecTestPointIds([]);
    setTestPointOverrides({});
    setCaseList([]);
    setPreviewCaseId(null);
    setPreviewDraftCase(null);
    setListPreview(null);
    setExportPreview(null);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(CASE_STORAGE_KEY);

    try {
      // 解析分两段：先把文件/文本转纯文本，再把纯文本交给测试点生成接口。
      const parsed = selectedFile ? await parseFile(selectedFile) : await parseText(text);
      const sourceText = parsed.text || text;
      const result = await generateTestPoints({
        requirementText: sourceText,
        extraRequirement: customPrompt,
        model: aiProvider === "deepseek" ? "DeepSeek" : "Mock"
      });

      setParseResult(parsed);
      setText(sourceText);
      setWarnings(result.parseSummary?.riskWarnings?.length ? result.parseSummary.riskWarnings : parsed.warnings || []);

      if (result.moduleTree && result.testPoints?.length) {
        // 解析页只消费本次 API 返回的数据；mock 数据只能由 Mock 模式的后端显式返回。
        const nextTree = ensureTreeIds(result.moduleTree);
        const nextPoints = (result.testPoints || []).map((point, index) => normalizeApiTestPoint(point, index));
        setTree(nextTree);
        setApiTestPoints(nextPoints);
        setApiParseSummary(result.parseSummary || null);
        setSelectedSpecTestPointIds(nextPoints.filter((point) => point.selected !== false).map((point) => point.id));
        setExcludedSpecTestPointIds([]);
        setTestPointOverrides({});
        setSelectedPath(null);
        setActiveTestPoint(null);
        setTestPointDraft(null);
        setTestPointDrawerOpen(false);
        setPreviewPanelOpen(false);
        setEditorOpen(false);
        setParseStatus("success");
        setApiConnected(true);
        setSummaryDepth(3);
        setSummaryFitSignal((value) => value + 1);
        message.success("解析完成，已识别测试模块、关键规则和测试点结构。");
      } else {
        setTree(null);
        setApiTestPoints([]);
        setApiParseSummary(null);
        setParseStatus("error");
        setApiConnected(false);
        message.error("未识别到有效测试点，请补充需求描述后重试");
      }
    } catch (error) {
      setTree(null);
      setApiTestPoints([]);
      setApiParseSummary(null);
      setSelectedSpecTestPointIds([]);
      setSelectedTestPointIds([]);
      setCaseList([]);
      setParseStatus("error");
      setApiConnected(false);
      message.error(error instanceof Error ? error.message : "AI解析失败，请检查 API Key 或稍后重试。");
    } finally {
      setParseDuration(Math.round(performance.now() - startedAt));
      setLoading(false);
    }
  }

  function handleClearSpec() {
    setText("");
    setCustomPrompt("");
    setSelectedFile(null);
    setParseResult(null);
    setParseStatus("idle");
    setParseDuration(null);
    setWarnings([]);
    setApiTestPoints([]);
    setApiParseSummary(null);
  }

  function handleConfirmParse() {
    if (!tree) {
      message.warning("请先完成规格解析。");
      return;
    }
    const confirmedPoints = specSelectedTestPoints;
    if (!confirmedPoints.length) {
      message.warning("请至少选择一个测试点");
      return;
    }
    setSelectedTestPointIds(confirmedPoints.map((point) => point.id));
    setCaseList([]);
    setPreviewCaseId(null);
    setPreviewDraftCase(null);
    message.success(`已确认 ${confirmedPoints.length} 个测试点，进入用例生成页。`);
    setActiveModule("cases");
  }

  function openTestPointDrawer(point: TestPointOption) {
    setActiveTestPoint(point);
    setTestPointDraft({ ...point });
    setTestPointDrawerOpen(true);
  }

  function saveTestPointDraft() {
    if (!testPointDraft) return;
    setTestPointOverrides((items) => ({ ...items, [testPointDraft.id]: testPointDraft }));
    setActiveTestPoint(testPointDraft);
    message.success("测试点已保存");
  }

  function deleteTestPoint(pointId: string) {
    setExcludedSpecTestPointIds((ids) => Array.from(new Set([...ids, pointId])));
    setSelectedSpecTestPointIds((ids) => ids.filter((id) => id !== pointId));
    setTestPointDrawerOpen(false);
    message.success("测试点已从解析页隐藏");
  }

  function selectAllSpecTestPoints() {
    setSelectedSpecTestPointIds(testPoints.map((point) => point.id));
  }

  function invertSpecTestPoints() {
    setSelectedSpecTestPointIds(testPoints.filter((point) => !selectedSpecTestPointIds.includes(point.id)).map((point) => point.id));
  }

  async function handleConfirmExcel() {
    if (caseList.length) {
      exportCasesAsExcel(caseList);
      setPreviewOpen(false);
      message.success("Excel 已导出");
      return;
    }
    if (!tree) return;
    const problems = validateExportTree(tree);
    if (problems.length) {
      Modal.warning({
        title: "导出前请先修正导图结构",
        content: (
          <div className="export-problem-list">
            {problems.slice(0, 8).map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
            {problems.length > 8 && <p>还有 {problems.length - 8} 项问题...</p>}
          </div>
        )
      });
      return;
    }
    setLoading(true);
    try {
      // 树导出走后端流式下载；已生成用例导出走前端 ExcelJS，二者保持现有分工。
      await downloadExcel(tree);
      setPreviewOpen(false);
      message.success("Excel 已导出");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "导出失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleOpenExcelPreview() {
    if (caseList.length) {
      setExportPreview(casesToPreview(caseList));
      setPreviewOpen(true);
      return;
    }
    if (!tree) return;
    setLoading(true);
    try {
      setExportPreview(await previewExcel(tree));
      setPreviewOpen(true);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "生成导出预览失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyMarkdown() {
    if (!tree) return;
    try {
      const markdown = await exportMarkdown(tree);
      await navigator.clipboard.writeText(markdown);
      message.success("Markdown 已复制");
    } catch {
      await navigator.clipboard.writeText(toMarkdown(tree));
      message.success("Markdown 已复制");
    }
  }

  function handleRegenerateCases() {
    if (!tree) {
      message.warning("请先完成规格解析。");
      return;
    }
    const regenerate = () => {
      const generated = buildCaseListFromTree(tree);
      setCaseList(generated);
      setSelectedCaseIds([]);
      localStorage.setItem(CASE_STORAGE_KEY, JSON.stringify(generated));
      message.success("用例已重新生成");
    };
    if (caseList.length) {
      Modal.confirm({
        title: "确认覆盖当前用例？",
        content: "重新生成会覆盖当前已编辑的用例列表。",
        okText: "覆盖并重新生成",
        cancelText: "取消",
        onOk: regenerate
      });
      return;
    }
    regenerate();
  }

  async function handleGenerateFromWorkbench(mode: "overwrite" | "append" = "overwrite") {
    if (!selectedTestPoints.length) {
      message.warning("请至少选择一个测试点");
      return;
    }
    setCaseGenerating(true);
    // 用例生成前清空旧表格，防止接口失败时继续显示上一轮用例。
    setCaseList([]);
    setPreviewCaseId(null);
    setPreviewDraftCase(null);
    setSelectedCaseIds([]);
    localStorage.removeItem(CASE_STORAGE_KEY);
    try {
      // 真实 DeepSeek 返回后仍统一归一化，避免模型字段命名波动直接污染表格。
      const response = await generateTestCases({
        requirementText: text,
        extraRequirement: customPrompt,
        selectedTestPoints: selectedTestPoints.map((point) => ({
          ...point,
          module: point.module || "未识别模块",
          section: point.section || point.category || "功能校验",
          folder: point.folder || `${point.module || "未识别模块"} > ${point.section || point.category || "功能校验"}`,
          title: point.title || "未命名测试点",
          dimension: point.dimension || "正常功能",
          designMethod: point.designMethod || "功能路径测试",
          description: point.description || point.fullText || point.title || "",
          briefPrecondition: point.briefPrecondition || "",
          briefAction: point.briefAction || "",
          briefExpected: point.briefExpected || "",
          sourceRequirement: point.sourceRequirement || point.fullText || "",
          suggestedType: point.suggestedType || "Functionality",
          suggestedPriority: point.suggestedPriority || point.priority || "P1-Medium"
        })),
        generationConfig: {
          caseTypes: selectedScopes,
          priorityRange: selectedPriorities,
          stepStyle: stepMode === "detail" ? "detailed" : "concise",
          languageStyle: textStyle === "spec" ? "strict_spec" : "general",
          strictToRequirement: true
        },
        model: aiProvider === "deepseek" ? "DeepSeek" : "Mock"
      });
      // 后端返回大写 Excel 字段，前端统一归一化成表格使用的 TestCaseItem。
      const generated = normalizeApiCases(response.cases || [], selectedTestPoints);
      if (!generated.length) {
        message.error("AI 返回格式异常，请重新生成");
        return;
      }
      const summary = response.summary;
      const rawCaseCount = typeof summary === "object" && summary ? Number(summary.caseCount ?? generated.length) : generated.length;
      const caseCount = Number.isFinite(rawCaseCount) ? rawCaseCount : generated.length;
      const summaryMessage = typeof summary === "string" ? summary : summary?.message;
      const successText = sanitizeSuccessMessage(summaryMessage, caseCount);
      if (mode === "append") {
        setCaseList((items) => [...items, ...generated.map((item, index) => ({ ...item, id: `${item.id}_append_${Date.now()}_${index}` }))]);
        message.success(successText);
        return;
      }
      setCaseList(generated);
      setPreviewCaseId(generated[0]?.id || null);
      setPreviewDraftCase(null);
      message.success(successText);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "用例生成失败，请稍后重试");
    } finally {
      setCaseGenerating(false);
    }
  }
  function startWorkbenchGenerate() {
    if (caseList.length) {
      Modal.confirm({
        title: "当前已有已生成用例，是否覆盖？",
        okText: "覆盖生成",
        cancelText: "取消",
        content: (
          <Space>
            <Button onClick={() => Modal.destroyAll()}>取消</Button>
            <Button
              onClick={() => {
                Modal.destroyAll();
                handleGenerateFromWorkbench("append");
              }}
            >
              追加生成
            </Button>
          </Space>
        ),
        onOk: () => handleGenerateFromWorkbench("overwrite")
      });
      return;
    }
    handleGenerateFromWorkbench("overwrite");
  }

  function resetGenerationConfig() {
      setSelectedScopes(COMMON_CASE_TYPES);
    setSelectedPriorities(["P0-High", "P1-Medium", "P2-Low"]);
    setTemplateType("standard");
    setStepMode("concise");
    setTextStyle("spec");
    setCoverageMode("full");
    setDedupeCases(true);
    setAutoPreconditions(true);
    setAutoExpected(true);
    setConsistencyCheck(true);
  }

  function openCaseEditor(record: TestCaseItem) {
    setEditingCase(record);
    setCaseDraft({ ...record });
  }

  function openCaseDetail(record: TestCaseItem, focus: CasePreviewFocus = "base") {
    setPreviewCaseId(record.id);
    setPreviewDraftCase(null);
    setPreviewEditing(false);
    setPreviewFocus(focus);
    setPreviewPanelOpen(true);
  }

  function saveCaseDraft() {
    if (!caseDraft) return;
    setCaseList((items) => items.map((item) => (item.id === caseDraft.id ? { ...caseDraft, status: "已编辑" } : item)));
    setEditingCase(null);
    setCaseDraft(null);
    message.success("用例已保存");
  }

  function savePreviewCase(next: TestCaseItem) {
    setCaseList((items) => {
      const updated: TestCaseItem = { ...next, status: "已编辑" };
      return items.some((item) => item.id === next.id) ? items.map((item) => (item.id === next.id ? updated : item)) : [updated, ...items];
    });
    setPreviewDraftCase(null);
    setPreviewCaseId(next.id);
    setPreviewEditing(false);
    message.success("预览用例已保存");
  }

  function deleteCase(id: string) {
    setCaseList((items) => items.filter((item) => item.id !== id));
    setSelectedCaseIds((ids) => ids.filter((item) => item !== id));
    if (editingCase?.id === id) {
      setEditingCase(null);
      setCaseDraft(null);
    }
    message.success("用例已删除");
  }

  function batchDeleteCases() {
    if (!selectedCaseIds.length) return;
    setCaseList((items) => items.filter((item) => !selectedCaseIds.includes(item.id)));
    setSelectedCaseIds([]);
    message.success("已批量删除选中用例");
  }

  const testCaseColumns: ColumnsType<TestCaseItem> = [
    { title: "编号", width: 76, render: (_, __, index) => index + 1 },
    { title: "测试范围", width: 110, dataIndex: "module" },
    { title: "功能模块", width: 150, render: (_, record) => splitCasePath(record.folder).primaryModule },
    { title: "子模块", width: 150, render: (_, record) => splitCasePath(record.folder).secondaryModule },
    { title: "测试路径", dataIndex: "folder", width: 330, render: (value: string) => <Tooltip title={value}><span className="case-clamp path-clamp">{value}</span></Tooltip> },
    { title: "用例标题", dataIndex: "title", width: 260, render: (value: string) => <span className="case-title-cell">{value}</span> },
    { title: "类型", dataIndex: "type", width: 160, render: (value: string) => <Tag color="blue">{value}</Tag> },
    {
      title: "优先级",
      dataIndex: "priority",
      width: 120,
      render: (value: CasePriority) => <Tag color={value === "P0-High" ? "red" : value === "P1-Medium" ? "blue" : "default"}>{value}</Tag>
    },
    { title: "前置条件", dataIndex: "preconditions", width: 260, render: (value: string) => <span className="case-clamp">{value}</span> },
    {
      title: "操作步骤",
      dataIndex: "steps",
      width: 110,
      render: (_: string, record) => (
        <Button
          type="link"
          size="small"
          onClick={(event) => {
            event.stopPropagation();
            openCaseDetail(record, "steps");
          }}
        >
          查看详情
        </Button>
      )
    },
    {
      title: "预期结果",
      dataIndex: "expectedResult",
      width: 320,
      render: (value: string) => (
        <Tooltip title={<span className="cell-preline">{value || "暂无预期结果"}</span>}>
          <span className="case-clamp cell-preline">{value || "暂无预期结果"}</span>
        </Tooltip>
      )
    },
    { title: "预估时间", dataIndex: "executionEstimate", width: 100 },
    {
      title: "状态",
      dataIndex: "status",
      width: 96,
      render: (_: string, record) => {
        const normalized = resolveCaseStatus(record);
        return <Tag color={normalized === "已生成" ? "green" : normalized === "已编辑" ? "blue" : normalized === "生成失败" ? "red" : "orange"}>{normalized}</Tag>;
      }
    },
    {
      title: "操作",
      fixed: "right",
      width: 170,
      render: (_, record) => (
        <Space size={4} onClick={(event) => event.stopPropagation()}>
          <Button
            type="link"
            size="small"
            onClick={() => openCaseDetail(record, "base")}
          >
            查看
          </Button>
          <Button type="link" size="small" onClick={() => openCaseEditor(record)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该用例？" okText="删除" cancelText="取消" onConfirm={() => deleteCase(record.id)}>
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      )
    }
  ];

  const testPointColumns: ColumnsType<TestPointOption> = [
    {
      title: "是否选择",
      width: 92,
      render: (_, record) => (
        <Checkbox
          checked={selectedSpecTestPointIds.includes(record.id)}
          onChange={(event) =>
            setSelectedSpecTestPointIds((ids) => (event.target.checked ? Array.from(new Set([...ids, record.id])) : ids.filter((id) => id !== record.id)))
          }
        />
      )
    },
    { title: "测试模块", dataIndex: "module", width: 160, render: (value: string) => <Tag color="blue">{value}</Tag> },
    {
      title: "测试点",
      dataIndex: "title",
      width: 260,
      render: (value: string) => (
        <Tooltip title={value}>
          <span className="case-clamp path-clamp">{value}</span>
        </Tooltip>
      )
    },
    { title: "子模块", dataIndex: "section", width: 140, render: (value: string) => value || "未提供" },
    { title: "测试维度", dataIndex: "dimension", width: 130, render: (value: string) => <Tag color={value ? "blue" : "orange"}>{value || "未提供"}</Tag> },
    { title: "设计方法", dataIndex: "designMethod", width: 150, render: (value: string) => <Tag color={value ? "purple" : "default"}>{value || "未提供"}</Tag> },
    { title: "前置条件", dataIndex: "briefPrecondition", width: 220, render: (value: string) => <span className="case-clamp">{value || "未提供"}</span> },
    { title: "触发条件", dataIndex: "briefAction", width: 220, render: (value: string) => <span className="case-clamp">{value || "未提供"}</span> },
    { title: "预期结果", dataIndex: "briefExpected", width: 220, render: (value: string) => <span className="case-clamp">{value || "未提供"}</span> },
    { title: "优先级", dataIndex: "priority", width: 120, render: (value: CasePriority) => <Tag color={value === "P0-High" ? "red" : value === "P1-Medium" ? "blue" : "default"}>{value}</Tag> },
    { title: "来源规则", width: 220, render: (_, record) => <span className="case-clamp path-clamp">{record.pathNames.slice(-3).join(" > ")}</span> },
    { title: "风险标记", width: 110, render: (_, record) => (isRiskTestPoint(record) ? <Tag color="orange">风险</Tag> : <Tag>普通</Tag>) },
    { title: "是否生成用例", width: 120, render: (_, record) => (selectedSpecTestPointIds.includes(record.id) ? <Tag color="green">是</Tag> : <Tag color="default">否</Tag>) },
    {
      title: "操作",
      fixed: "right",
      width: 180,
      render: (_, record) => (
        <Space size={4} onClick={(event) => event.stopPropagation()}>
          <Button type="link" size="small" onClick={() => openTestPointDrawer(record)}>查看详情</Button>
          <Button type="link" size="small" onClick={() => openTestPointDrawer(record)}>编辑</Button>
          <Popconfirm title="确认删除该测试点？" okText="删除" cancelText="取消" onConfirm={() => deleteTestPoint(record.id)}>
            <Button type="link" size="small" danger>删除</Button>
          </Popconfirm>
        </Space>
      )
    }
  ];

  return (
    <Layout className="app-shell">
      <Layout.Header className="topbar app-topbar">
        <div className="brand-block">
          <span className="app-logo-mark" aria-hidden="true">
            <Snowflake size={18} strokeWidth={2.5} />
          </span>
          <h1>冰箱软件测试用例生成平台</h1>
          <nav className="module-nav">
            {moduleTabs.map((item) => (
              <button key={item.key} className={activeModule === item.key ? "active" : ""} onClick={() => setActiveModule(item.key)}>
                {item.label}
              </button>
            ))}
          </nav>
        </div>
        <Space wrap className="top-status">
          <Tag color="blue">当前模型：{aiProvider === "deepseek" ? "DeepSeek" : "Mock AI"}</Tag>
          <Tag color={apiConnected === false ? "red" : "green"}>API 状态：{apiConnected === false ? "未连接" : "已连接"}</Tag>
          <Tag color="default">团队内网版</Tag>
          <Button size="small" onClick={handleLogout}>退出</Button>
        </Space>
      </Layout.Header>

      <Layout.Content className="app-content">
        {activeModule === "spec" && (
          <div className="spec-page spec-three-column">
            <aside className="spec-input-card spec-column-card">
              <div className="section-heading">
                <FileText size={17} />
                <span>规格书输入</span>
              </div>

              <Upload.Dragger {...uploadProps} className="spec-upload-box">
                <p className="ant-upload-drag-icon">
                  <UploadCloud size={28} />
                </p>
                <p className="ant-upload-text">点击上传规格书文件</p>
                <p className="ant-upload-hint">支持 PDF、Word、TXT、Markdown 格式，最大 50MB</p>
              </Upload.Dragger>
              {selectedFile && (
                <div className="uploaded-file-line">
                  <FileText size={14} />
                  <span>{selectedFile.name}</span>
                  <Tag>{formatFileSize(selectedFile.size)}</Tag>
                  <Button type="link" size="small" onClick={() => setSelectedFile(null)}>删除</Button>
                </div>
              )}

              <div className="spec-field-block">
                <div className="input-section-title">冰箱控制器规格书（节选）</div>
                <Input.TextArea
                  className="spec-main-textarea"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="请输入或粘贴冰箱控制规格书内容，例如：当冷藏室温度高于设定温度时……"
                />
                <div className="textarea-meta">字数 {text.length} ｜ Token 预估 {Math.ceil(text.length / 1.2) || 0}</div>
              </div>

              <div className="spec-field-block">
                <div className="input-section-title">补充要求</div>
                <Input.TextArea
                  className="spec-extra-textarea"
                  value={customPrompt}
                  onChange={(event) => setCustomPrompt(event.target.value)}
                  placeholder="请输入补充要求，例如：补充异常场景、边界条件、互斥逻辑、App 联动要求等"
                />
              </div>

              <Space.Compact className="spec-action-row">
                <Button onClick={handleClearSpec}>清空内容</Button>
                <Button type="primary" loading={loading} onClick={runSpecParse}>
                  {loading ? "AI解析中..." : "AI解析规格书"}
                </Button>
              </Space.Compact>
            </aside>

            <aside className="analysis-column spec-column-card">
              <div className="analysis-title-row">
                <h2 className="analysis-main-title"><Bot size={16} />AI解析结果</h2>
                <Tag color={statusMeta[parseStatus].color}>{statusMeta[parseStatus].label}</Tag>
              </div>
              <div className={`analysis-status status-${parseStatus}`}>{statusMeta[parseStatus].text}</div>
              {parseStatus === "success" && <div className="analysis-metrics">{metricLine}</div>}
              {parseStatus === "success" && (
                <div className="parse-quality-strip">
                  {parseQualityChecks.map((item) => (
                    <Tag key={item.label} color={item.ok ? "blue" : "orange"}>{item.label}{item.ok ? "已识别" : "待补充"}</Tag>
                  ))}
                </div>
              )}

              {parseStatus === "error" && <Alert type="error" showIcon message="AI解析失败，请检查 API Key、网络连接或稍后重试。" />}

              {parseStatus === "success" ? (
                <>
                  <section className="analysis-card">
                    <h3>
                      <Layers3 size={15} />
                      已识别功能模块（{modules.length}个）
                    </h3>
                    <div className="module-tag-list">
                      {(modulesExpanded ? modules : modules.slice(0, 6)).map((item) => (
                        <span key={item}>{item}</span>
                      ))}
                    </div>
                    {modules.length > 6 && (
                      <Button type="link" size="small" className="rules-more-button" onClick={() => setModulesExpanded((value) => !value)}>
                        {modulesExpanded ? "收起" : "展开全部"}
                      </Button>
                    )}
                  </section>

                  <section className="analysis-card rules-card">
                    <h3>
                      <ListChecks size={15} />
                      已识别关键规则（{keyRules.length}条）
                    </h3>
                    <ol className="compact-rule-list">
                      {(rulesExpanded ? keyRules : keyRules.slice(0, 3)).map((rule, index) => (
                        <li key={rule}>
                          <span>{rule}</span>
                          <Button type="link" size="small" onClick={() => navigator.clipboard.writeText(rule)}>复制</Button>
                        </li>
                      ))}
                    </ol>
                    {keyRules.length > 3 && (
                      <Button type="link" size="small" className="rules-more-button" onClick={() => setRulesExpanded((value) => !value)}>
                        {rulesExpanded ? "收起" : "查看全部"}
                      </Button>
                    )}
                  </section>

                  {riskTips.length ? (
                    <Alert className="parse-risk-alert" type="warning" showIcon message={`风险提示（${riskTips.length}条）`} description={riskTips.slice(0, 3).join("；")} />
                  ) : (
                    <div className="parse-risk-ok"><CheckCircle2 size={14} />暂无明显风险</div>
                  )}

                  {apiParseSummary?.needConfirmItems?.length ? (
                    <Alert
                      className="parse-risk-alert"
                      type="warning"
                      showIcon
                      message={`存在待确认需求（${apiParseSummary.needConfirmItems.length}项）`}
                      description={apiParseSummary.needConfirmItems.slice(0, 4).join("；")}
                    />
                  ) : null}

                  {parseSuggestions.length ? (
                    <section className="analysis-card parse-suggestion-card">
                      <button className="suggestion-toggle" onClick={() => setSuggestionExpanded((value) => !value)}>
                        <span><Lightbulb size={13} />解析建议 / 人工确认说明</span>
                        <Tag color="blue">{suggestionExpanded ? "收起" : "展开"}</Tag>
                      </button>
                      {suggestionExpanded && (
                        <ul>
                          {parseSuggestions.map((suggestion) => (
                            <li key={suggestion}>
                              <span>{suggestion}</span>
                              <Button type="link" size="small" icon={<Copy size={12} />} onClick={() => navigator.clipboard.writeText(suggestion)}>
                                复制
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  ) : null}
                </>
              ) : (
                <Empty className="analysis-empty" description="解析成功后将展示模块、规则与风险提示。" />
              )}
            </aside>

            <section className="mindmap-workbench spec-column-card">
              <div className="mindmap-workbench-header">
                <div className="workbench-title-group">
                  <h2>测试点生成区</h2>
                  {parseStatus === "success" && leafCount > 0 && (
                    <span className="workbench-stat-badge">{leafCount} 个测试点</span>
                  )}
                </div>
                <Space size={4} wrap className="mindmap-actions">
                  <Segmented
                    size="small"
                    value={testPointViewMode}
                    onChange={(value) => setTestPointViewMode(value as TestPointViewMode)}
                    options={[
                      { label: "导图", value: "mindmap" },
                      { label: "列表", value: "list" }
                    ]}
                  />
                  <Button
                    size="small"
                    onClick={() => {
                      const nextExpanded = !summaryExpanded;
                      setSummaryExpanded(nextExpanded);
                      setSummaryDepth(nextExpanded ? 3 : 1);
                      setSummaryFitSignal((value) => value + 1);
                    }}
                  >
                    {summaryExpanded ? "收起" : "展开"}
                  </Button>
                  <Button size="small" disabled={!projectMindmapTree || testPointViewMode !== "mindmap"} onClick={() => setSummaryFitSignal((value) => value + 1)}>
                    适应视图
                  </Button>
                  <Button size="small" disabled={!projectMindmapTree} icon={<Maximize2 size={14} />} onClick={() => setEditorOpen(true)}>
                    全屏编辑
                  </Button>
                  <Button size="small" disabled={!tree} icon={<Download size={14} />} onClick={handleCopyMarkdown}>
                    导出 MD
                  </Button>
                  {(text.trim() || selectedFile) && (
                    <Dropdown
                      menu={{
                        items: [
                          { key: "all", label: "重新解析全部" },
                          { key: "points", label: "仅重新生成测试点（预留）" },
                          { key: "rules", label: "仅重新识别关键规则（预留）" },
                          { key: "prompt", label: "根据补充要求重新解析（预留）" }
                        ],
                        onClick: ({ key }) => {
                          if (key !== "all") message.info("当前版本将复用完整解析逻辑处理该选项");
                          runSpecParse();
                        }
                      }}
                    >
                      <Button size="small" loading={loading}>重新解析</Button>
                    </Dropdown>
                  )}
                  <Button type="primary" size="small" disabled={!tree || parseStatus !== "success"} onClick={handleConfirmParse}>
                    进入用例生成
                  </Button>
                </Space>
              </div>

              <div className="mindmap-body">
                <div className="mindmap-stage">
                  {parseStatus === "idle" && !tree && (
                    <Empty
                      className="spec-empty"
                      description="上传或粘贴规格书后，点击“AI解析规格书”开始识别测试模块、关键规则和测试点结构。"
                    />
                  )}
                  {parseStatus === "loading" && (
                    <Empty className="spec-empty" description="AI正在识别控制逻辑、状态切换、异常场景和测试点结构，请稍候..." />
                  )}
                  {parseStatus === "error" && (
                    <Alert className="map-error" type="error" showIcon message="AI解析失败，请检查 API Key、网络连接或稍后重试。" />
                  )}
                  {(parseStatus === "success" || tree) && testPointViewMode === "mindmap" && (
                    <MindMapTree
                      tree={projectMindmapTree}
                      keyword={keyword}
                      mode="summary"
                      showHeader={false}
                      initialDepth={summaryDepth}
                      fitSignal={summaryFitSignal}
                      onSelectPath={setSelectedPath}
                    />
                  )}
                  {(parseStatus === "success" || tree) && testPointViewMode === "list" && (
                    <div className="testpoint-list-view">
                      <div className="testpoint-list-toolbar">
                        <Space wrap>
                          <Checkbox
                            indeterminate={selectedSpecTestPointIds.length > 0 && selectedSpecTestPointIds.length < testPoints.length}
                            checked={testPoints.length > 0 && selectedSpecTestPointIds.length === testPoints.length}
                            onChange={(event) => (event.target.checked ? selectAllSpecTestPoints() : setSelectedSpecTestPointIds([]))}
                          >
                            全选
                          </Checkbox>
                          <Button size="small" onClick={invertSpecTestPoints}>反选</Button>
                          <Cascader
                            size="small"
                            allowClear
                            placeholder="全部模块"
                            options={moduleCascaderOptions(testPoints)}
                            onChange={(values) => setTestPointModuleFilter(values.length ? String(values[0]) : "all")}
                          />
                          <Select size="small" value={testPointPriorityFilter} onChange={setTestPointPriorityFilter} options={[{ label: "全部优先级", value: "all" }, { label: "P0-High", value: "P0-High" }, { label: "P1-Medium", value: "P1-Medium" }, { label: "P2-Low", value: "P2-Low" }]} />
                          <Select size="small" value={testPointTypeFilter} onChange={setTestPointTypeFilter} options={[{ label: "全部类型", value: "all" }, ...testPointTypes.map((item) => ({ label: item, value: item }))]} />
                          <Checkbox checked={testPointRiskOnly} onChange={(event) => setTestPointRiskOnly(event.target.checked)}>只看风险项</Checkbox>
                          <Checkbox checked={testPointUnconfirmedOnly} onChange={(event) => setTestPointUnconfirmedOnly(event.target.checked)}>只看未确认项</Checkbox>
                        </Space>
                        <Tag color="blue">已选 {selectedSpecTestPointIds.length}/{testPoints.length}</Tag>
                      </div>
                      <Table
                        size="small"
                        rowKey="id"
                        columns={testPointColumns}
                        dataSource={filteredSpecTestPoints}
                        pagination={{ pageSize: 8 }}
                        scroll={{ x: 1570, y: 420 }}
                        onRow={(record) => ({ onClick: () => openTestPointDrawer(record) })}
                      />
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {activeModule === "cases" && (
          <section className="case-workbench-page">
            {!tree && !caseList.length ? (
              <div className="case-empty-panel">
                <Empty description="请先完成规格解析。上传或粘贴规格书，完成 AI 解析后再生成测试用例。" />
                <Button type="primary" onClick={() => setActiveModule("spec")}>
                  返回规格解析
                </Button>
              </div>
            ) : (
              <div className="case-workbench-grid">
                <main className="case-main-workbench">
                  <section className="generation-stat-grid">
                    <div className="generation-stat-card">
                      <FileText size={18} />
                      <strong>{selectedTestPoints.length}</strong>
                      <span>待生成测试点数</span>
                      <small>覆盖 {new Set(selectedTestPoints.map((item) => item.module)).size} 个模块</small>
                    </div>
                    <div className="generation-stat-card">
                      <ListChecks size={18} />
                      <strong>{estimatedCaseCount}</strong>
                      <span>预计生成用例数</span>
                      <small>±10% 浮动范围</small>
                    </div>
                    <div className="generation-stat-card">
                      <AlertTriangle size={18} />
                      <strong>{highPriorityCount}</strong>
                      <span>高优先级用例数</span>
                      <small>P0: {caseStats.p0} 条，P1: {caseStats.p1} 条</small>
                    </div>
                    <div className="generation-stat-card">
                      <Clock3 size={18} />
                      <strong>{Math.max(1, Math.ceil((estimatedCaseCount * 3) / 60))} 分钟</strong>
                      <span>预计耗时</span>
                      <small>基于当前配置估算</small>
                    </div>
                  </section>

                  <section className="generation-middle-grid">
                    <div className="case-card testpoint-selection-card">
                      <div className="card-title-row">
                        <h2>测试点选择与生成规则</h2>
                        <Segmented
                          value={testPointGroupMode}
                          onChange={(value) => setTestPointGroupMode(value as "module" | "priority")}
                          options={[
                            { label: "按模块分组", value: "module" },
                            { label: "按优先级分组", value: "priority" }
                          ]}
                        />
                      </div>
                      <div className="testpoint-groups">
                        {renderTestPointGroups(
                          testPoints,
                          testPointGroupMode,
                          selectedTestPointIds,
                          setSelectedTestPointIds,
                          expandedTestModules,
                          setExpandedTestModules,
                          (point) => {
                            setPreviewDraftCase(buildCaseListFromTestPoints([point])[0] || null);
                            setPreviewCaseId(null);
                            setPreviewEditing(false);
                            setPreviewPanelOpen(true);
                          }
                        )}
                      </div>
                      <div className="strategy-panel">
                        <h3>AI生成策略</h3>
                        <Radio.Group value={coverageMode} onChange={(event) => setCoverageMode(event.target.value)} options={[{ label: "全面覆盖", value: "full" }, { label: "重点覆盖", value: "focused" }]} />
                        <Button type="link" className="advanced-toggle" onClick={() => setStrategyExpanded((value) => !value)}>
                          {strategyExpanded ? "收起高级设置" : "展开高级设置"}
                        </Button>
                        {strategyExpanded && (
                          <div className="advanced-strategy-list">
                            <div className="strategy-switch"><span><strong>自动去重相似测试用例</strong><small>合并标题和路径相近的重复项</small></span><Switch checked={dedupeCases} onChange={setDedupeCases} /></div>
                            <div className="strategy-switch"><span><strong>自动补齐前置条件</strong><small>根据模块上下文补齐运行状态</small></span><Switch checked={autoPreconditions} onChange={setAutoPreconditions} /></div>
                            <div className="strategy-switch"><span><strong>自动关联预期结果</strong><small>按关键触发步骤生成编号预期</small></span><Switch checked={autoExpected} onChange={setAutoExpected} /></div>
                            <div className="strategy-switch"><span><strong>生成前一致性检查</strong><small>检查测试点、范围和优先级配置</small></span><Switch checked={consistencyCheck} onChange={setConsistencyCheck} /></div>
                          </div>
                        )}
                      </div>
                      <div className="generation-buttons">
                        <Button disabled
                          onClick={() => {
                            setPreviewDraftCase(buildCaseListFromTestPoints(selectedTestPoints.slice(0, 1))[0] || previewCase);
                            setPreviewCaseId(null);
                            setPreviewEditing(false);
                            setPreviewPanelOpen(true);
                          }}
                        >
                          预览生成结果（预留）
                        </Button>
                        <Button type="primary" loading={caseGenerating} onClick={startWorkbenchGenerate}>立即生成</Button>
                      </div>
                    </div>

                  </section>

                  <section className="case-card existing-case-card">
                    <div className="case-table-title-row">
                      <Space>
                        <h2>已生成测试用例（共 {caseList.length} 条）</h2>
                        {!caseQuality.totalIssues && <Tag color="success">质量检查通过</Tag>}
                      </Space>
                      <Space wrap>
                        <Input prefix={<Search size={15} />} allowClear placeholder="搜索用例标题 / 测试路径 / 前置条件" value={caseKeyword} onChange={(event) => setCaseKeyword(event.target.value)} />
                        <label className="table-filter-label">
                          模块
                          <Cascader
                            allowClear
                            placeholder="全部模块"
                            options={moduleCascaderOptions(testPoints)}
                            onChange={(values) => setCaseModuleFilter(values.length ? String(values.join(" > ")) : "all")}
                          />
                        </label>
                        <label className="table-filter-label">优先级<Select value={casePriorityFilter} onChange={setCasePriorityFilter} options={[{ label: "全部优先级", value: "all" }, { label: "P0-High", value: "P0-High" }, { label: "P1-Medium", value: "P1-Medium" }, { label: "P2-Low", value: "P2-Low" }]} /></label>
                        <label className="table-filter-label">类型<Select value={caseTypeFilter} onChange={setCaseTypeFilter} options={caseTypeOptions} /></label>
                        <Button disabled={!caseList.length} onClick={handleOpenExcelPreview}>预览</Button>
                        <Button type="primary" disabled={!caseList.length} onClick={() => exportCasesAsExcel(caseList)}>导出Excel</Button>
                      </Space>
                    </div>
                    {caseQuality.totalIssues ? (
                      <Alert
                        className="case-quality-banner"
                        type="warning"
                        showIcon
                        message={`质量检查存在 ${caseQuality.totalIssues} 个待确认项`}
                        action={<Button size="small" type="link" onClick={() => setQualityModalOpen(true)}>查看详情</Button>}
                      />
                    ) : null}
                    <Table
                      className="case-table"
                      size="small"
                      rowKey="id"
                      columns={testCaseColumns}
                      dataSource={filteredCaseList}
                      rowSelection={{ selectedRowKeys: selectedCaseIds, onChange: setSelectedCaseIds }}
                      pagination={{ pageSize: 10 }}
                      scroll={{ x: 2200, y: 360 }}
                      onRow={(record) => ({
                        onClick: () => {
                          setPreviewCaseId(record.id);
                          setPreviewDraftCase(null);
                          setPreviewEditing(false);
                          setPreviewPanelOpen(true);
                        }
                      })}
                    />
                  </section>
                </main>
              </div>
            )}
          </section>
        )}

        {/* 旧版用例页入口已从导航移除，保留代码便于后续比对或回滚。 */}
        {activeModule === "cases_old" && (
          <section className="case-page">
            {!tree && !caseList.length ? (
              <div className="case-empty-panel">
                <Empty description="请先完成规格解析。上传或粘贴规格书，完成 AI 解析后再生成测试用例。" />
                <Button type="primary" onClick={() => setActiveModule("spec")}>
                  返回规格解析
                </Button>
              </div>
            ) : (
              <>
                <section className="case-card case-generator-card">
                  <div>
                    <h2>用例生成</h2>
                    <div className="case-options">
                      <label>
                        生成范围
                        <Select value={caseRange} onChange={setCaseRange} options={[{ label: "全部模块", value: "all" }, { label: "当前选中模块", value: "current" }, { label: "自定义勾选模块", value: "custom" }]} />
                      </label>
                      <label>
                        用例类型
                        <Select value={caseTypeOption} onChange={setCaseTypeOption} options={caseTypeOptions} />
                      </label>
                      <label>
                        优先级策略
                        <Select value={priorityStrategy} onChange={setPriorityStrategy} options={[{ label: "自动推断", value: "auto" }, { label: "P0优先", value: "p0" }, { label: "全部P1", value: "p1" }]} />
                      </label>
                      <label>
                        步骤生成方式
                        <Select value={stepMode} onChange={setStepMode} options={[{ label: "简洁", value: "concise" }, { label: "详细", value: "detail" }]} />
                      </label>
                      <label>
                        预期结果格式
                        <Select value="numbered" disabled options={[{ label: "步骤编号对应", value: "numbered" }]} />
                      </label>
                    </div>
                  </div>
                  <Space wrap className="case-action-buttons">
                    <Button onClick={handleRegenerateCases}>重新生成用例</Button>
                    <Button icon={<FileSpreadsheet size={16} />} disabled={!caseList.length} onClick={handleOpenExcelPreview}>
                      Excel导出预览
                    </Button>
                    <Button type="primary" disabled={!caseList.length} onClick={() => exportCasesAsExcel(caseList)}>
                      导出Excel
                    </Button>
                  </Space>
                </section>

                <section className="case-stat-grid">
                  <Statistic title="总用例数" value={caseStats.total} />
                  <Statistic title="P0-High" value={caseStats.p0} />
                  <Statistic title="P1-Medium" value={caseStats.p1} />
                  <Statistic title="P2-Low" value={caseStats.p2} />
                  <Statistic title="待确认" value={caseStats.pending} />
                  <Statistic title="缺少预期结果" value={caseStats.missingExpected} />
                </section>

                <Alert
                  className="case-quality-alert"
                  type={caseQuality.totalIssues ? "warning" : "success"}
                  showIcon
                  message={caseQuality.totalIssues ? "质量检查存在待确认项" : "质量检查通过，当前用例结构完整。"}
                  description={
                    caseQuality.totalIssues ? (
                      <Space wrap>
                        <Tag color={caseQuality.missingExpected ? "orange" : "green"}>缺少预期结果 {caseQuality.missingExpected}</Tag>
                        <Tag color={caseQuality.numberingMismatch ? "orange" : "green"}>步骤编号不匹配 {caseQuality.numberingMismatch}</Tag>
                        <Tag color={caseQuality.duplicateTitle ? "orange" : "green"}>重复用例 {caseQuality.duplicateTitle}</Tag>
                        <Tag color={caseQuality.missingPreconditions ? "orange" : "green"}>缺少前置条件 {caseQuality.missingPreconditions}</Tag>
                        <Tag color={caseQuality.missingSteps ? "orange" : "green"}>缺少操作步骤 {caseQuality.missingSteps}</Tag>
                      </Space>
                    ) : null
                  }
                />

                <section className="case-card case-filter-card">
                  <Input prefix={<Search size={15} />} allowClear placeholder="搜索 Title / Folder / Preconditions / Steps / Expected Result" value={caseKeyword} onChange={(event) => setCaseKeyword(event.target.value)} />
                  <Select value={caseModuleFilter} onChange={setCaseModuleFilter} options={[{ label: "全部模块", value: "all" }, ...caseModules.map((item) => ({ label: item, value: item }))]} />
                  <Select value={casePriorityFilter} onChange={setCasePriorityFilter} options={[{ label: "全部优先级", value: "all" }, { label: "P0-High", value: "P0-High" }, { label: "P1-Medium", value: "P1-Medium" }, { label: "P2-Low", value: "P2-Low" }]} />
                  <Select value={caseTypeFilter} onChange={setCaseTypeFilter} options={[{ label: "全部类型", value: "all" }, ...caseTypeOptions]} />
                  <Select value={caseIssueFilter} onChange={setCaseIssueFilter} options={[{ label: "全部问题项", value: "all" }, { label: "缺少预期结果", value: "missingExpected" }, { label: "步骤编号不匹配", value: "numberingMismatch" }, { label: "待确认", value: "pending" }]} />
                  <Popconfirm title="确认批量删除选中用例？" okText="删除" cancelText="取消" onConfirm={batchDeleteCases}>
                    <Button danger disabled={!selectedCaseIds.length}>
                      批量删除
                    </Button>
                  </Popconfirm>
                </section>

                <Table
                  className="case-table"
                  size="small"
                  rowKey="id"
                  columns={testCaseColumns}
                  dataSource={filteredCaseList}
                  rowSelection={{ selectedRowKeys: selectedCaseIds, onChange: setSelectedCaseIds }}
                  pagination={{ pageSize: 10 }}
                  scroll={{ x: 2200 }}
                  onRow={(record) => ({ onClick: () => openCaseEditor(record) })}
                />
              </>
            )}
          </section>
        )}

        {/* 旧版导图工作台入口已从导航移除，当前不作为可见功能。 */}
        {activeModule === "cases_old" && (
          <section className="panel case-workspace">
            <div className="workbench-header">
              <div className="toolbar-primary">
                <Segmented
                  value={viewMode}
                  onChange={(value) => setViewMode(value as ViewMode)}
                  options={[
                    { label: "导图视图", value: "map" },
                    { label: "列表视图", value: "list" }
                  ]}
                />
                <div className="search-group">
                  <Input
                    prefix={<Search size={15} />}
                    allowClear
                    placeholder="关键词搜索"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    className="search-input"
                  />
                  {keyword.trim() && <Tag color={searchMatches ? "blue" : "default"}>{searchMatches} 个命中</Tag>}
                </div>
                <Button type="primary" disabled={!tree} icon={<FileSpreadsheet size={16} />} onClick={handleOpenExcelPreview}>
                  Excel 导出预览
                </Button>
                <Button disabled={!tree} icon={<Maximize2 size={16} />} onClick={() => setEditorOpen(true)}>
                  全屏编辑
                </Button>
              </div>

              <div className="stats-strip">
                <Statistic title="测试点" value={leafCount} />
                <Statistic title="APP 联动" value={coverage?.app || 0} />
                <Statistic title="HMI 交互" value={coverage?.hmi || 0} />
                <Statistic title="边界异常" value={coverage?.boundary || 0} />
                <Statistic title="时序逻辑" value={coverage?.timing || 0} />
              </div>
            </div>

            <div className="toolbar-secondary">
              <Button disabled={!tree} icon={<Copy size={16} />} onClick={handleCopyMarkdown}>
                复制 Markdown
              </Button>
              <Button disabled={!tree} icon={<Download size={16} />} onClick={() => tree && downloadText(toMarkdown(tree), "fridge-testpoints.mm.md")}>
                下载 mm.md
              </Button>
              <span className="token-indicator">估算 Token：{parseResult?.estimated_tokens || 0}</span>
            </div>

            {warnings.map((warning) => (
              <Alert key={warning} type="warning" showIcon message={warning} className="warning compact-alert" />
            ))}
            {quality && (
              <Alert
                className="warning compact-alert quality-alert"
                type={qualityHasIssues ? "warning" : "success"}
                showIcon
                message={qualityHasIssues ? "质量检查存在待确认项" : "质量检查通过，测试点结构完整。"}
                description={
                  qualityHasIssues ? (
                    <Space wrap size={[8, 6]}>
                      <Tag color={quality.missingExpected ? "orange" : "green"}>缺少预期结果 {quality.missingExpected}</Tag>
                      <Tag color={quality.missingAction ? "orange" : "green"}>缺少触发动作 {quality.missingAction}</Tag>
                      <Tag color={quality.missingAppSync ? "blue" : "green"}>APP/同步/推送覆盖不足 {quality.missingAppSync}</Tag>
                      <Tag color={quality.missingBoundary ? "purple" : "green"}>边界/阈值/时序覆盖不足 {quality.missingBoundary}</Tag>
                      <Tag color={quality.missingExpectedKeyword ? "orange" : "green"}>预期关键词不足 {quality.missingExpectedKeyword}</Tag>
                    </Space>
                  ) : (
                    `共 ${quality.total} 条测试点，预期结果、触发动作和核心覆盖项均已检查。`
                  )
                }
              />
            )}

            {viewMode === "map" ? (
              <MindMapTree tree={tree} keyword={keyword} onSelectPath={setSelectedPath} />
            ) : (
              <Table
                className="case-table"
                size="small"
                rowKey="key"
                columns={listColumns}
                dataSource={filteredRows.map((row, index) => ({ ...row, key: row.key || `${index}` }))}
                loading={listLoading}
                pagination={{ pageSize: 12 }}
                scroll={{ x: 1900 }}
              />
            )}
          </section>
        )}

        {activeModule === "exports" && (
          <section className="panel placeholder-page">
            <h2>导出记录（预留）</h2>
            <p>导出记录模块已预留。当前 Excel 导出预览与导出能力仍保留在“用例生成”页。</p>
            <Button type="primary" disabled={!tree} icon={<FileSpreadsheet size={16} />} onClick={handleOpenExcelPreview}>
              打开当前导出预览
            </Button>
          </section>
        )}

        {activeModule === "settings" && (
          <section className="settings-page">
            <section className="case-card settings-card">
              <div className="case-table-title-row">
                <div>
                  <h2>基础设置</h2>
                  <p>选择 AI 模式并查看本地运行状态。</p>
                </div>
                <Segmented
                  value={aiProvider}
                  onChange={(value) => setAiProvider(value as AIProvider)}
                  options={[
                    { label: "Mock AI", value: "mock" },
                    { label: "DeepSeek", value: "deepseek" }
                  ]}
                />
              </div>
            </section>

            {/* 项目模块配置还没有保存/加载接口，暂作为二期配置中心预留。 */}
            {false && (
            <section className="case-card settings-card">
              <div className="case-table-title-row">
                <div>
                  <h2>项目模块配置</h2>
                  <p>当前模块树用于规格解析、测试点归类、用例生成路径和筛选。</p>
                </div>
                <Space>
                  <Button>新增模块</Button>
                  <Button>设置默认范围</Button>
                </Space>
              </div>
              <div className="module-config-tree">
                <div className="module-root">{TEST_SCOPE}</div>
                {PROJECT_MODULES.map((module) => (
                  <div className="module-config-item" key={module.name}>
                    <div className="module-config-title">
                      <strong>{module.name}</strong>
                      <Space size={4}>
                        <Tag color="blue">启用</Tag>
                        <Button type="link" size="small">编辑</Button>
                        <Button type="link" size="small" danger>删除</Button>
                      </Space>
                    </div>
                    <div className="module-config-children">
                      {(module.children || [{ name: module.name }]).map((child) => (
                        <Tag key={child.name}>{child.name}</Tag>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
            )}

            <section className="case-card settings-card">
              <h2>常用用例类型（展示配置，预留）</h2>
              <Select mode="multiple" value={COMMON_CASE_TYPES} options={CASE_TYPE_OPTIONS} maxTagCount="responsive" className="settings-full-control" />
              <h2>默认优先级（展示配置，预留）</h2>
              <Select defaultValue="P1-Medium" options={[{ label: "P0-High", value: "P0-High" }, { label: "P1-Medium", value: "P1-Medium" }, { label: "P2-Low", value: "P2-Low" }]} className="settings-full-control" />
            </section>

            <section className="case-card settings-card prompt-settings-card">
              <h2>提示词模板（展示配置，预留）</h2>
              <label>
                规格解析提示词
                <Input.TextArea autoSize={{ minRows: 5, maxRows: 10 }} defaultValue={SPEC_PARSE_PROMPT_TEMPLATE} />
              </label>
              <label>
                用例生成提示词
                <Input.TextArea autoSize={{ minRows: 4, maxRows: 8 }} defaultValue={CASE_GENERATION_PROMPT_TEMPLATE} />
              </label>
            </section>
          </section>
        )}
      </Layout.Content>

      <NodeEditor tree={tree} selectedPath={selectedPath} onTreeChange={setTree} onClose={() => setSelectedPath(null)} />
      <MindMapEditor
        open={editorOpen}
        tree={projectMindmapTree}
        onChange={(next) => {
          setTree(next);
          setSelectedPath([]);
        }}
        onClose={() => setEditorOpen(false)}
        onExportExcel={handleOpenExcelPreview}
      />
      <Drawer
        title="编辑测试用例"
        open={Boolean(editingCase)}
        width={520}
        onClose={() => {
          setEditingCase(null);
          setCaseDraft(null);
        }}
        extra={
          <Space>
            <Button
              onClick={() => {
                setEditingCase(null);
                setCaseDraft(null);
              }}
            >
              取消
            </Button>
            <Button type="primary" onClick={saveCaseDraft}>
              保存
            </Button>
          </Space>
        }
      >
        {caseDraft && (
          <Space direction="vertical" size="middle" className="case-editor-form">
            <label>
              用例标题
              <Input value={caseDraft.title} onChange={(event) => setCaseDraft({ ...caseDraft, title: event.target.value })} />
            </label>
            <label>
              功能模块
              <Input value={moduleFromFolder(caseDraft.folder)} readOnly />
            </label>
            <label>
              测试路径
              <Input value={caseDraft.folder} onChange={(event) => setCaseDraft({ ...caseDraft, folder: event.target.value })} />
            </label>
            <label>
              用例类型
              <Select value={caseDraft.type} onChange={(value) => setCaseDraft({ ...caseDraft, type: value })} options={caseTypeOptions} />
            </label>
            <label>
              优先级
              <Select
                value={caseDraft.priority}
                onChange={(value) => setCaseDraft({ ...caseDraft, priority: value as CasePriority })}
                options={[
                  { label: "P0-High", value: "P0-High" },
                  { label: "P1-Medium", value: "P1-Medium" },
                  { label: "P2-Low", value: "P2-Low" }
                ]}
              />
            </label>
            <label>
              前置条件
              <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} value={caseDraft.preconditions} onChange={(event) => setCaseDraft({ ...caseDraft, preconditions: event.target.value })} />
            </label>
            <label>
              操作步骤
              <Input.TextArea autoSize={{ minRows: 5, maxRows: 12 }} value={caseDraft.steps} onChange={(event) => setCaseDraft({ ...caseDraft, steps: event.target.value })} />
            </label>
            <label>
              预期结果
              <Input.TextArea autoSize={{ minRows: 4, maxRows: 10 }} value={caseDraft.expectedResult} onChange={(event) => setCaseDraft({ ...caseDraft, expectedResult: event.target.value })} />
            </label>
            <Space>
              <label>
                执行预估
                <Input value={caseDraft.executionEstimate} onChange={(event) => setCaseDraft({ ...caseDraft, executionEstimate: event.target.value })} />
              </label>
              <label>
                人力预估
                <Input value={caseDraft.manHourEstimate} onChange={(event) => setCaseDraft({ ...caseDraft, manHourEstimate: event.target.value })} />
              </label>
            </Space>
            <Popconfirm title="确认删除该用例？" okText="删除" cancelText="取消" onConfirm={() => deleteCase(caseDraft.id)}>
              <Button danger>删除当前用例</Button>
            </Popconfirm>
          </Space>
        )}
      </Drawer>
      <Drawer
        title="用例详情"
        open={previewPanelOpen}
        onClose={() => {
          setPreviewPanelOpen(false);
          setPreviewEditing(false);
        }}
        width={420}
        destroyOnClose
      >
        <CasePreviewPanel
          previewCase={previewCase}
          previewEditing={previewEditing}
          focusArea={previewFocus}
          onEdit={() => setPreviewEditing(true)}
          onCancel={() => setPreviewEditing(false)}
          onSave={savePreviewCase}
        />
      </Drawer>
      <Drawer
        title="测试点详情"
        open={testPointDrawerOpen}
        onClose={() => setTestPointDrawerOpen(false)}
        width={520}
        extra={
          <Space>
            <Button onClick={() => message.info("AI优化测试点将在二期接入")}>AI优化测试点（预留）</Button>
            <Button type="primary" onClick={saveTestPointDraft}>保存修改</Button>
          </Space>
        }
      >
        {testPointDraft && (
          <Space direction="vertical" size="middle" className="case-editor-form">
            <label>
              测试点名称
              <Input value={testPointDraft.title} onChange={(event) => setTestPointDraft({ ...testPointDraft, title: event.target.value })} />
            </label>
            <label>
              所属功能模块
              <Input value={testPointDraft.module} onChange={(event) => setTestPointDraft({ ...testPointDraft, module: event.target.value })} />
            </label>
            <label>
              测试类型
              <Input value={testPointDraft.category} onChange={(event) => setTestPointDraft({ ...testPointDraft, category: event.target.value })} />
            </label>
            <label>
              子模块
              <Input value={testPointDraft.section || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, section: event.target.value })} />
            </label>
            <label>
              测试路径
              <Input value={testPointDraft.folder || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, folder: event.target.value })} />
            </label>
            <label>
              测试维度
              <Input value={testPointDraft.dimension || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, dimension: event.target.value })} />
            </label>
            <label>
              设计方法
              <Input value={testPointDraft.designMethod || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, designMethod: event.target.value })} />
            </label>
            <label>
              优先级
              <Select
                value={testPointDraft.priority}
                onChange={(value) => setTestPointDraft({ ...testPointDraft, priority: value as CasePriority })}
                options={[
                  { label: "P0-High", value: "P0-High" },
                  { label: "P1-Medium", value: "P1-Medium" },
                  { label: "P2-Low", value: "P2-Low" }
                ]}
              />
            </label>
            <label>
              来源规格片段
              <Input.TextArea
                autoSize={{ minRows: 3, maxRows: 6 }}
                value={testPointDraft.sourceRequirement || testPointDraft.fullText || ""}
                onChange={(event) => setTestPointDraft({ ...testPointDraft, sourceRequirement: event.target.value })}
                placeholder="未提供"
              />
            </label>
            <label>
              简要前置条件
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} value={testPointDraft.briefPrecondition || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, briefPrecondition: event.target.value })} placeholder="未提供" />
            </label>
            <label>
              简要触发条件
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} value={testPointDraft.briefAction || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, briefAction: event.target.value })} placeholder="未提供" />
            </label>
            <label>
              简要预期结果
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} value={testPointDraft.briefExpected || ""} onChange={(event) => setTestPointDraft({ ...testPointDraft, briefExpected: event.target.value })} placeholder="未提供" />
            </label>
            <div className="preview-field">
              <span>关联关键规则</span>
              <div>{keyRules.slice(0, 2).join("；") || "-"}</div>
            </div>
            <div className="preview-field">
              <span>设计方法</span>
              <div><Tag color="purple">{testPointDraft.designMethod || "未提供"}</Tag></div>
            </div>
            <div className="preview-field">
              <span>前置条件建议</span>
              <div>冰箱已上电，设备处于正常运行状态</div>
            </div>
            <div className="preview-field">
              <span>预期验证方向</span>
              <div>围绕状态切换、显示反馈、异常恢复和边界条件进行验证</div>
            </div>
            <div className="preview-field">
              <span>风险提示</span>
              <div>{isRiskTestPoint(testPointDraft) ? "该测试点包含异常、边界、保护或告警类风险关键词" : "暂无明显风险"}</div>
            </div>
            <Checkbox
              checked={selectedSpecTestPointIds.includes(testPointDraft.id)}
              onChange={(event) =>
                setSelectedSpecTestPointIds((ids) => (event.target.checked ? Array.from(new Set([...ids, testPointDraft.id])) : ids.filter((id) => id !== testPointDraft.id)))
              }
            >
              加入用例生成
            </Checkbox>
            <Space>
              <Button type="primary" onClick={saveTestPointDraft}>保存修改</Button>
              <Button onClick={() => setSelectedSpecTestPointIds((ids) => Array.from(new Set([...ids, testPointDraft.id])))}>加入用例生成</Button>
              <Popconfirm title="确认删除该测试点？" okText="删除" cancelText="取消" onConfirm={() => deleteTestPoint(testPointDraft.id)}>
                <Button danger>删除测试点</Button>
              </Popconfirm>
            </Space>
          </Space>
        )}
      </Drawer>
      <Modal title="已识别关键规则" open={rulesModalOpen} footer={null} onCancel={() => setRulesModalOpen(false)} width={680}>
        <ol className="rules-modal-list">
          {keyRules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ol>
      </Modal>
      <Modal title="质量检查详情" open={qualityModalOpen} footer={null} onCancel={() => setQualityModalOpen(false)} width={560}>
        <Space wrap>
          <Tag color={caseQuality.missingPreconditions ? "orange" : "green"}>缺少前置条件 {caseQuality.missingPreconditions}</Tag>
          <Tag color={caseQuality.missingSteps ? "orange" : "green"}>缺少操作步骤 {caseQuality.missingSteps}</Tag>
          <Tag color={caseQuality.missingExpected ? "orange" : "green"}>缺少预期结果 {caseQuality.missingExpected}</Tag>
          <Tag color={caseQuality.numberingMismatch ? "orange" : "green"}>步骤编号不匹配 {caseQuality.numberingMismatch}</Tag>
          <Tag color={caseQuality.duplicateTitle ? "orange" : "green"}>重复用例标题 {caseQuality.duplicateTitle}</Tag>
          <Tag color={caseQuality.missingAppSync ? "orange" : "green"}>APP同步检查不足 {caseQuality.missingAppSync}</Tag>
          <Tag color={caseQuality.missingHmiCheck ? "orange" : "green"}>HMI检查不足 {caseQuality.missingHmiCheck}</Tag>
        </Space>
      </Modal>
      <Modal
        title="Excel 导出预览"
        open={previewOpen}
        onCancel={() => setPreviewOpen(false)}
        onOk={handleConfirmExcel}
        okText="确认导出 Excel"
        cancelText="取消"
        width="92vw"
        confirmLoading={loading}
      >
        <Space direction="vertical" size="middle" className="drawer-stack">
          <Space wrap>
            <Statistic title="总用例数" value={exportPreview?.total || 0} />
            <Statistic title="P0" value={exportPreview?.priority_counts?.["P0-High"] || 0} />
            <Statistic title="P1" value={exportPreview?.priority_counts?.["P1-Medium"] || 0} />
            <Statistic title="P2" value={exportPreview?.priority_counts?.["P2-Low"] || 0} />
            <Statistic title="预期结果为空" value={exportPreview?.empty_expected_count || 0} />
          </Space>
          {(exportPreview?.empty_expected_count || 0) > 0 && <Alert type="warning" showIcon message="存在预期结果为空的用例" />}
          {tree && validateExportTree(tree).length > 0 && (
            <Alert type="warning" showIcon message="存在层级问题" description={validateExportTree(tree).slice(0, 5).join("；")} />
          )}
          <Table
            size="small"
            rowKey="key"
            columns={exportColumns}
            dataSource={(exportPreview?.cases || []).slice(0, 10).map((row, index) => ({ ...row, key: `${index}` }))}
            pagination={false}
            scroll={{ x: 1800, y: 420 }}
          />
        </Space>
      </Modal>
    </Layout>
  );
}

// —— 下列为与主页面同文件的表格列定义与纯函数工具，供列表/导出预览复用 ——

const listColumns: ColumnsType<ExportPreviewRow> = [
  { title: "Module", dataIndex: "Module", width: 110 },
  { title: "Section", dataIndex: "Section", width: 130 },
  { title: "Folder", dataIndex: "Folder", width: 260 },
  { title: "Title", dataIndex: "Title", width: 300 },
  { title: "Type", dataIndex: "Type", width: 130 },
  { title: "Priority", dataIndex: "Priority", width: 130 },
  { title: "Preconditions", dataIndex: "Preconditions", width: 280, render: (value: string) => <span className="cell-preline">{value}</span> },
  { title: "Steps", dataIndex: "Steps", width: 340, render: (value: string) => <span className="cell-preline">{value}</span> },
  { title: "Expected Result", dataIndex: "Expected Result", width: 380, render: (value: string) => <span className="cell-preline">{value}</span> },
  { title: "Execution Estimate", dataIndex: "Execution Estimate", width: 180 },
  { title: "Man-hour Estimate", dataIndex: "Man-hour Estimate", width: 180 }
];

const exportColumns: ColumnsType<ExportPreviewRow> = [
  { title: "Module", dataIndex: "Module", width: 160 },
  { title: "Section", dataIndex: "Section", width: 180 },
  { title: "Folder", dataIndex: "Folder", width: 170 },
  { title: "Title", dataIndex: "Title", width: 360 },
  { title: "Type", dataIndex: "Type", width: 130 },
  { title: "Priority", dataIndex: "Priority", width: 130 },
  { title: "Preconditions", dataIndex: "Preconditions", width: 220 },
  { title: "Steps", dataIndex: "Steps", width: 320, render: (value: string) => <span className="cell-preline">{value}</span> },
  { title: "Expected Result", dataIndex: "Expected Result", width: 340 },
  { title: "Execution Estimate", dataIndex: "Execution Estimate", width: 180 },
  { title: "Man-hour Estimate", dataIndex: "Man-hour Estimate", width: 160 },
  { title: "Status", dataIndex: "Status", width: 120 },
  { title: "Quality Warnings", dataIndex: "Quality Warnings", width: 260, render: (value: string) => <span className="cell-preline">{value}</span> }
];

const caseTypeOptions = [{ label: "全部", value: "all" }, ...CASE_TYPE_OPTIONS];

function renderTestPointGroups(
  points: TestPointOption[],
  groupMode: "module" | "priority",
  selectedIds: string[],
  setSelectedIds: (ids: string[]) => void,
  expandedKeys: string[],
  setExpandedKeys: (keys: string[]) => void,
  onPreviewPoint?: (point: TestPointOption) => void
) {
  const toggleGroup = (key: string) => {
    setExpandedKeys(expandedKeys.includes(key) ? expandedKeys.filter((item) => item !== key) : [...expandedKeys, key]);
  };
  const togglePoint = (id: string) => {
    setSelectedIds(selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]);
  };
  const selectGroup = (items: TestPointOption[]) => {
    setSelectedIds(Array.from(new Set([...selectedIds, ...items.map((item) => item.id)])));
  };
  const unselectGroup = (items: TestPointOption[]) => {
    const ids = new Set(items.map((item) => item.id));
    setSelectedIds(selectedIds.filter((id) => !ids.has(id)));
  };
  if (groupMode === "priority") {
    const groups = new Map<string, TestPointOption[]>();
    points.forEach((point) => {
      groups.set(point.priority, [...(groups.get(point.priority) || []), point]);
    });
    return Array.from(groups.entries()).map(([key, items]) => {
      const open = expandedKeys.includes(key);
      const checkedCount = items.filter((item) => selectedIds.includes(item.id)).length;
      return (
        <div className="testpoint-group" key={key}>
          <button className="testpoint-group-title" onClick={() => toggleGroup(key)}>
            <span>{open ? "▾" : "▸"} {key}</span>
            <Tag color={checkedCount ? "blue" : "default"}>{checkedCount}/{items.length}</Tag>
          </button>
          {open && (
            <div className="testpoint-items">
              <Checkbox
                className="testpoint-group-checkall"
                indeterminate={checkedCount > 0 && checkedCount < items.length}
                checked={checkedCount === items.length}
                onChange={(event) => (event.target.checked ? selectGroup(items) : unselectGroup(items))}
              >
                全选当前分组
              </Checkbox>
              {items.map((point) => (
                <label key={point.id} className="testpoint-item">
                  <Checkbox checked={selectedIds.includes(point.id)} onChange={() => togglePoint(point.id)} />
                  <span onClick={() => onPreviewPoint?.(point)}>{point.title}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      );
    });
  }

  const moduleMap = new Map<string, Map<string, TestPointOption[]>>();
  points.forEach((point) => {
    const moduleName = point.module || "未识别模块";
    const sectionName = point.section || point.category || "功能校验";
    if (!moduleMap.has(moduleName)) moduleMap.set(moduleName, new Map());
    const sectionMap = moduleMap.get(moduleName)!;
    sectionMap.set(sectionName, [...(sectionMap.get(sectionName) || []), point]);
  });

  return Array.from(moduleMap.entries()).map(([moduleName, sectionMap]) => {
    const moduleKey = `module:${moduleName}`;
    const moduleItems = Array.from(sectionMap.values()).flat();
    const moduleOpen = expandedKeys.includes(moduleKey);
    const moduleChecked = moduleItems.filter((item) => selectedIds.includes(item.id)).length;
    return (
      <div className="testpoint-group" key={moduleKey}>
        <button className="testpoint-group-title" onClick={() => toggleGroup(moduleKey)}>
          <span>{moduleOpen ? "▾" : "▸"} {moduleName}</span>
          <Tag color={moduleChecked ? "blue" : "default"}>{moduleChecked}/{moduleItems.length}</Tag>
        </button>
        {moduleOpen && (
          <div className="testpoint-items">
            <Checkbox
              className="testpoint-group-checkall"
              indeterminate={moduleChecked > 0 && moduleChecked < moduleItems.length}
              checked={moduleChecked === moduleItems.length}
              onChange={(event) => (event.target.checked ? selectGroup(moduleItems) : unselectGroup(moduleItems))}
            >
              全选当前模块
            </Checkbox>
            {Array.from(sectionMap.entries()).map(([sectionName, sectionItems]) => {
              const sectionKey = `section:${moduleName}:${sectionName}`;
              const sectionOpen = expandedKeys.includes(sectionKey);
              const sectionChecked = sectionItems.filter((item) => selectedIds.includes(item.id)).length;
              return (
                <div key={sectionKey} className="testpoint-subgroup">
                  <button className="testpoint-group-title subgroup-title" onClick={() => toggleGroup(sectionKey)}>
                    <span>{sectionOpen ? "▾" : "▸"} {sectionName}</span>
                    <Tag color={sectionChecked ? "blue" : "default"}>{sectionChecked}/{sectionItems.length}</Tag>
                  </button>
                  {sectionOpen && sectionItems.map((point) => (
                    <label key={point.id} className="testpoint-item">
                      <Checkbox checked={selectedIds.includes(point.id)} onChange={() => togglePoint(point.id)} />
                      <span onClick={() => onPreviewPoint?.(point)}>{point.title}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  });
}

function CasePreviewPanel({
  previewCase,
  previewEditing,
  focusArea,
  onEdit,
  onCancel,
  onSave
}: {
  previewCase: TestCaseItem | null;
  previewEditing: boolean;
  focusArea: CasePreviewFocus;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (item: TestCaseItem) => void;
}) {
  const [draft, setDraft] = useState<TestCaseItem | null>(previewCase);
  const stepsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDraft(previewCase);
  }, [previewCase]);

  useEffect(() => {
    if (focusArea !== "steps" || !previewCase || previewEditing) return;
    const timer = window.setTimeout(() => {
      stepsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 20);
    return () => window.clearTimeout(timer);
  }, [focusArea, previewCase, previewEditing]);

  if (!previewCase || !draft) {
    return (
      <aside className="case-preview-panel">
        <h2>生成预览</h2>
        <Empty description="请选择测试点或生成用例后查看预览" />
      </aside>
    );
  }

  const field = (label: string, value: ReactNode) => (
    <div className="preview-field">
      <span>{label}</span>
      <div>{value}</div>
    </div>
  );

  return (
    <aside className="case-preview-panel">
      <div className="case-preview-header">
        <h2>生成预览</h2>
        <Button size="small" onClick={previewEditing ? onCancel : onEdit}>{previewEditing ? "取消" : "编辑"}</Button>
      </div>
      {previewEditing ? (
        <Space direction="vertical" className="preview-edit-form">
          <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          <Select value={draft.priority} onChange={(value) => setDraft({ ...draft, priority: value as CasePriority })} options={[{ label: "P0-High", value: "P0-High" }, { label: "P1-Medium", value: "P1-Medium" }, { label: "P2-Low", value: "P2-Low" }]} />
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} value={draft.preconditions} onChange={(event) => setDraft({ ...draft, preconditions: event.target.value })} />
          <Input.TextArea autoSize={{ minRows: 4, maxRows: 8 }} value={draft.steps} onChange={(event) => setDraft({ ...draft, steps: event.target.value })} />
          <Input.TextArea autoSize={{ minRows: 4, maxRows: 8 }} value={draft.expectedResult} onChange={(event) => setDraft({ ...draft, expectedResult: event.target.value })} />
          <Button type="primary" onClick={() => onSave(draft)}>保存修改</Button>
        </Space>
      ) : (
        <div className="preview-field-list">
          {field("用例标题", previewCase.title)}
          {field("Module", previewCase.module || moduleFromFolder(previewCase.folder))}
          {field("Section", previewCase.section || "未提供")}
          {field("Folder", previewCase.folder)}
          {field("用例类型", <Tag color="blue">{previewCase.type}</Tag>)}
          {field("优先级", <Tag color={previewCase.priority === "P0-High" ? "red" : previewCase.priority === "P1-Medium" ? "blue" : "default"}>{previewCase.priority}</Tag>)}
          {field("前置条件", (() => {
            const preLines = previewCase.preconditions?.split("\n").map((l) => l.trim()).filter(Boolean) || [];
            if (!preLines.length) return <span className="missing-warning">⚠ 缺少前置条件</span>;
            return (
              <ol className="preview-ordered-list">
                {preLines.map((line, i) => <li key={i}>{line.replace(/^\d+[.、]\s*/, "")}</li>)}
              </ol>
            );
          })())}
          <div ref={stepsRef}>
            {(() => {
              const stepLines = previewCase.steps?.split("\n").map((l) => l.trim()).filter(Boolean) || [];
              const expLines = previewCase.expectedResult?.split("\n").map((l) => l.trim()).filter(Boolean) || [];
              const mismatch = stepLines.length !== expLines.length && stepLines.length > 0 && expLines.length > 0;
              return (
                <>
                  {mismatch && (
                    <div className="preview-field">
                      <span />
                      <div><Tag color="warning">操作步骤与预期结果数量不一致，请人工确认</Tag></div>
                    </div>
                  )}
                  {field("操作步骤", renderNumberedText(previewCase.steps, "暂无操作步骤"))}
                  {field("预期结果", renderNumberedText(previewCase.expectedResult, "暂无预期结果"))}
                </>
              );
            })()}
          </div>
          {field("Execution Estimate", previewCase.executionEstimate || "未提供")}
          {field("Man-hour Estimate", previewCase.manHourEstimate || "未提供")}
          {previewCase.qualityWarnings?.length ? field("质量告警", <ul className="preview-ordered-list">{previewCase.qualityWarnings.map((item) => <li key={item}>{item}</li>)}</ul>) : null}
          {field("生成说明", "基于当前测试点和生成策略自动整理，可继续人工修订。")}
        </div>
      )}
    </aside>
  );
}

function normalizeNumberedList(items: string[]): string[] {
  const leadingNumberRe = /^(?:\d+[.、）)]\s*|（\d+）\s*|\(\d+\)\s*|步骤\d+[：:]\s*|预期\d+[：:]\s*)/;
  return items.map((item) => item.replace(leadingNumberRe, "").trim()).filter(Boolean);
}

function renderNumberedText(value: string, emptyText = "未提供") {
  const leadingNumberRe = /^(?:\d+[.、）)]\s*|（\d+）\s*|\(\d+\)\s*|步骤\d+[：:]\s*|预期\d+[：:]\s*)/;
  const lines = value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return <span>{emptyText}</span>;
  return (
    <ol className="preview-ordered-list">
      {lines.map((line, index) => (
        <li key={`${index}`}>{line.replace(leadingNumberRe, "")}</li>
      ))}
    </ol>
  );
}

function isRiskTestPoint(point: TestPointOption) {
  return point.priority === "P0-High" || /故障|报警|告警|异常|断电|断网|边界|互斥|保护|阈值/i.test(`${point.title} ${point.fullText} ${point.category}`);
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size}B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)}KB`;
  return `${(size / 1024 / 1024).toFixed(1)}MB`;
}

function buildPreconditionsFromPoint(point: TestPointOption): string {
  // Generate fallback preconditions when none provided by AI.
  const title = point.title || "";
  const context = `${title} ${point.folder || ""} ${point.briefPrecondition || ""}`;
  const isDisplay = /显示屏|显示板|按键|熄灭|点亮/.test(context);

  if (isDisplay) {
    const pre = ["冰箱已上电，显示板工作正常", "设备处于正常运行状态"];
    if (/门.*关|关.*门|门关闭/.test(context)) pre.push("冰箱门处于关闭状态");
    else if (/门.*开|开.*门|门打开|门未关/.test(context)) pre.push("冰箱门处于打开状态");
    if (/熄灭状态|处于熄灭/.test(context) || (/点亮/.test(title) && /熄灭/.test(point.briefPrecondition || "")))
      pre.push("显示屏处于熄灭状态");
    else if (/点亮状态|处于点亮/.test(context) || (/熄灭/.test(title) && !/不熄灭/.test(title)))
      pre.push("显示屏处于点亮状态");
    return pre.map((item, i) => `${i + 1}. ${item}`).join("\n");
  }

  if (point.briefPrecondition) {
    const parts = point.briefPrecondition.split(/[，,；;]/).map((s) => s.trim()).filter(Boolean);
    return parts.map((item, i) => `${i + 1}. ${item}`).join("\n");
  }
  return "1. 冰箱已上电并联网\n2. 已进入对应功能页面";
}

function normalizeApiCases(rows: Array<Record<string, unknown>>, sourcePoints: TestPointOption[]): TestCaseItem[] {
  // API 使用 Excel 表头作为字段名，这里转换为前端表格模型并补齐质量状态。
  const fallback = buildCaseListFromTestPoints(sourcePoints);
  return rows.map((row, index) => {
    const base = fallback[index] || fallback[0];
    const sourcePoint = sourcePoints[index] || sourcePoints[0];

    // Steps: normalize (strip leading numbers, re-add when displaying)
    const rawSteps = row.Steps;
    const rawStepsArr = Array.isArray(rawSteps) && rawSteps.length > 0
      ? normalizeNumberedList(rawSteps.map(String))
      : normalizeNumberedList((String(!Array.isArray(rawSteps) && rawSteps ? rawSteps : "") || base?.steps || "").split("\n").filter(Boolean));
    const steps = rawStepsArr.map((item, i) => `${i + 1}. ${item}`).join("\n");

    // Expected Result: normalize
    const rawExpected = row["Expected Result"];
    const rawExpectedArr = Array.isArray(rawExpected) && rawExpected.length > 0
      ? normalizeNumberedList(rawExpected.map(String))
      : normalizeNumberedList((String(!Array.isArray(rawExpected) && rawExpected ? rawExpected : "") || "").split("\n").filter(Boolean));
    const briefFallbackArr = sourcePoint?.briefExpected ? [sourcePoint.briefExpected] : [];
    const finalExpectedArr = rawExpectedArr.length > 0 ? rawExpectedArr : briefFallbackArr;
    const expected = finalExpectedArr.length > 0
      ? finalExpectedArr.map((item, i) => `${i + 1}. ${item}`).join("\n")
      : base?.expectedResult || "";

    // Preconditions: use array from API, fallback to briefPrecondition-based generation
    const rawPre = row.Preconditions;
    let preconditions: string;
    if (Array.isArray(rawPre) && rawPre.length > 0) {
      preconditions = normalizeNumberedList(rawPre.map(String)).map((item, i) => `${i + 1}. ${item}`).join("\n");
    } else if (typeof rawPre === "string" && rawPre.trim()) {
      preconditions = normalizeNumberedList(rawPre.split("\n").filter(Boolean)).map((item, i) => `${i + 1}. ${item}`).join("\n");
    } else {
      preconditions = sourcePoint ? buildPreconditionsFromPoint(sourcePoint) : "1. 冰箱已上电并联网\n2. 已进入对应功能页面";
    }

    const qualityWarnings = Array.isArray(row.qualityWarnings)
      ? row.qualityWarnings.map(String)
      : Array.isArray(row["Quality Warnings"])
      ? row["Quality Warnings"].map(String)
      : typeof row["Quality Warnings"] === "string" && row["Quality Warnings"].trim()
      ? row["Quality Warnings"].split(/\n|；|;/).map((item) => item.trim()).filter(Boolean)
      : validateGeneratedCaseText(steps, expected, String(row.sourceRequirement || ""));
    if (!preconditions.trim()) qualityWarnings.push("缺少前置条件");

    return {
      id: String(row.id || `case_${index + 1}`),
      module: String(row.Module || base?.module || "-"),
      section: String(row.Section || base?.section || "-"),
      folder: String(row.Folder || base?.folder || "-"),
      title: String(row.Title || base?.title || "-"),
      type: normalizeCaseType(String(row.Type || base?.type || "Functionality")),
      priority: normalizeCasePriority(String(row.Priority || base?.priority || "P1-Medium")),
      preconditions,
      steps,
      expectedResult: expected,
      executionEstimate: String(row["Execution Estimate"] || base?.executionEstimate || "3m"),
      manHourEstimate: String(row["Man-hour Estimate"] || base?.manHourEstimate || "3m"),
      sourcePath: base?.sourcePath || [String(index)],
      status: resolveCaseStatusByWarnings(String(row.Status || row.status || ""), qualityWarnings),
      qualityWarnings
    };
  });
}

function validateGeneratedCaseText(stepsText: string, expectedText: string, sourceText: string) {
  const steps = splitNumberedText(stepsText);
  const expected = splitNumberedText(expectedText);
  const warnings: string[] = [];
  if (steps.length !== expected.length) warnings.push("\u64cd\u4f5c\u6b65\u9aa4\u4e0e\u9884\u671f\u7ed3\u679c\u6570\u91cf\u4e0d\u4e00\u81f4");
  if (expected.some((item) => item.trim().startsWith("\u9a8c\u8bc1"))) warnings.push("\u9884\u671f\u7ed3\u679c\u5b58\u5728\u5197\u4f59\u9a8c\u8bc1\u8868\u8ff0");
  if (steps.some((item) => /执行.*测试|进行.*校验|^观察状态$|^观察功能状态$|执行.*功能/.test(item))) warnings.push("\u64cd\u4f5c\u6b65\u9aa4\u4e0d\u591f\u5177\u4f53");
  if (/边界|阈值/.test(`${stepsText} ${expectedText}`) && !/\d+(?:\.\d+)?\s*(秒|分钟|分|℃|度|次|%)/.test(`${stepsText} ${expectedText}`)) warnings.push("边界测试缺少具体边界值");
  if (["\u8702\u9e23\u5668", "Toast", "\u65e5\u5fd7", "\u6545\u969c\u7801"].some((word) => `${stepsText} ${expectedText}`.includes(word) && !sourceText.includes(word))) warnings.push("\u7591\u4f3c\u5f15\u5165\u9700\u6c42\u5916\u9884\u671f");
  return warnings;
}

function splitNumberedText(value: string) {
  return value.split(/\n+/).map((item) => item.replace(/^\d+[.、]\s*/, "").trim()).filter(Boolean);
}

function inferGroupFromDimension(dimension?: string): string {
  const map: Record<string, string> = {
    "正常功能": "基本功能",
    "边界测试": "时间边界测试",
    "异常/无效操作": "异常/无效操作",
    "异常/边界": "异常/无效操作",
    "状态保持": "状态保持",
    "同步一致性": "同步一致性",
    "UI文案": "UI文案",
    "权限/锁定": "权限/锁定"
  };
  return map[dimension?.trim() || ""] || dimension?.trim() || "基本功能";
}

function inferDesignMethod(title?: string, dimension?: string): string {
  const text = `${title || ""} ${dimension || ""}`;
  if (/边界|阈值|不足|超过|恰好|\d+\s*(秒|分钟|分|℃|度|次)/.test(text)) return "边界值分析";
  if (/无效|提前|中断|取消|快速|短按|松开|断电|断网|OTA/.test(text)) return "错误推测法";
  if (/锁定|解锁|点亮|熄灭|开启|关闭|状态|保持/.test(text)) return "状态迁移测试";
  if (/同步|一致|App|APP|插件|显示板|小爱|自动化/.test(text)) return "多端一致性";
  if (/图标|文案|标题|按钮|指示灯|显示|UI/.test(text)) return "UI/文案/图标检查";
  if (/反复|频繁|长时间|稳定|可靠/.test(text)) return "可靠性/稳定性";
  return "功能路径测试";
}

const DIMENSION_LIKE_VALUES = new Set(["正常功能", "边界测试", "异常/无效操作", "异常/边界", "状态保持", "同步一致性", "UI文案", "功能校验", "规格功能", "正常场景"]);

function normalizeApiTestPoint(point: TestPointOption, index: number): TestPointOption {
  // 兼容不同模型返回的 folder/module 字段，确保列表、导图、用例生成使用同一条路径。
  const folder = String(point.folder || point.pathNames?.join(" > ") || "");
  const parts = folder.split(">").map((item) => item.trim()).filter(Boolean);
  const normalizedModule = String(point.module || parts[0] || "未识别模块");
  const module = normalizedModule === "冰箱软件测试点" ? String(parts[0] && parts[0] !== "冰箱软件测试点" ? parts[0] : "未识别模块") : normalizedModule;
  // section should be a business function group (e.g. 自动熄灭), NOT a dimension value
  const rawSection = String(point.section || point.category || parts[1] || "功能校验");
  const section = DIMENSION_LIKE_VALUES.has(rawSection) ? "功能校验" : rawSection;
  const group = point.group?.trim() || (parts[2] && !DIMENSION_LIKE_VALUES.has(parts[2]) ? parts[2] : "") || inferGroupFromDimension(point.dimension);
  const scenario = group || parts[2] || point.dimension || "功能校验";
  const title = String(point.title || point.fullText || `测试点 ${index + 1}`);
  const id = String(point.id || `TP-${String(index + 1).padStart(3, "0")}`);
  return {
    ...point,
    id,
    title,
    fullText: String(point.fullText || `${title}：${point.description || ""}`),
    module,
    section,
    group,
    category: section,
    priority: (point.suggestedPriority || point.priority || "P1-Medium") as CasePriority,
    path: point.path?.length ? point.path : [index],
    pathNames: point.pathNames?.length ? point.pathNames : [module, section, scenario, title],
    dimension: point.dimension,
    designMethod: point.designMethod || inferDesignMethod(point.title, point.dimension),
    description: point.description,
    briefPrecondition: point.briefPrecondition,
    briefAction: point.briefAction,
    briefExpected: point.briefExpected,
    suggestedType: point.suggestedType,
    sourceRequirement: point.sourceRequirement,
    needConfirm: Boolean(point.needConfirm),
    confirmNote: point.confirmNote || "",
    selected: point.selected !== false,
    moduleRecognition: point.moduleRecognition || {
      testScope: TEST_SCOPE,
      primaryModule: module,
      secondaryModule: section,
      scenario,
      testPath: folder || `${module} > ${section} > ${scenario}`,
      confidence: 1,
      ambiguous: Boolean(point.needConfirm),
      candidatePaths: []
    }
  };
}

function resolveCaseStatus(item: TestCaseItem) {
  if (item.qualityWarnings?.length) return "待确认";
  if (item.status === "已编辑" || item.status === "待确认" || item.status === "已生成" || item.status === "生成失败") return item.status;
  if (!item.title || !item.steps || !item.expectedResult) return "生成失败";
  return "已生成";
}

function normalizeCaseType(value: string) {
  const text = value.trim();
  if (["功能", "功能测试", "主流程", "正常功能"].includes(text)) return "Functionality";
  if (["边界", "边界测试", "异常", "异常测试", "无效操作"].includes(text)) return "Exception & Boundary";
  if (["可用性", "易用性", "UI", "显示"].includes(text)) return "Usability";
  if (["集成", "同步", "联动"].includes(text)) return "Integration";
  if (["恢复", "恢复测试"].includes(text)) return "Recovery";
  if (["稳定性", "压力", "可靠性"].includes(text)) return "Stability";
  return text || "Functionality";
}

function normalizeCasePriority(value: string): CasePriority {
  const text = value.trim();
  if (["P0", "High", "高", "高优先级", "P0 - High"].includes(text)) return "P0-High";
  if (["P1", "Medium", "中", "中优先级", "P1 - Medium"].includes(text)) return "P1-Medium";
  if (["P2", "Low", "低", "低优先级", "P2 - Low"].includes(text)) return "P2-Low";
  return (["P0-High", "P1-Medium", "P2-Low"].includes(text) ? text : "P1-Medium") as CasePriority;
}

function resolveCaseStatusByWarnings(rawStatus: string, warnings: string[]) {
  if (warnings.length) return "待确认" as TestCaseItem["status"];
  if (rawStatus === "已编辑" || rawStatus === "待确认" || rawStatus === "已生成" || rawStatus === "生成失败") return rawStatus as TestCaseItem["status"];
  return "已生成" as TestCaseItem["status"];
}

function sanitizeSuccessMessage(messageText: unknown, caseCount: number) {
  const fallback = `测试用例生成成功，共生成 ${caseCount} 条用例`;
  if (typeof messageText !== "string") return fallback;
  const text = messageText.trim();
  if (!text || text === "????" || text.includes("undefined") || text.includes("[object Object]")) return fallback;
  return text;
}

function moduleFromFolder(folder: string) {
  return splitCasePath(folder).primaryModule;
}

function splitCasePath(folder: string) {
  const parts = folder.split(">").map((item) => item.trim()).filter(Boolean);
  return {
    primaryModule: parts[0] || "-",
    secondaryModule: parts[1] || "-",
    scenario: parts[2] || "-",
    module: parts[0] || "-",
    subModule: parts[1] || "-"
  };
}

function extractModules(tree: TreeNode | null) {
  if (!tree) return PROJECT_MODULES.map((item) => item.name);
  return Array.from(new Set(extractTestPoints(tree).map((point) => point.module))).slice(0, 12);
}

function extractKeyRules(tree: TreeNode | null) {
  const fallback = ["插件设置冷藏温度后显示板同步更新", "组合键触发解锁时避免误操作", "App 推送需覆盖门未关异常场景", "OTA 升级后需执行核心功能回归", "智能功能触发条件需明确阈值和状态"];
  if (!tree) return fallback;
  const leaves: string[] = [];
  walkTree(tree, (node) => {
    if (!node.children?.length) leaves.push(cleanNodeText(node.name));
  });
  const candidates = leaves.filter((item) => /互斥|故障|报警|告警|开门|关门|阈值|联动|同步|显示板|推送|小爱|自动化|快捷卡片|OTA|升级|灵云|峰谷|离子净化|优先级/i.test(item));
  return unique(candidates).slice(0, 6).concat(fallback).slice(0, 6);
}

function extractRiskTips(warnings: string[], tree: TreeNode | null) {
  const tips = [...warnings];
  const allText = tree ? collectTreeText(tree) : "";
  if (tree && !/阈值|温度|℃|度|上限|下限|边界/.test(allText)) tips.push("阈值缺失");
  if (tree && !/状态|条件|前提|进入|退出/.test(allText)) tips.push("状态条件不完整");
  if (/插件|APP|App|显示板|HMI|面板/i.test(allText) && !/同步|一致|联动/.test(allText)) tips.push("插件与显示板同步规则不明确");
  if (/APP|App|米家|云端/i.test(allText) && !/断网|离线|网络异常|重连|恢复/.test(allText)) tips.push("App联动异常场景缺失");
  if (/OTA|升级|版本/i.test(allText) && !/失败|中断|回滚|恢复/.test(allText)) tips.push("OTA升级失败策略缺失");
  if (/灵云|峰谷|离子净化|保鲜|节能|轻音/i.test(allText) && !/触发|条件|策略|阈值/.test(allText)) tips.push("智能功能触发条件不明确");
  return unique(tips).slice(0, 5);
}

function collectTreeText(tree: TreeNode) {
  const items: string[] = [];
  walkTree(tree, (node) => items.push(node.name));
  return items.join(" ");
}

function cleanNodeText(value: string) {
  return value.replace(/\s+/g, " ").replace(/预期[:：].*$/i, "").trim();
}

function walkTree(node: TreeNode, visitor: (node: TreeNode) => void) {
  visitor(node);
  node.children?.forEach((child) => walkTree(child, visitor));
}

function unique(items: string[]) {
  return Array.from(new Set(items.filter((item) => item.trim())));
}

function countTreeMatches(tree: TreeNode | null, keyword: string): number {
  if (!tree || !keyword.trim()) return 0;
  const needle = keyword.trim().toLowerCase();
  const walk = (node: TreeNode): number => {
    const self = node.name.toLowerCase().includes(needle) ? 1 : 0;
    return self + (node.children || []).reduce((sum, child) => sum + walk(child), 0);
  };
  return walk(tree);
}

function downloadText(text: string, fileName: string) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
