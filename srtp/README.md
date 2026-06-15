# 智慧巡检系统 — 后端服务

## 技术栈
| 层次 | 技术 |
|------|------|
| Web框架 | FastAPI |
| 数据库 | SQLite (aiosqlite) → 可迁移 PostgreSQL |
| 鉴权 | JWT Bearer Token |
| 异步 | asyncio / async-await 全链路 |
| 导出 | openpyxl (Excel) / reportlab (PDF) |

---

## 快速启动

```bash
# 1. 安装依赖
pip install -r requirements.txt

# 2. 启动（开发模式，热重载）
uvicorn main:app --reload --host 0.0.0.0 --port 8000

# 3. 查看交互式 API 文档
open http://localhost:8000/docs
```

---

## API 模块总览

```
POST   /api/auth/login               # 用户登录 → JWT
GET    /api/auth/me                  # 当前用户信息
POST   /api/auth/logout              # 登出

GET    /api/dashboard/stats          # 统计卡片（告警/工单/巡检/置信度）
GET    /api/dashboard/activity       # 活动日志
GET    /api/dashboard/alerts         # 高风险告警横幅
GET    /api/dashboard/recent-tasks   # 最新缺陷任务

GET    /api/inspections              # 巡检列表（分页/过滤）
POST   /api/inspections              # 新建巡检任务
GET    /api/inspections/{id}         # 巡检详情（含缺陷）
PATCH  /api/inspections/{id}         # 更新状态/风险
DELETE /api/inspections/{id}         # 删除

GET    /api/defects                  # 缺陷列表
POST   /api/defects                  # 新建缺陷
GET    /api/defects/{id}             # 缺陷详情
PATCH  /api/defects/{id}             # 更新
POST   /api/defects/{id}/image       # 上传图像 + AI 分析
POST   /api/defects/{id}/review      # 专家复核提交

GET    /api/risks                    # 风险列表
GET    /api/risks/matrix             # 风险矩阵定义
POST   /api/risks                    # 新增风险评估

GET    /api/workorders               # 工单列表（分页/过滤）
GET    /api/workorders/stats         # 工单状态统计
POST   /api/workorders               # 新建工单
GET    /api/workorders/{id}          # 工单详情（含日志）
PATCH  /api/workorders/{id}          # 更新进度/负责人
POST   /api/workorders/{id}/transition # 状态流转

GET    /api/archives                 # 归档记录（分页/过滤/排序）

GET    /api/notifications            # 通知列表
PATCH  /api/notifications/{id}/read  # 标记已读
POST   /api/notifications/read-all   # 全部已读

POST   /api/export/request           # 提交导出任务
GET    /api/export/status/{job_id}   # 查询进度
GET    /api/export/download/{job_id} # 下载文件
```

---

## 目录结构

```
srtp-backend/
├── main.py              # FastAPI 入口，路由注册
├── database.py          # 数据库初始化、DDL、种子数据
├── requirements.txt
├── routers/
│   ├── auth.py          # 登录 / JWT
│   ├── dashboard.py     # 仪表盘统计
│   ├── inspections.py   # 巡检任务
│   ├── defects.py       # 缺陷 + AI 分析
│   ├── risks.py         # 风险评估
│   ├── workorders.py    # 工单管理
│   ├── archives.py      # 档案归档
│   ├── notifications.py # 通知
│   └── export.py        # PDF/Excel 导出
├── uploads/             # 缺陷图像（自动创建）
└── exports/             # 生成报告（自动创建）
```

---

## 前端对接说明

在前端 HTML 中，将所有 `showToast(...)` 模拟调用替换为 `fetch` 请求：

```javascript
// 1. 登录
const res = await fetch('/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', password: '123456' })
});
const { access_token, user } = await res.json();
localStorage.setItem('token', access_token);

// 2. 带 Token 的请求（统一封装）
async function api(path, opts = {}) {
  const token = localStorage.getItem('token');
  return fetch('/api' + path, {
    ...opts,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    }
  }).then(r => r.json());
}

// 3. 示例：获取仪表盘数据
const stats = await api('/dashboard/stats');
```

---

## AI 推理（已接入千问）

当前后端已改为千问视觉模型推理：

- `POST /api/defects/{id}/image`：上传图片并调用千问 API 推理
- `POST /api/inspections/upload`：上传巡检文件时，`rgb_file/ir_file` 会优先走千问推理
- `GET /api/defects/ai/status`：查看千问模型、鉴权配置和阈值状态

默认读取以下环境变量：

```bash
QWEN_API_KEY=你的千问API密钥
QWEN_MODEL=你的千问视觉模型ID
QWEN_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
QWEN_TIMEOUT_SEC=60
AI_MODEL_LABELS=裂缝,混凝土剥落,渗水痕迹,钢筋外露,表面磨损
AI_DET_THRESHOLD=0.35
```

其中 `AI_DET_THRESHOLD` 是低置信度回退阈值（0~1），低于该值时系统会回退为保守 bbox。

---

## 生产部署

```bash
# 替换 SQLite → PostgreSQL：修改 database.py，使用 asyncpg
# 环境变量
export DB_PATH=srtp.db
export JWT_SECRET=your-secret-key-here
export UPLOAD_DIR=/data/uploads
export EXPORT_DIR=/data/exports

# 生产启动（多进程）
uvicorn main:app --host 0.0.0.0 --port 8000 --workers 4
```
