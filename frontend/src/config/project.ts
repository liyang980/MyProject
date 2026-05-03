import type { CasePriority, TestPointOption, TreeNode } from "../types";

export interface ProjectSubModule {
  name: string;
  keywords?: string[];
  enabled?: boolean;
}

export interface ProjectModule {
  name: string;
  keywords?: string[];
  children?: ProjectSubModule[];
  enabled?: boolean;
}

export interface CaseTypeOption {
  label: string;
  value: string;
  common?: boolean;
}

export interface CandidateModulePath {
  primaryModule: string;
  secondaryModule: string;
  scenario: string;
  testPath: string;
  reason: string;
}

export interface ModuleRecognition {
  testScope: string;
  primaryModule: string;
  secondaryModule: string;
  scenario: string;
  testPath: string;
  confidence: number;
  ambiguous: boolean;
  candidatePaths: CandidateModulePath[];
}

export const TEST_SCOPE = "整机功能";

/** 常见测试范围只作为提示词和设置页参考，不作为 AI 输出的固定一级模块。 */
export const PROJECT_MODULES: ProjectModule[] = [
  { name: "插件", children: ["冷藏室", "冷冻室", "冰箱模式", "微冰鲜", "制冰室", "离子净化", "食材管理", "灵云节能", "峰谷用电", "灵云轻音", "冰箱服务", "智能场景", "设置", "异常场景"].map((name) => ({ name })) },
  { name: "显示板", children: ["冷藏室", "冷冻室", "制冰室", "微冰/解锁", "WiFi灯", "组合键", "异常场景"].map((name) => ({ name })) },
  { name: "插件-显示板交互", children: ["单插件操作", "单面板操作", "插件-面板交互操作", "状态同步", "互斥同步", "本地与远程一致性"].map((name) => ({ name })) },
  { name: "米家平台功能", children: ["推送消息", "小爱遥控", "自动化", "快捷卡片"].map((name) => ({ name })) },
  { name: "冷藏冷冻室灯" },
  { name: "NFC板" },
  { name: "自动制冰机" },
  { name: "智能功能固件", children: ["离子净化", "灵云保鲜", "灵云节能", "峰谷用电", "灵云轻音", "冰箱服务"].map((name) => ({ name })) },
  { name: "OTA", children: ["OTA升级", "升级异常", "版本校验", "升级后功能回归"].map((name) => ({ name })) }
];

export const CASE_TYPE_OPTIONS: CaseTypeOption[] = [
  { label: "功能（Functionality）", value: "Functionality", common: true },
  { label: "异常/边界（Exception & Boundary）", value: "Exception & Boundary", common: true },
  { label: "易用性（Usability）", value: "Usability", common: true },
  { label: "性能（Performance）", value: "Performance" },
  { label: "压力/耐久（Stress & Endurance）", value: "Stress & Endurance" },
  { label: "兼容性（Compatibility）", value: "Compatibility" },
  { label: "安全性（Security）", value: "Security" },
  { label: "稳定性（Stability）", value: "Stability", common: true },
  { label: "恢复性（Recovery）", value: "Recovery", common: true },
  { label: "集成（Integration）", value: "Integration", common: true },
  { label: "配置（Configuration）", value: "Configuration" },
  { label: "安装和卸载（Installation）", value: "Installation" },
  { label: "回归（Regression）", value: "Regression", common: true },
  { label: "冒烟（Smoke）", value: "Smoke", common: true }
];

export const COMMON_CASE_TYPES = CASE_TYPE_OPTIONS.filter((item) => item.common).map((item) => item.value);

export const SPEC_PARSE_PROMPT_TEMPLATE = `你是资深冰箱软件测试专家。请根据需求文档动态构建功能模块树并输出测试点。一级模块必须来自需求中的顶层功能实体，例如“冰箱服务”“假期模式”“显示板”“OTA”“自动制冰机”，不要把插件、显示板、OTA等写死为固定一级模块；常见测试范围只用于补充参考。测试点阶段只描述“测什么”，覆盖正常功能、交互联动、状态保持、异常/边界、同步一致性、UI文案、权限/锁定。输出合法 JSON，必须包含 moduleTree、testPoints、parseSummary，不要输出 Markdown 或解释性文字。`;

export const CASE_GENERATION_PROMPT_TEMPLATE = `你是资深冰箱软件测试用例生成专家。请根据用户确认的 selectedTestPoints，并参考 requirementText、extraRequirement 生成结构化测试用例。只针对 selectedTestPoints 生成，不要生成无关用例；优先参考每个测试点的 sourceRequirement；不要编造需求中不存在的数值、文案或故障码；Steps 和 Expected Result 必须编号一一对应。输出合法 JSON，必须包含 cases，不要输出 Markdown 或解释性文字。`;

