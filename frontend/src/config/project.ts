/**
 * 项目域配置：整机模块树、用例类型枚举、规格/用例提示词模板，
 * 以及基于关键词的模块识别（`recognizeModule` / `classifyProjectModule`）。
 */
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

/** 测试范围根标签，与后端 Excel 中模块归属口径一致。 */
export const TEST_SCOPE = "整机功能";

/** 冰箱软件一级/二级功能模块及关键词，用于自动归类与导图聚合。 */
export const PROJECT_MODULES: ProjectModule[] = [
  {
    name: "插件",
    keywords: ["插件", "App", "APP", "米家App", "App页面", "页面", "开关", "设置项", "插件入口", "页面显示", "页面状态", "卡片", "温度设置", "模式设置"],
    children: [
      { name: "冷藏室", keywords: ["冷藏", "冷藏室", "冷藏温度", "温度调节", "温度设置"] },
      { name: "冷冻室", keywords: ["冷冻", "冷冻室", "速冻"] },
      { name: "冰箱模式", keywords: ["冰箱模式", "模式", "假日", "速冷", "速冻"] },
      { name: "微冰鲜", keywords: ["微冰鲜", "微冰"] },
      { name: "制冰室", keywords: ["制冰室"] },
      { name: "离子净化", keywords: ["离子净化", "净化"] },
      { name: "食材管理", keywords: ["食材管理", "食材"] },
      { name: "灵云节能", keywords: ["灵云节能", "节能"] },
      { name: "峰谷用电", keywords: ["峰谷用电", "峰谷"] },
      { name: "灵云轻音", keywords: ["灵云轻音", "轻音", "静音"] },
      { name: "冰箱服务", keywords: ["冰箱服务"] },
      { name: "智能场景", keywords: ["智能场景", "场景"] },
      { name: "设置", keywords: ["设置", "配置"] },
      { name: "异常场景", keywords: ["异常", "故障", "断网", "断电"] }
    ]
  },
  {
    name: "显示板（+-）",
    keywords: ["显示板", "面板", "按键", "组合键", "图标", "指示灯", "WiFi灯", "WIFI灯", "wifi灯", "数码管", "解锁", "锁定", "蜂鸣器", "HMI", "显控"],
    children: [
      { name: "冷藏室", keywords: ["冷藏", "冷藏室"] },
      { name: "冷冻室", keywords: ["冷冻", "冷冻室"] },
      { name: "制冰室", keywords: ["制冰"] },
      { name: "微冰/解锁", keywords: ["微冰", "解锁", "锁定", "童锁"] },
      { name: "WiFi灯", keywords: ["WiFi灯", "WIFI灯", "wifi灯", "WiFi", "WIFI", "wifi"] },
      { name: "组合键", keywords: ["组合键", "按键互斥", "长按"] },
      { name: "异常场景", keywords: ["异常", "故障", "报警", "告警"] }
    ]
  },
  {
    name: "插件-显示板交互",
    keywords: ["App与显示板", "显示板同步", "状态同步", "本地和远程", "状态一致", "插件和面板", "双端同步", "同时操作", "互斥同步", "状态回显", "联动"],
    children: [
      { name: "单插件操作", keywords: ["单插件", "插件操作", "App操作"] },
      { name: "单面板操作", keywords: ["单面板", "面板操作", "显示板操作"] },
      { name: "插件-面板交互操作", keywords: ["插件-面板", "插件和面板", "状态同步", "联动", "交互", "状态一致", "回显"] }
    ]
  },
  {
    name: "米家平台功能",
    keywords: ["推送", "小爱", "语音", "自动化", "快捷卡片", "米家首页", "场景联动", "通知", "告警推送", "米家平台"],
    children: [
      { name: "推送消息", keywords: ["推送", "消息", "提醒", "通知", "告警推送"] },
      { name: "小爱遥控", keywords: ["小爱", "语音"] },
      { name: "自动化", keywords: ["自动化", "场景联动"] },
      { name: "快捷卡片", keywords: ["快捷卡片", "卡片"] }
    ]
  },
  { name: "冷藏冷冻室灯", keywords: ["冷藏灯", "冷冻灯", "照明灯", "门灯", "开门亮灯", "关门灭灯"] },
  { name: "NFC板", keywords: ["NFC", "碰一碰", "贴近识别", "刷卡", "感应"] },
  { name: "自动制冰机", keywords: ["自动制冰", "制冰机", "冰块", "冰满", "缺水", "脱冰", "制冰盒"] },
  {
    name: "智能功能固件",
    keywords: ["固件", "算法", "自动调节", "自动控制", "运行策略", "节能策略", "保鲜策略", "后台逻辑", "控制逻辑", "执行逻辑", "运行逻辑"],
    children: [
      { name: "离子净化", keywords: ["离子净化", "净化"] },
      { name: "灵云保鲜", keywords: ["灵云保鲜", "保鲜"] },
      { name: "灵云节能", keywords: ["灵云节能", "节能"] },
      { name: "峰谷用电", keywords: ["峰谷用电", "峰谷"] },
      { name: "灵云轻音", keywords: ["灵云轻音", "轻音", "静音"] },
      { name: "冰箱服务", keywords: ["冰箱服务"] }
    ]
  },
  {
    name: "OTA",
    keywords: ["OTA", "升级", "版本", "固件包", "升级失败", "升级中断", "断电升级", "回滚", "升级后验证", "升级后回归"],
    children: [
      { name: "OTA升级", keywords: ["OTA升级", "升级"] },
      { name: "升级异常", keywords: ["升级失败", "升级异常", "升级中断", "断电升级", "回滚"] },
      { name: "版本校验", keywords: ["版本", "校验"] },
      { name: "升级后功能回归", keywords: ["升级后", "升级后验证", "升级后回归", "回归"] }
    ]
  }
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

export const SPEC_PARSE_PROMPT_TEMPLATE = `请解析规格书并识别真实模块层级。testScope 可以固定为“整机功能”，但 testPath 不允许包含 testScope。
真正的一级模块只能是：插件、显示板（+-）、插件-显示板交互、米家平台功能、冷藏冷冻室灯、NFC板、自动制冰机、智能功能固件、OTA。
输出 JSON 必须包含 moduleRecognition：testScope、primaryModule、secondaryModule、scenario、testPath、confidence、ambiguous、candidatePaths。
当输入只涉及插件、App页面、页面入口、页面开关、设置项、卡片展示、温度设置、模式设置时，primaryModule 必须识别为“插件”。
涉及显示板、面板、按键、组合键、图标、WiFi灯、数码管、解锁、蜂鸣器时归类为“显示板（+-）”。
涉及 App 与显示板同步、本地远程一致、插件和面板联动、状态回显时归类为“插件-显示板交互”。
涉及推送、小爱、语音、自动化、快捷卡片、米家首页、通知时归类为“米家平台功能”。
涉及固件、算法、自动控制、运行策略、后台逻辑时归类为“智能功能固件”。
涉及 OTA、升级、版本、升级失败、回滚、升级后验证时归类为“OTA”。`;

export const CASE_GENERATION_PROMPT_TEMPLATE = `请根据已确认测试点生成标准测试用例。testScope 为“整机功能”，但测试路径 testPath 只能使用“一级模块 > 二级模块 > 测试场景”，例如“插件 > 冷藏室 > 温度设置”。
用例类型只能从以下枚举选择：Functionality、Exception & Boundary、Usability、Performance、Stress & Endurance、Compatibility、Security、Stability、Recovery、Integration、Configuration、Installation、Regression、Smoke。
每条用例必须包含 moduleRecognition、前置条件、编号操作步骤、编号预期结果、优先级和预估时间。`;

export function recognizeModule(text: string): ModuleRecognition {
  const value = text || "";
  const smartNames = ["离子净化", "灵云节能", "峰谷用电", "灵云轻音", "冰箱服务"];
  const matchedSmartName = smartNames.find((name) => value.includes(name));
  const hasPluginIntent = /插件|App|APP|米家App|页面|开关|设置|设置项|显示|卡片|入口|温度设置|模式设置/.test(value);
  const hasFirmwareIntent = /固件|策略|算法|自动控制|后台|运行逻辑|执行逻辑|控制逻辑|运行策略/.test(value);

  if (matchedSmartName && !hasPluginIntent && !hasFirmwareIntent) {
    return createRecognition("插件", matchedSmartName, "功能校验", 0.72, true, [
      {
        primaryModule: "插件",
        secondaryModule: matchedSmartName,
        scenario: "功能校验",
        testPath: `插件 > ${matchedSmartName} > 功能校验`,
        reason: "用户未说明固件策略，默认按插件页面功能处理"
      },
      {
        primaryModule: "智能功能固件",
        secondaryModule: matchedSmartName,
        scenario: "运行策略",
        testPath: `智能功能固件 > ${matchedSmartName} > 运行策略`,
        reason: `${matchedSmartName}同时存在智能功能固件策略逻辑`
      }
    ]);
  }

  if (/OTA|升级|版本|固件包|升级失败|升级中断|断电升级|回滚|升级后验证|升级后回归/i.test(value)) {
    return createRecognition("OTA", matchChild("OTA", value, "OTA升级"), inferScenario(value, "升级验证"), 0.94);
  }
  if (/NFC|碰一碰|贴近识别|刷卡|感应/i.test(value)) {
    return createRecognition("NFC板", "/", inferScenario(value, "碰一碰打开插件"), 0.94);
  }
  if (/自动制冰|制冰机|冰块|冰满|缺水|脱冰|制冰盒/.test(value)) {
    return createRecognition("自动制冰机", "/", inferScenario(value, "功能校验"), 0.94);
  }
  if (/冷藏灯|冷冻灯|照明灯|门灯|开门亮灯|关门灭灯/.test(value)) {
    return createRecognition("冷藏冷冻室灯", "/", inferScenario(value, "开门亮灯"), 0.94);
  }
  if (/推送|小爱|语音|自动化|快捷卡片|米家首页|场景联动|通知|告警推送/.test(value)) {
    return createRecognition("米家平台功能", matchChild("米家平台功能", value, "推送消息"), inferScenario(value, "功能校验"), 0.92);
  }
  if (/App.*显示板|显示板.*App|状态同步|本地和远程|状态一致|插件和面板|双端同步|同时操作|互斥同步|状态回显|显示板同步/.test(value)) {
    return createRecognition("插件-显示板交互", matchChild("插件-显示板交互", value, "插件-面板交互操作"), inferScenario(value, "状态同步"), 0.93);
  }
  if (/显示板|面板|按键|组合键|图标|指示灯|WiFi灯|WIFI灯|wifi灯|数码管|解锁|锁定|蜂鸣器|HMI/.test(value)) {
    return createRecognition("显示板（+-）", matchChild("显示板（+-）", value, "组合键"), inferScenario(value, "状态显示"), 0.92);
  }
  if (matchedSmartName && hasFirmwareIntent) {
    return createRecognition("智能功能固件", matchedSmartName, inferScenario(value, "运行策略"), 0.92);
  }
  if (/固件|策略|算法|自动调节|自动控制|运行策略|节能策略|保鲜策略|后台逻辑|控制逻辑|执行逻辑/.test(value)) {
    return createRecognition("智能功能固件", matchChild("智能功能固件", value, "冰箱服务"), inferScenario(value, "策略执行"), 0.9);
  }

  return createRecognition("插件", matchChild("插件", value, inferPluginSubModule(value)), inferScenario(value, "功能校验"), 0.88);
}

export function buildProjectTreeFromTestPoints(points: TestPointOption[]): TreeNode {
  const modules = PROJECT_MODULES.map((module) => {
    const modulePoints = points.filter((point) => point.moduleRecognition?.primaryModule === module.name || point.module === module.name);
    const children = (module.children?.length ? module.children : [{ name: "/" }]).map((child) => {
      const childPoints = modulePoints.filter((point) => (point.moduleRecognition?.secondaryModule || point.category) === child.name);
      return {
        name: child.name,
        children: childPoints.length
          ? childPoints.map((point) => ({ name: `${point.moduleRecognition?.scenario || "功能校验"}：${point.title}` }))
          : [{ name: `${child.name}基础功能校验：按规格确认功能行为正确` }]
      };
    });
    return { name: module.name, children };
  });
  return { name: "冰箱软件测试点", children: modules };
}

export function moduleCascaderOptions() {
  return PROJECT_MODULES.map((module) => ({
    label: module.name,
    value: module.name,
    children: (module.children?.length ? module.children : [{ name: "/" }]).map((child) => ({ label: child.name, value: child.name }))
  }));
}

export function classifyProjectModule(text: string) {
  const result = recognizeModule(text);
  return {
    module: result.primaryModule,
    subModule: result.secondaryModule,
    scenario: result.scenario,
    recognition: result
  };
}

export function inferProjectCaseType(text: string) {
  if (/OTA|升级后|回归/.test(text)) return "Regression";
  if (/同步|联动|交互|插件-面板|状态一致/.test(text)) return "Integration";
  if (/小爱|兼容|平台|语音/.test(text)) return "Compatibility";
  if (/易用|按键|组合键|解锁|显示|提示/.test(text)) return "Usability";
  if (/异常|故障|报警|告警|边界|阈值|互斥|保护|失败|断网|断电/i.test(text)) return "Exception & Boundary";
  if (/稳定|长时间|持续/.test(text)) return "Stability";
  if (/恢复|重连|重启/.test(text)) return "Recovery";
  if (/性能|响应|耗时/.test(text)) return "Performance";
  if (/压力|耐久|反复|频繁/.test(text)) return "Stress & Endurance";
  if (/安全|权限|鉴权/.test(text)) return "Security";
  if (/配置|设置/.test(text)) return "Configuration";
  if (/安装|卸载/.test(text)) return "Installation";
  if (/冒烟|主流程/.test(text)) return "Smoke";
  return "Functionality";
}

export const DEFAULT_MOCK_TEST_POINTS = [
  { module: "插件", subModule: "冷藏室", scenario: "温度设置", title: "冷藏室温度设置功能校验", type: "Functionality", priority: "P1-Medium" as CasePriority },
  { module: "插件", subModule: "灵云轻音", scenario: "开关控制", title: "插件灵云轻音开关校验", type: "Functionality", priority: "P1-Medium" as CasePriority },
  { module: "插件", subModule: "灵云轻音", scenario: "功能校验", title: "灵云轻音功能校验", type: "Functionality", priority: "P1-Medium" as CasePriority },
  { module: "显示板（+-）", subModule: "组合键", scenario: "解锁", title: "显示板组合键解锁校验", type: "Usability", priority: "P1-Medium" as CasePriority },
  { module: "插件-显示板交互", subModule: "插件-面板交互操作", scenario: "状态同步", title: "App 设置冷藏温度后显示板同步", type: "Integration", priority: "P0-High" as CasePriority }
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

function matchChild(moduleName: string, text: string, fallback: string) {
  const module = PROJECT_MODULES.find((item) => item.name === moduleName);
  return module?.children?.find((child) => child.keywords?.some((keyword) => text.includes(keyword)))?.name || fallback;
}

function inferPluginSubModule(text: string) {
  if (/冷冻|速冻/.test(text)) return "冷冻室";
  if (/冰箱模式|模式|假日|速冷/.test(text)) return "冰箱模式";
  if (/食材/.test(text)) return "食材管理";
  if (/灵云轻音|轻音|静音/.test(text)) return "灵云轻音";
  if (/灵云节能|节能/.test(text)) return "灵云节能";
  if (/峰谷/.test(text)) return "峰谷用电";
  if (/离子净化|净化/.test(text)) return "离子净化";
  if (/冰箱服务/.test(text)) return "冰箱服务";
  if (/设置/.test(text)) return "设置";
  return "冷藏室";
}

function inferScenario(text: string, fallback: string) {
  if (/温度调节|温度设置|设置.*温度/.test(text)) return "温度设置";
  if (/速冻/.test(text)) return "速冻模式";
  if (/解锁/.test(text)) return "解锁";
  if (/WiFi|WIFI|wifi|灯|图标|显示/.test(text)) return "状态显示";
  if (/同步|联动|回显|一致/.test(text)) return "状态同步";
  if (/推送|提醒|通知/.test(text)) return "消息提醒";
  if (/小爱|语音/.test(text)) return "语音控制";
  if (/升级失败|升级异常|中断|回滚/.test(text)) return "升级失败";
  if (/升级后|回归/.test(text)) return "核心功能验证";
  if (/策略|执行逻辑/.test(text)) return "策略执行";
  if (/运行策略|运行逻辑/.test(text)) return "运行策略";
  if (/开关|开启|关闭|退出/.test(text)) return "开关控制";
  if (/缺水/.test(text)) return "缺水提醒";
  if (/开门亮灯/.test(text)) return "开门亮灯";
  if (/碰一碰/.test(text)) return "碰一碰打开插件";
  return fallback;
}
