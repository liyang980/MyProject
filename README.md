# 冰箱功能测试点生成器

本项目是本地个人使用版 Web 工具，用于把冰箱需求文档转换成四级结构测试点，并支持导图查看、全屏编辑、质量检查、Excel 预览和 Excel 导出。

## 技术栈

- 前端：React + Vite + TypeScript + Ant Design + ECharts + React Flow
- 后端：Python + FastAPI
- 文档解析：python-docx、PyMuPDF、TXT/MD 直接读取
- AI Provider：Mock AI、DeepSeek
- Excel 导出：openpyxl
- 存储：无数据库，生成结果保存在前端内存和 localStorage

## 本地启动

后端：

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

前端：

```bash
cd frontend
npm install
npm run dev
```

访问地址：`http://localhost:5173`

后端地址：`http://localhost:8000`

健康检查：`http://localhost:8000/api/health`

## AI 模式

默认使用 Mock AI，不需要任何 API Key。

```env
AI_PROVIDER=mock
```

页面中也可以在“AI 模式”选择 `Mock AI` 或 `DeepSeek`。前端不会保存或显示 API Key。

## 配置 DeepSeek

1. 到 DeepSeek 平台创建 API Key。
2. 在 `backend` 目录创建 `.env`。
3. 写入以下配置：

```env
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_THINKING=disabled
AI_TIMEOUT_SECONDS=90
MAX_INPUT_TOKENS=12800
```

4. 重启后端。
5. 启动前端。
6. 在页面选择 `DeepSeek`。
7. 上传或粘贴需求文档。
8. 点击生成测试点树。

如果未配置 `DEEPSEEK_API_KEY`，后端会返回明确提示：`DeepSeek API Key 未配置，请在 backend/.env 中配置 DEEPSEEK_API_KEY`。

## 环境变量示例

根目录和 `backend/.env.example` 都提供了示例配置。真实 `.env` 不应提交到 git。

```env
APP_ENV=local
DATA_DIR=data

AI_PROVIDER=mock
DEEPSEEK_API_KEY=
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_THINKING=disabled
AI_TIMEOUT_SECONDS=90
MAX_INPUT_TOKENS=12800

CORS_ORIGINS_RAW=http://localhost:5173,http://127.0.0.1:5173
```

## 四级树结构

AI 输出和导出前会按四级结构处理：

```text
功能模块 > 子功能 > 测试类别 > 测试场景 : 预期结果
```

如果 AI 返回 Markdown 代码块或在 JSON 外混入文本，后端会尽量提取第一个完整 JSON 对象。根节点会自动修正为 `冰箱功能测试点`，节点会自动补充 `id`。叶子节点缺少冒号时不会阻断生成，质量检查会提示缺少预期结果。

## 当前能力

- 支持 DOCX/PDF/TXT/MD 上传解析
- 支持文本粘贴解析
- 支持 Mock AI 和 DeepSeek 生成四级测试点树
- 支持导图视图和列表视图
- 支持关键词搜索、质量检查、全屏编辑和 localStorage 恢复
- 支持复制 Markdown、下载 `.mm.md`
- 支持 Excel 导出预览和标准 Excel 测试用例导出