// 本地兜底识别仅用于 Mock/辅助展示；真实 DeepSeek 结果以 API 返回的动态模块为准。
export function recognizeModule(text: string): ModuleRecognition {
  const value = text || "";
  if (/OTA|升级|版本|固件包|回滚/i.test(value)) return createRecognition("OTA", matchAny(value, ["升级异常", "升级后功能回归", "版本校验", "OTA升级"], "OTA升级"), inferScenario(value, "升级验证"), 0.92);
  if (/显示板|面板|组合键|按键|WiFi灯|解锁|锁定|蜂鸣器|数码管|指示灯/i.test(value)) return createRecognition("显示板", inferDisplaySection(value), inferScenario(value, "功能校验"), 0.9);
  if (/App.*显示板|显示板.*App|插件.*面板|面板.*插件|同步|回显|本地.*远程|远程.*本地|双端/i.test(value)) return createRecognition("插件-显示板交互", "插件-面板交互操作", inferScenario(value, "状态同步"), 0.9);
  if (/推送|小爱|语音|自动化|快捷卡片|米家首页|通知|场景联动/i.test(value)) return createRecognition("米家平台功能", matchAny(value, ["推送消息", "小爱遥控", "自动化", "快捷卡片"], "推送消息"), inferScenario(value, "功能校验"), 0.9);
  if (/NFC|碰一碰|刷卡|感应/i.test(value)) return createRecognition("NFC板", "/", inferScenario(value, "碰一碰打开插件"), 0.9);
  if (/制冰机|自动制冰|缺水|冰满|脱冰|冰块/i.test(value)) return createRecognition("自动制冰机", "/", inferScenario(value, "功能校验"), 0.9);
  if (/冷藏灯|冷冻灯|照明灯|门灯|开门亮灯|关门灭灯/i.test(value)) return createRecognition("冷藏冷冻室灯", "/", inferScenario(value, "开关灯校验"), 0.9);

  const top = inferDynamicPrimary(value);
  const secondary = inferDynamicSecondary(value, top);
  const ambiguous = /灵云轻音|灵云节能|峰谷用电|离子净化|冰箱服务/.test(value) && !/页面|插件|App|开关|详情页|固件|策略|算法|后台|运行逻辑/.test(value);
  const primary = /固件|策略|算法|后台|运行逻辑|自动控制/.test(value) && /灵云|峰谷|离子|冰箱服务/.test(value) ? "智能功能固件" : top;
  const scenario = inferScenario(value, "功能校验");
  return createRecognition(primary, secondary, scenario, ambiguous ? 0.72 : 0.86, ambiguous, ambiguous ? [
    { primaryModule: top, secondaryModule: secondary, scenario, testPath: `${top} > ${secondary} > ${scenario}`, reason: "用户未说明固件策略，默认按交互或页面功能处理" },
    { primaryModule: "智能功能固件", secondaryModule: secondary, scenario: "运行策略", testPath: `智能功能固件 > ${secondary} > 运行策略`, reason: "该功能也可能存在固件策略逻辑" }
  ] : []);
}

export function classifyProjectModule(text: string) {
  const recognition = recognizeModule(text);
  return {
    module: recognition.primaryModule,
    subModule: recognition.secondaryModule,
    scenario: recognition.scenario,
    recognition
  };
}

// 将 API 返回的测试点列表重新组织为导图树，保持原始 testPoints 不被改写。
export function buildProjectTreeFromTestPoints(points: TestPointOption[]): TreeNode {
  const byModule = new Map<string, Map<string, TestPointOption[]>>();
  points.forEach((point) => {
    const primary = point.moduleRecognition?.primaryModule || point.module || "未识别模块";
    const secondary = point.moduleRecognition?.secondaryModule || point.category || "功能校验";
    if (!byModule.has(primary)) byModule.set(primary, new Map());
    const sections = byModule.get(primary)!;
    sections.set(secondary, [...(sections.get(secondary) || []), point]);
  });
  return {
    name: "冰箱软件测试点",
    children: Array.from(byModule.entries()).map(([module, sections]) => ({
      name: module,
      children: Array.from(sections.entries()).map(([section, sectionPoints]) => ({
        name: section,
        children: sectionPoints.map((point) => ({
          name: `${point.moduleRecognition?.scenario || "测试点"}：${point.title}`
        }))
      }))
    }))
  };
}

// 模块筛选控件优先使用当前解析结果，避免展示与本次需求无关的固定模块树。
export function moduleCascaderOptions(points?: TestPointOption[]) {
  if (points?.length) {
    const tree = buildProjectTreeFromTestPoints(points);
    return (tree.children || []).map((module) => ({
      label: module.name,
      value: module.name,
      children: (module.children || []).map((child) => ({ label: child.name, value: child.name }))
    }));
  }
  return PROJECT_MODULES.map((module) => ({
    label: module.name,
    value: module.name,
    children: (module.children?.length ? module.children : [{ name: "/" }]).map((child) => ({ label: child.name, value: child.name }))
  }));
}

