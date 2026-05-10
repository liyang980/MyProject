"""LLM 适配层：Mock 固定示例树、DeepSeek(OpenAI 兼容) 调用与错误封装。"""

import json
from abc import ABC, abstractmethod
from typing import Any

from openai import APIConnectionError, APIError, APITimeoutError, OpenAI

from app.core.config import settings
from app.llm.prompt_builder import build_system_prompt, build_user_prompt
from app.schemas.models import TreeNode
from app.services.token_estimator import estimate_tokens
from app.services.tree_validator import TreeValidationError, parse_tree_from_output


class BaseAIProvider(ABC):
    name: str
    model: str

    @abstractmethod
    async def generate_test_tree(self, document_text: str, custom_prompt: str = "") -> dict[str, Any]:
        raise NotImplementedError


class MockAIProvider(BaseAIProvider):
    name = "mock"
    model = "mock"

    async def generate_test_tree(self, document_text: str, custom_prompt: str = "") -> dict[str, Any]:
        # Mock 模式仅用于本地演示和无 Key 调试，返回固定项目范围示例树。
        root = _project_scope_mock_tree()
        raw = json.dumps(root.model_dump(exclude_none=True), ensure_ascii=False)
        return _success(raw, parse_tree_from_output(raw), self.name, self.model)
        lower_text = document_text.lower()
        include_door = any(word in document_text for word in ["开门", "门", "报警", "蜂鸣"])
        include_mode = any(word in document_text for word in ["速冷", "速冻", "模式", "假日", "强力"])
        include_sensor = any(word in document_text for word in ["传感器", "温度", "故障"])

        children = []
        if include_door or not children:
            children.append(_door_alarm_module())
        if include_mode or "mode" in lower_text:
            children.append(_mode_module())
        if include_sensor:
            children.append(_sensor_module())
        if len(children) == 1:
            children.append(_app_sync_module())

        root = TreeNode(name="冰箱功能测试点", children=children)
        raw = json.dumps(root.model_dump(exclude_none=True), ensure_ascii=False)
        return _success(raw, parse_tree_from_output(raw), self.name, self.model)


class DeepSeekProvider(BaseAIProvider):
    name = "deepseek"

    def __init__(self) -> None:
        self.model = settings.deepseek_model

    async def generate_test_tree(self, document_text: str, custom_prompt: str = "") -> dict[str, Any]:
        # DeepSeek 走 OpenAI 兼容接口；异常会转成前端可展示的失败消息。
        if not settings.deepseek_api_key:
            return _failure(
                "DeepSeek API Key 未配置，请在 backend/.env 中配置 DEEPSEEK_API_KEY",
                "",
                self.name,
                self.model,
            )

        if estimate_tokens(document_text) > settings.max_input_tokens:
            return _failure("输入文档过长，请裁剪后重试", "", self.name, self.model)

        client = OpenAI(
            api_key=settings.deepseek_api_key,
            base_url=settings.deepseek_base_url,
            timeout=settings.ai_timeout_seconds,
        )
        try:
            response = client.chat.completions.create(
                model=settings.deepseek_model,
                messages=[
                    {"role": "system", "content": build_system_prompt()},
                    {"role": "user", "content": build_user_prompt(document_text, custom_prompt)},
                ],
                response_format={"type": "json_object"},
                temperature=0.2,
                max_tokens=8000,
                stream=False,
            )
            raw = response.choices[0].message.content or ""
        except APITimeoutError:
            return _failure("DeepSeek 请求超时，请稍后重试或缩短文档内容", "", self.name, self.model)
        except APIConnectionError as exc:
            return _failure(f"DeepSeek 网络连接失败：{_safe_error(exc)}", "", self.name, self.model)
        except APIError as exc:
            return _failure(f"DeepSeek API 调用失败：{_safe_error(exc)}", "", self.name, self.model)
        except Exception as exc:
            return _failure(f"DeepSeek 调用失败：{_safe_error(exc)}", "", self.name, self.model)

        try:
            return _success(raw, parse_tree_from_output(raw), self.name, self.model)
        except TreeValidationError as exc:
            return _failure(str(exc), raw, self.name, self.model)
        except Exception as exc:
            return _failure(f"AI 返回格式异常，已保留原始输出：{_safe_error(exc)}", raw, self.name, self.model)


