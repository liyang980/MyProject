"""LLM prompt builder for the legacy tree endpoint.

The new two-stage endpoints use structured request/response schemas, but the
legacy `/api/generate` endpoint still consumes this prompt. Keep the wording
aligned with the dynamic module strategy: modules are inferred from the input,
not forced into a fixed project tree.
"""

from pathlib import Path

PROMPT_DIR = Path(__file__).resolve().parents[1] / "prompts"

SYSTEM_PROMPT = """你是资深冰箱软件测试专家。
你的任务是根据用户输入的需求文档，动态识别顶层功能实体并构建测试点树。

关键要求：
1. 一级模块必须来自需求中的顶层功能实体，例如“冰箱服务”“假期模式”“显示板”“OTA”“自动制冰机”。
2. “插件、显示板、米家平台、OTA、智能功能”等只作为常见测试范围参考，不是固定输出层级。
3. 如果需求是“冰箱服务详情页”，一级模块应为“冰箱服务”，二级模块可为“详情页、强力制冷、强力轻音”。
4. 如果需求是“假期模式智能化功能”，一级模块应为“假期模式”，二级模块可为“插件、显示板”。
5. 测试点阶段只描述“测什么”，不要生成冗长操作步骤。
6. 覆盖正常功能、交互联动、状态保持、异常/边界、同步一致性、UI文案、权限/锁定。
7. 输出必须是合法 JSON，不要输出 Markdown 或解释性文字。"""

JSON_FORMAT_PROMPT = """请只输出如下 JSON 树结构：
{
  "name": "冰箱软件测试点",
  "children": [
    {
      "name": "一级模块名称",
      "children": [
        {
          "name": "二级模块名称",
          "children": [
            {
              "name": "测试场景",
              "children": [
                {
                  "name": "具体测试点"
                }
              ]
            }
          ]
        }
      ]
    }
  ]
}

注意：
1. 不要把“整机功能”放入路径层级。
2. 不要强制使用固定模块树。
3. 相同异常模式在多个功能中出现时，要为每个功能单独生成测试点。"""


def load_prompt(name: str) -> str:
    return (PROMPT_DIR / name).read_text(encoding="utf-8")


def build_system_prompt() -> str:
    return SYSTEM_PROMPT.strip()


def build_user_prompt(text: str, custom_prompt: str = "") -> str:
    extra = f"\n\n用户补充要求：\n{custom_prompt.strip()}" if custom_prompt.strip() else ""
    return f"需求文档如下：\n{text.strip()}{extra}\n\n{JSON_FORMAT_PROMPT.strip()}"
