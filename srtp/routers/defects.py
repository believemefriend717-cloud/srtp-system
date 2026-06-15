"""
缺陷管理模块
- 缺陷 CRUD
- AI 分析（千问视觉大模型推理）
- 专家复核决策提交
"""
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from pydantic import BaseModel
from typing import Optional
import uuid
import os

from database import get_db
from routers.auth import get_current_user
from ai_inference import get_inferencer, AIInferenceError

router = APIRouter()
UPLOAD_DIR = os.getenv("UPLOAD_DIR", "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

# 文件上传安全白名单
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif"}
ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/bmp", "image/tiff"}
MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "50"))

class DefectCreate(BaseModel):
    inspection_id: int
    type: str
    severity: str
    location: Optional[str] = None
    confidence: Optional[float] = None
    ai_label: Optional[str] = None

class DefectUpdate(BaseModel):
    severity: Optional[str] = None
    status: Optional[str] = None
    expert_verdict: Optional[str] = None

class ExpertReview(BaseModel):
    verdict: str          # 已确认 / 已排除 / 需进一步检测
    severity: Optional[str] = None
    notes: Optional[str] = None

# ────────── AI 状态（必须在 /{defect_id} 之前注册，否则被动态路由拦截）──────────
@router.get("/ai/status")
async def ai_model_status(_user=Depends(get_current_user)):
    """查看千问模型配置与状态。生产环境应限制管理员权限。"""
    status = get_inferencer().status()
    return {
        "backend": status["backend"],
        "model": status["model"],
        "labels": status["labels"],
        "total_tokens": status.get("total_tokens", 0),
        "prompt_tokens": status.get("prompt_tokens", 0),
        "completion_tokens": status.get("completion_tokens", 0),
        "call_count": status.get("call_count", 0),
    }


# ────────── 列表 / 详情 ──────────
@router.get("")
async def list_defects(
    inspection_id: Optional[int] = None,
    severity: Optional[str] = None,
    status: Optional[str] = None,
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    conditions = []
    params = []
    if inspection_id:
        conditions.append("d.inspection_id=?"); params.append(inspection_id)
    if severity:
        conditions.append("d.severity=?"); params.append(severity)
    if status:
        conditions.append("d.status=?"); params.append(status)

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    cur = await db.execute(
        f"""SELECT d.*, i.code as inspection_code, b.name as building_name
            FROM defects d
            JOIN inspections i ON d.inspection_id = i.id
            JOIN buildings b ON i.building_id = b.id
            {where}
            ORDER BY d.created_at DESC""",
        params,
    )
    return [dict(r) for r in await cur.fetchall()]

@router.get("/{defect_id}")
async def get_defect(defect_id: int, db=Depends(get_db), _user=Depends(get_current_user)):
    cur = await db.execute(
        """SELECT d.*, i.code as inspection_code, b.name as building_name
           FROM defects d
           JOIN inspections i ON d.inspection_id = i.id
           JOIN buildings b ON i.building_id = b.id
           WHERE d.id=?""",
        (defect_id,),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(404, "缺陷不存在")
    return dict(row)

# ────────── 新增 ──────────
@router.post("", status_code=201)
async def create_defect(body: DefectCreate, db=Depends(get_db), _user=Depends(get_current_user)):
    await db.execute(
        """INSERT INTO defects (inspection_id, type, severity, location, confidence, ai_label)
           VALUES (?,?,?,?,?,?)""",
        (body.inspection_id, body.type, body.severity, body.location, body.confidence, body.ai_label),
    )
    await db.commit()
    cur = await db.execute("SELECT last_insert_rowid()")
    (rid,) = await cur.fetchone()
    return {"id": rid}

def _validate_image_upload(upload: UploadFile) -> None:
    """校验图片上传的扩展名、MIME 类型和大小"""
    filename = upload.filename or ""
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的图片格式: {ext}。允许的类型: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    content_type = upload.content_type or ""
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的 MIME 类型: {content_type}",
        )

# ────────── 图片上传 + 千问 AI 分析 ──────────
@router.post("/{defect_id}/image")
async def upload_defect_image(
    defect_id: int,
    file: UploadFile = File(...),
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    """
    上传缺陷图片，调用千问视觉大模型推理并写回结果。
    需要环境变量：QWEN_API_KEY、QWEN_MODEL
    """
    _validate_image_upload(file)

    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else "jpg"
    filename = f"{uuid.uuid4().hex}.{ext}"
    save_path = os.path.join(UPLOAD_DIR, filename)

    content = await file.read()
    size_mb = len(content) / (1024 * 1024)
    if size_mb > MAX_UPLOAD_SIZE_MB:
        raise HTTPException(status_code=400, detail=f"文件大小 {size_mb:.1f}MB 超过上限 {MAX_UPLOAD_SIZE_MB}MB")

    with open(save_path, "wb") as f:
        f.write(content)

    ai_result = await _run_ai_inference(save_path)
    image_url = f"/uploads/{filename}"

    await db.execute(
        """UPDATE defects SET image_url=?, confidence=?, ai_label=?,
           bbox_x=?, bbox_y=?, bbox_w=?, bbox_h=? WHERE id=?""",
        (
            image_url,
            ai_result["confidence"],
            ai_result["label"],
            ai_result["bbox"]["x"],
            ai_result["bbox"]["y"],
            ai_result["bbox"]["w"],
            ai_result["bbox"]["h"],
            defect_id,
        ),
    )
    await db.commit()
    return {"image_url": image_url, "ai_result": ai_result}

async def _run_ai_inference(image_path: str) -> dict:
    """调用千问推理，失败时抛出 HTTP 500 并携带脱敏后的原因。"""
    try:
        result = get_inferencer().infer_image(image_path)
        return result.to_dict()
    except AIInferenceError as exc:
        raise HTTPException(status_code=500, detail="AI 推理失败，请稍后重试") from exc


# ────────── 专家复核 ──────────
@router.post("/{defect_id}/review")
async def expert_review(
    defect_id: int,
    body: ExpertReview,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """专家提交复核结论"""
    # 获取专家用户ID
    cur = await db.execute("SELECT id FROM users WHERE username=?", (user["sub"],))
    row = await cur.fetchone()
    expert_id = row["id"] if row else None

    updates = {"expert_verdict": body.verdict, "status": body.verdict, "expert_id": expert_id}
    if body.severity:
        updates["severity"] = body.severity

    set_clause = ", ".join(f"{k}=?" for k in updates)
    await db.execute(
        f"UPDATE defects SET {set_clause} WHERE id=?",
        (*updates.values(), defect_id),
    )
    await db.commit()

    return {"message": "复核意见已提交", "verdict": body.verdict}

# ────────── 更新 ──────────
@router.patch("/{defect_id}")
async def update_defect(defect_id: int, body: DefectUpdate, db=Depends(get_db), _user=Depends(get_current_user)):
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        return {"message": "无更新"}
    set_clause = ", ".join(f"{k}=?" for k in updates)
    await db.execute(f"UPDATE defects SET {set_clause} WHERE id=?", (*updates.values(), defect_id))
    await db.commit()
    return {"message": "更新成功"}