def get_provider(provider_name: str | None = None) -> BaseAIProvider:
    # 前端可临时指定 provider；未指定时使用环境变量中的默认配置。
    selected = (provider_name or settings.active_ai_provider or "mock").strip().lower()
    if selected == "deepseek":
        return DeepSeekProvider()
    return MockAIProvider()


def parse_json_tree(raw: str) -> TreeNode:
    return parse_tree_from_output(raw)


def _success(raw: str, tree: TreeNode, provider: str, model: str) -> dict[str, Any]:
    return { 
        "success": True,
        "tree_data": tree,
        "raw_output": raw,
        "provider": provider,
        "model": model,
        "message": "生成成功",
    }


def _failure(message: str, raw: str, provider: str, model: str) -> dict[str, Any]:
    return {
        "success": False,
        "tree_data": None,
        "raw_output": raw,
        "provider": provider,
        "model": model,
        "message": message,
    }


def _safe_error(exc: Exception) -> str:
    text = str(exc)
    key = settings.deepseek_api_key
    if key:
        text = text.replace(key, "***")
    return text[:500]


def _project_scope_mock_tree() -> TreeNode:
    return TreeNode(
        name="冰箱软件测试点",
        children=[
            TreeNode(
                name="插件",
                children=[
                    TreeNode(
                        name="冷藏室",
                        children=[
                            TreeNode(
                                name="温度设置",
                                children=[TreeNode(name="冷藏室温度设置功能校验 : 插件下发温度后，冰箱执行设置并返回最新冷藏温度状态")],
                            )
                        ],
                    ),
                    TreeNode(
                        name="冷冻室",
                        children=[
                            TreeNode(
                                name="速冻模式",
                                children=[TreeNode(name="冷冻室速冻模式开启与退出校验 : 插件显示速冻状态，达到退出条件后自动恢复普通模式")],
                            )
                        ],
                    ),
                ],
            ),
            TreeNode(
                name="显示板（+-）",
                children=[
                    TreeNode(
                        name="组合键",
                        children=[
                            TreeNode(
                                name="按键互斥",
                                children=[TreeNode(name="组合键触发解锁功能校验 : 显示板完成解锁反馈，其他按键不被误触发")],
                            )
                        ],
                    )
                ],
            ),
            TreeNode(
                name="插件-显示板交互",
                children=[
                    TreeNode(
                        name="插件-面板交互操作",
                        children=[
                            TreeNode(
                                name="状态同步",
                                children=[TreeNode(name="插件设置冷藏温度后显示板同步更新 : 显示板在规定时间内显示最新冷藏温度")],
                            )
                        ],
                    )
                ],
            ),
            TreeNode(
                name="米家平台功能",
                children=[
                    TreeNode(
                        name="推送消息",
                        children=[
                            TreeNode(
                                name="门未关提醒",
                                children=[TreeNode(name="冰箱门未关闭时 App 推送提醒 : 达到门未关阈值后，App 收到门未关提醒")],
                            )
                        ],
                    ),
                    TreeNode(
                        name="小爱遥控",
                        children=[
                            TreeNode(
                                name="语音控制",
                                children=[TreeNode(name="小爱语音设置冷冻室温度 : 语音指令执行成功，插件和显示板状态一致")],
                            )
                        ],
                    ),
                ],
            ),
            TreeNode(
                name="智能功能固件",
                children=[
                    TreeNode(
                        name="峰谷用电",
                        children=[
                            TreeNode(
                                name="策略执行",
                                children=[TreeNode(name="峰谷用电策略执行校验 : 到达峰谷时段后，冰箱按策略调整运行状态")],
                            )
                        ],
                    )
                ],
            ),
            TreeNode(
                name="OTA",
                children=[
                    TreeNode(
                        name="升级后功能回归",
                        children=[
                            TreeNode(
                                name="核心功能验证",
                                children=[TreeNode(name="OTA升级后核心功能回归验证 : 版本升级成功后，冷藏冷冻、插件控制和显示板交互功能正常")],
                            )
                        ],
                    )
                ],
            ),
        ],
    )


