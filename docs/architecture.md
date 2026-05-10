# 冰箱软件测试用例生成平台架构说明

## 1. 总体架构

本项目是一个前后端分离、可本地开发也可内网部署的 Web 工具，用于把冰箱需求文档解析成测试点，再基于测试点生成标准测试用例。

整体由三层组成：

- 前端工作台：React + Vite + TypeScript + Ant Design，负责文件/文本输入、测试点导图展示、测试点确认、用例生成配置、表格编辑和 Excel 导出交互。
- 后端服务：FastAPI，负责文档解析、DeepSeek/Mock 生成、结构校验、Excel/Markdown 导出、访问口令鉴权。
- LLM 适配层：通过 OpenAI 兼容接口调用 DeepSeek，Mock 模式用于本地演示和无 API Key 调试。

生产部署时，前端先构建为 `frontend/dist`，再由 FastAPI 统一托管静态页面和 `/api` 接口。团队成员只需要访问同一个内网地址。

## 2. 工程目录

```text
backend/
  app/
    api/              FastAPI 路由：鉴权、解析、生成、导出
    core/             配置读取、访问口令和 token 鉴权
    llm/              LLM Provider 适配与旧版提示词构建
    parsers/          DOCX/PDF/TXT/MD/飞书预留解析器
    prompts/          旧版生成接口使用的系统提示词
    schemas/          Pydantic 请求/响应模型
    services/         树校验、Excel 导出、token 估算等业务服务
frontend/
  src/
    api/              前端请求封装和登录 token 管理
    components/       导图展示、全屏编辑、节点抽屉等可复用组件
    config/           项目模块、用例类型、提示词模板与本地识别规则
    pages/            主工作台页面
    utils/            树、流程图、用例导出等纯函数工具
docs/
  architecture.md     本说明文档
```

## 3. 数据流

1. 用户上传 DOCX/PDF/TXT/MD 或粘贴规格文本。
2. 前端调用 `/api/parse/file` 或 `/api/parse/text`，后端返回纯文本、章节和 token 估算。
3. 前端调用 `/api/test-points/generate`：
   - DeepSeek 模式：后端要求模型返回 `moduleTree`、`testPoints`、`parseSummary`。
   - Mock 模式：后端用关键词和启发式规则生成可演示测试点。
4. 后端对模型返回做结构修复、字段归一化和质量补点，再返回前端。
5. 前端展示测试点导图和列表，用户可筛选、编辑、删除或确认测试点。
6. 用户进入用例生成页，前端调用 `/api/test-cases/generate`。
7. 后端返回 Excel 字段形态的用例行，前端归一化为 `TestCaseItem` 表格数据。
8. 用户可编辑用例、查看质量提示，并通过前端 ExcelJS 或后端流式接口导出。

## 4. 关键设计

### 鉴权

生产环境默认启用简单口令。前端通过 `/api/auth/status` 判断是否需要登录；登录后调用 `/api/auth/login` 换取短期 HMAC token。token 存在 `sessionStorage`，后续请求带 `Authorization: Bearer ...`。后端中间件保护业务 API 和 `/exports` 文件。

### 测试点生成

新版主流程使用两阶段接口：

- `/api/test-points/generate`：规格文档 -> 测试点树和测试点列表。
- `/api/test-cases/generate`：已确认测试点 -> 标准测试用例。

旧版 `/api/generate` 仍保留，用于兼容早期导图生成逻辑。

### 模型返回修复

DeepSeek 偶尔会把目标 JSON 包在 `data`、`result`、`outputSchema` 等字段里。后端会先尝试解包，再修复字段名、默认值、布尔值和树节点结构，最后用 Pydantic 模型校验，减少前端对模型波动的感知。

### 前端状态

当前不引入数据库。测试点树和用例行只保存在浏览器内存与 `localStorage`，不同同事之间互不共享。团队部署共享的是服务端 API 和 DeepSeek Key，不共享用户工作区数据。

### 导出

已生成用例优先使用前端 ExcelJS 导出，便于保留用户编辑后的表格内容。树结构直接导出时使用后端流式 xlsx 接口，并在导出前校验四级树结构。

## 5. 预留功能

- 导出记录：页面入口已标注“预留”，当前导出能力仍在用例生成页完成。
- 细分重新解析：下拉项已标注“预留”，当前统一复用完整解析流程。
- 生成预览：按钮已标注“预留”且禁用。
- AI 优化测试点：入口已标注“预留”，后续可接入单点改写接口。
- 设置页部分配置：常用用例类型、默认优先级、提示词模板当前为展示配置，尚未保存到后端。
- 飞书解析：后端 `/api/parse/feishu` 已预留，需接入企业飞书 OpenAPI 后才能启用。

## 6. 本地与生产运行

本地开发：

```bash
cd backend
uvicorn app.main:app --reload

cd frontend
npm run dev
```

生产内网：

```bash
copy .env.production.example .env.production
docker compose up -d --build
```

生产模式下访问 `http://内网IP:8000`，前端页面和后端 API 由同一个 FastAPI 服务提供。
