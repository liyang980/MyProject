"""拼装 LLM 系统提示与用户提示（模块归类规则 + JSON 输出格式），并可加载 prompts 目录下 Markdown。"""

from pathlib import Path

PROMPT_DIR = Path(__file__).resolve().parents[1] / "prompts"

SYSTEM_PROMPT = """你是一名资深冰箱软件测试专家，测试范围以“整机功能”为一级模块。

模块体系必须严格使用：
1. 插件：冷藏室、冷冻室、冰箱模式、微冰鲜、制冰室、离子净化、食材管理、灵云节能、峰谷用电、灵云轻音、冰箱服务、智能场景、设置、异常场景。
2. 显示板（+-）：冷藏室、冷冻室、制冰室、微冰/解锁、WiFi灯、组合键、异常场景。
3. 插件-显示板交互：单插件操作、单面板操作、插件-面板交互操作。
4. 米家平台功能：推送消息、小爱遥控、自动化、快捷卡片。
5. 冷藏冷冻室灯。
6. NFC板。
7. 自动制冰机。
8. 智能功能固件：离子净化、灵云保鲜、灵云节能、峰谷用电、灵云轻音、冰箱服务。
9. OTA：OTA升级、升级异常、版本校验、升级后功能回归。

归类规则：
- App 和显示板状态同步归类到“插件-显示板交互”。
- 推送、小爱、自动化、快捷卡片归类到“米家平台功能”。
- 灵云节能、峰谷用电、灵云轻音、离子净化、灵云保鲜归类到“智能功能固件”。
- 版本升级、升级失败、升级后验证归类到“OTA”。

风险提示必须关注：阈值缺失、状态条件不完整、插件与显示板同步规则不明确、App联动异常场景缺失、OTA升级失败策略缺失、智能功能触发条件不明确。

输出必须是合法 JSON，不要输出 Markdown 或解释说明。"""

JSON_FORMAT_PROMPT = """请只输出如下 JSON 结构：
{
  "name": "冰箱软件测试点",
  "children": [
    {
      "name": "功能模块",
      "children": [
        {
          "name": "子模块",
          "children": [
            {
              "name": "测试场景",
              "children": [
                {
                  "name": "具体测试点 : 预期结果"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}

字段要求：
1. 树路径应符合“整机功能 > 功能模块 > 子模块 > 测试场景”。
2. 叶子节点必须包含明确触发动作和可观察结果。
3. 不要使用“检查功能是否正常”等模糊描述。
4. 涉及时长、阈值、上下限时必须生成边界测试点。
5. 涉及插件、显示板、米家平台、OTA、智能功能固件时必须按指定模块归类。"""


def load_prompt(name: str) -> str:
    return (PROMPT_DIR / name).read_text(encoding="utf-8")


def build_system_prompt() -> str:
    return SYSTEM_PROMPT.strip()


def build_user_prompt(text: str, custom_prompt: str = "") -> str:
    extra = f"\n\n用户补充要求：\n{custom_prompt.strip()}" if custom_prompt.strip() else ""
    return f"需求文档如下：\n{text.strip()}{extra}\n\n{JSON_FORMAT_PROMPT.strip()}"
