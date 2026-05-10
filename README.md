# 冰箱功能测试点生成器

本项目是冰箱软件测试用例生成平台，可把需求文档转换成测试点树，并支持测试点确认、用例生成、质量检查、Markdown 复制和 Excel 导出。

详细架构、数据流和预留功能说明见 [docs/architecture.md](docs/architecture.md)。

## 技术栈

- 前端：React + Vite + TypeScript + Ant Design + ECharts + React Flow
- 后端：Python + FastAPI
- 文档解析：python-docx、PyMuPDF、TXT/MD 直接读取
- AI Provider：Mock AI、DeepSeek
- 存储：无数据库，用户工作结果保存在各自浏览器内存和 localStorage

## 本地开发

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

后端健康检查：`http://localhost:8000/api/health`

本地默认不启用访问口令；如果要测试团队登录流程，可在 `backend/.env` 中设置 `ACCESS_PASSWORD`。

## 团队内网部署

推荐使用 Docker Compose 部署到一台公司内网机器，所有同事访问同一个地址。

1. 复制生产环境配置：

```bash
copy .env.production.example .env.production
```

2. 修改 `.env.production`：

```env
APP_ENV=production
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的 DeepSeek Key
CORS_ORIGINS_RAW=http://你的内网IP:8000
ACCESS_PASSWORD_SHA256=访问口令的 sha256
AUTH_TOKEN_SECRET=一串足够长的随机密钥
```

生成口令哈希：

```bash
python -c "import hashlib; print(hashlib.sha256('your-password'.encode()).hexdigest())"
```

3. 构建并启动：

```bash
docker compose up -d --build
```

4. 同事访问：

```text
http://你的内网IP:8000
```

生产模式下，后端会托管前端构建产物；同事不需要单独启动 Vite 或安装 Node/Python 环境。

## 鉴权与安全

- 生产环境默认启用简单口令访问控制。
- DeepSeek Key、访问口令和 token 密钥只保存在服务端 `.env.production`，不会写入前端构建产物。
- 登录成功后，前端把短期 token 存入 `sessionStorage`，关闭浏览器会话后需要重新登录。
- `/api/health`、`/api/auth/status`、`/api/auth/login` 对外放行；其他 `/api/*` 和 `/exports/*` 在启用鉴权时需要 token。
- 上传文件限制为 50MB，可通过 `MAX_UPLOAD_BYTES` 调整。
- 目前不引入数据库，不同同事的生成结果保存在各自浏览器中，互不共享。

## AI 模式

默认可使用 Mock AI，不需要 API Key：

```env
AI_PROVIDER=mock
```

使用 DeepSeek：

```env
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=你的key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_THINKING=disabled
AI_TIMEOUT_SECONDS=90
MAX_INPUT_TOKENS=12800
```

## 当前能力

- 支持 DOCX/PDF/TXT/MD 上传解析
- 支持文本粘贴解析
- 支持 Mock AI 和 DeepSeek 生成测试点
- 支持导图视图和列表视图
- 支持关键词搜索、质量检查、全屏编辑和 localStorage 恢复
- 支持复制 Markdown、下载 `.mm.md`
- 支持 Excel 导出预览和标准 Excel 测试用例导出