// 根据测试点标题、维度和路径推断默认用例类型，用于 mock 和 API 缺省字段补齐。
export function inferProjectCaseType(text: string) {
  if (/回归|升级后|OTA后/.test(text)) return "Regression";
  if (/同步|联动|一致|回显|交互/.test(text)) return "Integration";
  if (/异常|故障|边界|失败|断网|断电|互斥|锁定态|无效/.test(text)) return "Exception & Boundary";
  if (/恢复|重连|重新上电|恢复出厂/.test(text)) return "Recovery";
  if (/显示|文案|图标|按钮|易用|提示|Toast|蜂鸣器/.test(text)) return "Usability";
  if (/稳定|长时间|保持/.test(text)) return "Stability";
  if (/性能|响应|耗时/.test(text)) return "Performance";
  if (/压力|耐久|频繁|反复/.test(text)) return "Stress & Endurance";
  if (/兼容|小爱|语音|平台/.test(text)) return "Compatibility";
  if (/安全|权限/.test(text)) return "Security";
  if (/配置|设置项/.test(text)) return "Configuration";
  if (/安装|卸载/.test(text)) return "Installation";
  if (/冒烟|主流程/.test(text)) return "Smoke";
  return "Functionality";
}

export const DEFAULT_MOCK_TEST_POINTS = [
  { module: "冰箱服务", subModule: "详情页", scenario: "UI文案", title: "冰箱服务详情页 UI 文案和图标检查", type: "Usability", priority: "P1-Medium" as CasePriority },
  { module: "冰箱服务", subModule: "强力制冷", scenario: "开关控制", title: "强力制冷开启功能校验", type: "Functionality", priority: "P0-High" as CasePriority },
  { module: "冰箱服务", subModule: "强力制冷", scenario: "异常恢复", title: "强力制冷断网超过3小时自动退出", type: "Recovery", priority: "P1-Medium" as CasePriority },
  { module: "冰箱服务", subModule: "强力轻音", scenario: "异常恢复", title: "强力轻音 OTA 后恢复默认关闭", type: "Regression", priority: "P1-Medium" as CasePriority },
  { module: "显示板", subModule: "解锁/上锁", scenario: "锁定态操作", title: "锁定态调温无效操作校验", type: "Exception & Boundary", priority: "P0-High" as CasePriority }
];

function createRecognition(primaryModule: string, secondaryModule: string, scenario: string, confidence: number, ambiguous = false, candidatePaths: CandidateModulePath[] = []): ModuleRecognition {
  return {
    testScope: TEST_SCOPE,
    primaryModule,
    secondaryModule,
    scenario,
    testPath: `${primaryModule} > ${secondaryModule} > ${scenario}`,
    confidence,
    ambiguous,
    candidatePaths
  };
}

function inferDynamicPrimary(text: string) {
  const explicit = ["冰箱服务", "假期模式", "显示板", "OTA", "自动制冰机", "NFC板", "冷藏冷冻室灯", "强力制冷", "强力轻音", "食材管理", "峰谷用电", "灵云轻音", "灵云节能", "离子净化"];
  return explicit.find((name) => text.includes(name)) || "冰箱服务";
}

function inferDynamicSecondary(text: string, primary: string) {
  if (primary === "假期模式") {
    if (/显示板|面板|组合键/.test(text)) return "显示板";
    return "插件";
  }
  if (primary === "冰箱服务") {
    if (/强力制冷|制冷效果/.test(text)) return "强力制冷";
    if (/强力轻音|运行噪音/.test(text)) return "强力轻音";
    return "详情页";
  }
  if (primary === "显示板") return inferDisplaySection(text);
  if (/冷藏室/.test(text)) return "冷藏室";
  if (/冷冻室|速冻/.test(text)) return "冷冻室";
  if (/详情页|页面/.test(text)) return "详情页";
  return primary === "插件" ? "功能页面" : "功能校验";
}

function inferDisplaySection(text: string) {
  if (/解锁|锁定|上锁/.test(text)) return "解锁/上锁";
  if (/调温|温度/.test(text)) return "调温";
  if (/组合键|长按/.test(text)) return "组合键";
  if (/WiFi|WIFI|wifi/.test(text)) return "WiFi灯";
  return "显示交互";
}

function inferScenario(text: string, fallback: string) {
  if (/详情页|标题|文案|图标|按钮/.test(text)) return "UI文案";
  if (/返回/.test(text)) return "页面返回";
  if (/进入|跳转/.test(text)) return "页面跳转";
  if (/开关|开启|关闭|退出/.test(text)) return "开关控制";
  if (/默认/.test(text)) return "默认状态";
  if (/断网|断电|恢复出厂|OTA后|升级后|异常/.test(text)) return "异常恢复";
  if (/同步|一致|回显/.test(text)) return "状态同步";
  if (/解锁|锁定/.test(text)) return "锁定态操作";
  if (/温度|调温/.test(text)) return "温度设置";
  if (/升级失败|失败/.test(text)) return "升级失败";
  return fallback;
}

function matchAny(text: string, options: string[], fallback: string) {
  return options.find((item) => text.includes(item.replace("OTA", "")) || text.includes(item)) || fallback;
}
