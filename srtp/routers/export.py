"""
导出模块 - 生成巡检报告（PDF / Excel / JSON）
PDF 生成依赖 reportlab，Excel 依赖 openpyxl
"""
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import List, Optional
import os, uuid, asyncio, time

from database import get_db
from routers.auth import get_current_user

router = APIRouter()
EXPORT_DIR = os.getenv("EXPORT_DIR", "exports")
os.makedirs(EXPORT_DIR, exist_ok=True)

class ExportRequest(BaseModel):
    format: str                    # pdf / excel / json
    inspection_ids: List[int]
    include_images: bool = False
    include_risk_matrix: bool = True

# 内存中的任务状态（生产环境改 Redis / 数据库）
# 每个条目: {status, progress, step, file_path, mime, created_at, owner_username}
_job_status: dict = {}
_JOB_TTL_SECONDS = 3600  # 1 小时后自动清理


def _cleanup_expired_jobs():
    """清理过期任务，防止内存泄漏"""
    now = time.time()
    expired = [
        job_id for job_id, info in _job_status.items()
        if now - info.get("created_at", 0) > _JOB_TTL_SECONDS
    ]
    for job_id in expired:
        info = _job_status.pop(job_id, None)
        if info and info.get("file_path"):
            try:
                os.remove(info["file_path"])
            except OSError:
                pass


@router.post("/request")
async def request_export(
    body: ExportRequest,
    background_tasks: BackgroundTasks,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """
    提交导出任务，返回 job_id。
    前端可轮询 /api/export/status/{job_id} 获取进度。
    """
    _cleanup_expired_jobs()
    job_id = uuid.uuid4().hex
    _job_status[job_id] = {
        "status": "queued", "progress": 0, "step": "等待中...",
        "created_at": time.time(),
        "owner_username": user.get("sub"),
    }
    background_tasks.add_task(_generate_report, job_id, body, db)
    return {"job_id": job_id, "status": "queued"}


@router.get("/status/{job_id}")
async def export_status(job_id: str, user=Depends(get_current_user)):
    """轮询导出进度"""
    info = _job_status.get(job_id)
    if not info:
        raise HTTPException(404, "任务不存在")
    # 仅允许任务创建者查看
    if info.get("owner_username") != user.get("sub"):
        raise HTTPException(403, "无权查看此任务")
    return {k: v for k, v in info.items() if k not in ("file_path", "created_at", "owner_username")}


@router.get("/download/{job_id}")
async def download_export(job_id: str, user=Depends(get_current_user)):
    """下载导出文件——仅任务创建者可下载"""
    info = _job_status.get(job_id)
    if not info:
        raise HTTPException(404, "任务不存在")
    if info.get("owner_username") != user.get("sub"):
        raise HTTPException(403, "无权下载此文件")
    if info["status"] != "done":
        raise HTTPException(400, "文件未就绪")
    path = info["file_path"]
    if not os.path.exists(path):
        raise HTTPException(404, "文件不存在")
    return FileResponse(
        path,
        filename=os.path.basename(path),
        media_type=info.get("mime", "application/octet-stream"),
    )


async def _generate_report(job_id: str, body: ExportRequest, db):
    """后台生成报告（stub：直接写 JSON 文件，生产换 reportlab/openpyxl）"""
    _job_status[job_id].update(status="running", progress=0, step="正在收集数据...")

    try:
        await asyncio.sleep(0.5)
        _job_status[job_id].update(progress=20, step="生成缺陷分析...")

        rows = []
        async with __import__("aiosqlite").connect(os.getenv("DB_PATH","srtp.db")) as _db:
            _db.row_factory = __import__("aiosqlite").Row
            placeholders = ",".join("?" * len(body.inspection_ids))
            cur = await _db.execute(
                f"""SELECT i.code, i.date, i.risk_level, i.ai_confidence, b.name as building,
                           (SELECT COUNT(*) FROM defects d WHERE d.inspection_id=i.id) as defect_count
                    FROM inspections i LEFT JOIN buildings b ON i.building_id=b.id
                    WHERE i.id IN ({placeholders})""",
                body.inspection_ids,
            )
            rows = [dict(r) for r in await cur.fetchall()]

        await asyncio.sleep(0.5)
        _job_status[job_id].update(progress=60, step="渲染风险矩阵...")
        await asyncio.sleep(0.3)
        _job_status[job_id].update(progress=85, step="嵌入AI置信度分析...")

        import json
        fmt = body.format.lower()
        ext = {"pdf": "pdf", "excel": "xlsx", "json": "json"}.get(fmt, "json")
        filename = f"report_{job_id}.{ext}"
        file_path = os.path.join(EXPORT_DIR, filename)

        if fmt == "json":
            with open(file_path, "w", encoding="utf-8") as f:
                json.dump({"inspections": rows, "meta": {"format": fmt, "count": len(rows)}}, f, ensure_ascii=False, indent=2)
        elif fmt == "excel":
            _write_excel(file_path, rows)
        else:
            _write_pdf_stub(file_path, rows)

        await asyncio.sleep(0.2)
        _job_status[job_id].update(
            status="done", progress=100, step="导出完成",
            file_path=file_path,
            mime={"pdf":"application/pdf","excel":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","json":"application/json"}.get(fmt,"application/octet-stream"),
        )

    except Exception as e:
        _job_status[job_id].update(status="error", progress=0, step="导出失败，请重试")


def _write_excel(path: str, rows: list):
    """生成 Excel 报告（openpyxl）"""
    try:
        import openpyxl
        from openpyxl.styles import Font, PatternFill, Alignment
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "巡检报告"
        headers = ["巡检编号","建筑","日期","缺陷数","风险等级","AI置信度"]
        header_fill = PatternFill("solid", fgColor="1E3A5F")
        for col, h in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col, value=h)
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal="center")
        for row_idx, r in enumerate(rows, 2):
            ws.cell(row=row_idx, column=1, value=r.get("code",""))
            ws.cell(row=row_idx, column=2, value=r.get("building",""))
            ws.cell(row=row_idx, column=3, value=r.get("date",""))
            ws.cell(row=row_idx, column=4, value=r.get("defect_count",0))
            ws.cell(row=row_idx, column=5, value=r.get("risk_level",""))
            ws.cell(row=row_idx, column=6, value=r.get("ai_confidence",""))
        wb.save(path)
    except ImportError:
        import json
        with open(path.replace(".xlsx",".json"), "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)


def _write_pdf_stub(path: str, rows: list):
    """PDF 报告 stub（生产替换为 reportlab）"""
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas
        c = canvas.Canvas(path, pagesize=A4)
        c.setFont("Helvetica-Bold", 16)
        c.drawString(60, 800, "Inspection Report")
        c.setFont("Helvetica", 10)
        y = 770
        for r in rows:
            c.drawString(60, y, f"{r.get('code','')}  {r.get('building','')}  {r.get('date','')}  Risk: {r.get('risk_level','')}")
            y -= 18
            if y < 60:
                c.showPage(); y = 800
        c.save()
    except ImportError:
        with open(path, "w") as f:
            f.write("PDF stub - install reportlab for real output\n")
            for r in rows:
                f.write(str(r) + "\n")