def _door_alarm_module() -> TreeNode:
    return TreeNode(
        name="门体报警与照明",
        children=[
            TreeNode(
                name="冷藏门开关检测",
                children=[
                    TreeNode(
                        name="边界与异常测试",
                        children=[
                            TreeNode(name="打开冷藏门并保持 119 秒 : 冷藏照明灯保持点亮，蜂鸣器不报警，APP 不推送门未关告警"),
                            TreeNode(name="打开冷藏门并保持 120 秒 : 蜂鸣器按配置节奏报警，HMI 显示门未关图标，APP 推送冷藏门未关告警"),
                            TreeNode(name="冷藏门报警后关闭冷藏门 : 蜂鸣器停止报警，APP 告警状态恢复，照明灯在 2 秒内熄灭"),
                        ],
                    ),
                    TreeNode(
                        name="HMI 交互测试",
                        children=[
                            TreeNode(name="门未关报警期间按任意键 : HMI 按键有反馈但不屏蔽门报警状态，门未关图标持续显示"),
                            TreeNode(name="童锁开启后触发门报警 : 童锁图标保持显示，蜂鸣器报警逻辑不受童锁影响"),
                        ],
                    ),
                ],
            )
        ],
    )


def _mode_module() -> TreeNode:
    return TreeNode(
        name="制冷模式控制",
        children=[
            TreeNode(
                name="速冷速冻模式",
                children=[
                    TreeNode(
                        name="功能实现测试",
                        children=[
                            TreeNode(name="在 HMI 开启速冷模式 : 冷藏设定温度切换到速冷目标值，压缩机与风机按控制策略启动"),
                            TreeNode(name="在 APP 远程关闭速冷模式 : 整机退出速冷，HMI 图标同步熄灭，APP 状态在 5 秒内刷新"),
                        ],
                    ),
                    TreeNode(
                        name="时序逻辑测试",
                        children=[
                            TreeNode(name="压缩机刚停机后立即开启速冻 : 压缩机满足保护延时后启动，HMI 和 APP 不显示异常故障"),
                        ],
                    ),
                ],
            )
        ],
    )


def _sensor_module() -> TreeNode:
    return TreeNode(
        name="传感器与故障处理",
        children=[
            TreeNode(
                name="温度传感器异常",
                children=[
                    TreeNode(
                        name="边界与异常测试",
                        children=[
                            TreeNode(name="冷藏传感器开路 : 主控进入故障保护策略，HMI 显示对应故障码，APP 同步故障状态"),
                            TreeNode(name="冷藏传感器恢复正常 : 故障码自动清除或按需求保持，制冷控制恢复正常闭环"),
                        ],
                    )
                ],
            )
        ],
    )


def _app_sync_module() -> TreeNode:
    return TreeNode(
        name="APP 联动",
        children=[
            TreeNode(
                name="米家插件状态同步",
                children=[
                    TreeNode(
                        name="APP 联动测试",
                        children=[
                            TreeNode(name="HMI 修改冷藏温度 : APP 插件在 5 秒内同步最新设定值，历史告警状态不被误清除"),
                            TreeNode(name="网络断开后在 APP 下发模式切换 : APP 提示控制失败，整机本地状态不发生错误跳变"),
                        ],
                    )
                ],
            )
        ],
    )
