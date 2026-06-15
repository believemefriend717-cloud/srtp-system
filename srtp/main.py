"""
天鉴系统 - 后端主入口
FastAPI + SQLite + JWT 鉴权
"""
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from contextlib import asynccontextmanager

from database import init_db
from routers import auth, dashboard, inspections, defects, risks, workorders, archives, notifications, export

@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield

# CORS 白名单 - 生产环境改为前端实际部署域名
ALLOWED_ORIGINS = os.getenv("CORS_ORIGINS", "http://127.0.0.1:5500,http://localhost:5500").split(",")

app = FastAPI(
    title="天鉴系统 API",
    version="1.0.0",
    description="建筑结构天鉴平台后端服务",
    lifespan=lifespan,
)

# CORS 中间件 - 仅允许白名单来源
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in ALLOWED_ORIGINS if origin.strip()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(auth.router,          prefix="/api/auth",          tags=["认证"])
app.include_router(dashboard.router,     prefix="/api/dashboard",     tags=["仪表盘"])
app.include_router(inspections.router,   prefix="/api/inspections",   tags=["巡检任务"])
app.include_router(defects.router,       prefix="/api/defects",       tags=["缺陷管理"])
app.include_router(risks.router,         prefix="/api/risks",         tags=["风险评估"])
app.include_router(workorders.router,    prefix="/api/workorders",    tags=["工单管理"])
app.include_router(archives.router,      prefix="/api/archives",      tags=["档案归档"])
app.include_router(notifications.router, prefix="/api/notifications", tags=["通知"])
app.include_router(export.router,        prefix="/api/export",        tags=["导出"])

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")

@app.get("/")
async def root():
    return {"message": "天鉴系统 API 运行中", "version": "1.0.0"}
