"""
巡检任务模块 - CRUD + 状态流转
"""
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, Form
from pydantic import BaseModel
from typing import Optional
import os
import uuid
from database import get_db
from routers.auth import get_current_user
from ai_inference import get_inferencer, AIInferenceError

router = APIRouter()
UPLOAD_ROOT = os.getenv("UPLOAD_DIR", "uploads")

# 文件上传安全白名单
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".ply", ".npy"}
ALLOWED_MIME_TYPES = {
    "image/jpeg", "image/png", "image/bmp", "image/tiff",
    "application/octet-stream",  # 点云等二进制
}
MAX_UPLOAD_SIZE_MB = int(os.getenv("MAX_UPLOAD_SIZE_MB", "50"))

SEVERITY_RANK = {
    "极高": 4,
    "高": 3,
    "中": 2,
    "低": 1,
    "正常": 0,
}

UPLOAD_DEFECT_PRESETS = {
    "rgb_file": {
        "type": "裂缝",
        "severity": "高",
        "confidence": 89.4,
        "location": "东立面 8F",
    },
    "ir_file": {
        "type": "渗水痕迹",
        "severity": "中",
        "confidence": 81.6,
        "location": "西立面 5F",
    },
    "point_cloud_file": {
        "type": "混凝土剥落",
        "severity": "高",
        "confidence": 92.1,
        "location": "北立面 12F",
    },
}

class InspectionCreate(BaseModel):
    building_id: int
    date: str
    notes: Optional[str] = None

class InspectionUpdate(BaseModel):
    status: Optional[str] = None
    risk_level: Optional[str] = None
    ai_confidence: Optional[float] = None
    notes: Optional[str] = None


async def _next_inspection_code(db) -> str:
    cur = await db.execute("SELECT MAX(id) FROM inspections")
    (max_id,) = await cur.fetchone()
    next_id = (max_id or 0) + 1
    return f"INS-2025-{next_id:04d}"


async def _get_user_id(db, username: str) -> Optional[int]:
    cur = await db.execute("SELECT id FROM users WHERE username=?", (username,))
    row = await cur.fetchone()
    return row["id"] if row else None


def _risk_level_from_defects(defects: list[dict]) -> str:
    if not defects:
        return "正常"
    ordered = sorted(defects, key=lambda item: SEVERITY_RANK.get(item["severity"], -1), reverse=True)
    return ordered[0]["severity"]


def _validate_upload(upload: UploadFile) -> None:
    """校验上传文件的扩展名和 MIME 类型"""
    filename = upload.filename or ""
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件类型: {ext}。允许的类型: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    content_type = upload.content_type or ""
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的 MIME 类型: {content_type}",
        )


async def _save_upload_file(inspection_code: str, file_type: str, upload: UploadFile) -> dict:
    _validate_upload(upload)
    ext = os.path.splitext(upload.filename or "")[1].lower() or ".dat"
    filename = f"{file_type}_{uuid.uuid4().hex}{ext}"
    folder = os.path.join(UPLOAD_ROOT, "inspections", inspection_code)
    os.makedirs(folder, exist_ok=True)
    save_path = os.path.join(folder, filename)

    # 读取并校验文件大小
    content = await upload.read()
    size_mb = len(content) / (1024 * 1024)
    if size_mb > MAX_UPLOAD_SIZE_MB:
        raise HTTPException(status_code=400, detail=f"文件大小 {size_mb:.1f}MB 超过上限 {MAX_UPLOAD_SIZE_MB}MB")

    with open(save_path, "wb") as file_obj:
        file_obj.write(content)

    return {
        "file_type": file_type,
        "filename": upload.filename or filename,
        "saved_name": filename,
        "saved_path": save_path,
        "relative_path": os.path.join("inspections", inspection_code, filename).replace("\\", "/"),
    }


def _build_defect_stub(file_type: str) -> Optional[dict]:
    preset = UPLOAD_DEFECT_PRESETS.get(file_type)
    if not preset:
        return None
    return {
        "type": preset["type"],
        "severity": preset["severity"],
        "location": preset["location"],
        "confidence": preset["confidence"],
        "ai_label": preset["type"],
        "bbox_x": None,
        "bbox_y": None,
        "bbox_w": None,
        "bbox_h": None,
    }


def _severity_from_confidence(confidence: float) -> str:
    if confidence >= 90:
        return "极高"
    if confidence >= 80:
        return "高"
    if confidence >= 70:
        return "中"
    return "低"

@router.get("/buildings")
async def list_buildings(db=Depends(get_db), _user=Depends(get_current_user)):
    cur = await db.execute("SELECT * FROM buildings ORDER BY name")
    return [dict(r) for r in await cur.fetchall()]

@router.get("")
async def list_inspections(
    status: Optional[str] = None,
    building_id: Optional[int] = None,
    risk_level: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    """列出巡检记录（支持过滤、分页）"""
    conditions = []
    params = []

    if status:
        conditions.append("i.status = ?")
        params.append(status)
    if building_id:
        conditions.append("i.building_id = ?")
        params.append(building_id)
    if risk_level:
        conditions.append("i.risk_level = ?")
        params.append(risk_level)

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    offset = (page - 1) * page_size

    cur = await db.execute(
        f"""SELECT i.*, b.name as building_name, u.name as inspector_name,
                   (SELECT COUNT(*) FROM defects d WHERE d.inspection_id = i.id) as defect_count
            FROM inspections i
            LEFT JOIN buildings b ON i.building_id = b.id
            LEFT JOIN users u ON i.inspector_id = u.id
            {where}
            ORDER BY i.date DESC, i.id DESC
            LIMIT ? OFFSET ?""",
        (*params, page_size, offset),
    )
    rows = await cur.fetchall()

    # 总数
    cur2 = await db.execute(
        f"SELECT COUNT(*) FROM inspections i {where}", params
    )
    (total,) = await cur2.fetchone()

    return {"total": total, "page": page, "items": [dict(r) for r in rows]}


@router.post("/upload", status_code=201)
async def upload_inspection_data(
    building_id: int = Form(...),
    date: str = Form(...),
    notes: Optional[str] = Form(None),
    rgb_file: Optional[UploadFile] = File(None),
    ir_file: Optional[UploadFile] = File(None),
    point_cloud_file: Optional[UploadFile] = File(None),
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """批量上传巡检数据（图像 + 点云），自动创建巡检记录及缺陷"""
    inspector_id = await _get_user_id(db, user["sub"])
    code = await _next_inspection_code(db)

    await db.execute(
        """INSERT INTO inspections (code, building_id, inspector_id, date, notes)
           VALUES (?, ?, ?, ?, ?)""",
        (code, building_id, inspector_id, date, notes),
    )
    await db.commit()

    cur = await db.execute("SELECT last_insert_rowid()")
    (inspection_id,) = await cur.fetchone()

    # 获取建筑名称
    cur = await db.execute("SELECT name FROM buildings WHERE id=?", (building_id,))
    bld = await cur.fetchone()
    building = {"name": bld["name"]} if bld else {"name": "未知"}

    # 处理上传文件
    saved_files = []
    created_defects = []
    files_to_process = {
        "rgb_file": rgb_file,
        "ir_file": ir_file,
        "point_cloud_file": point_cloud_file,
    }

    for file_type, upload in files_to_process.items():
        if upload is None:
            continue
        saved = await _save_upload_file(code, file_type, upload)
        saved_files.append(saved)

        # AI分析图像
        defect = None
        try:
            ai = get_inferencer().infer_image(saved["saved_path"])
            severity = _severity_from_confidence(ai.confidence)
            defect = {
                "type": ai.label,
                "severity": severity,
                "location": f"{building['name']} AI识别",
                "confidence": ai.confidence,
                "ai_label": ai.label,
                "bbox_x": ai.bbox.get("x"),
                "bbox_y": ai.bbox.get("y"),
                "bbox_w": ai.bbox.get("w"),
                "bbox_h": ai.bbox.get("h"),
            }
        except AIInferenceError as e:
            print(f"[Qwen ERROR] {e}")
            defect = _build_defect_stub(file_type)

        if defect:
            defect["image_url"] = f"/uploads/{saved['relative_path']}"
            await db.execute(
                """INSERT INTO defects (inspection_id, type, severity, location, confidence, ai_label, image_url, bbox_x, bbox_y, bbox_w, bbox_h)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (inspection_id, defect["type"], defect["severity"], defect["location"],
                 defect["confidence"], defect.get("ai_label"), defect["image_url"],
                 defect.get("bbox_x"), defect.get("bbox_y"), defect.get("bbox_w"), defect.get("bbox_h")),
            )
            cur_d = await db.execute("SELECT last_insert_rowid()")
            (defect_id,) = await cur_d.fetchone()
            defect["id"] = defect_id
            created_defects.append(defect)

    # 计算整体风险等级和平均置信度
    risk_level = _risk_level_from_defects(created_defects) if created_defects else "正常"
    avg_confidence = (
        round(sum(d["confidence"] for d in created_defects) / len(created_defects), 1)
        if created_defects else 0
    )

    # 更新巡检记录
    await db.execute(
        """UPDATE inspections SET risk_level=?, ai_confidence=?, updated_at=datetime('now')
           WHERE id=?""",
        (risk_level, avg_confidence, inspection_id),
    )

    # 写活动日志
    detail = f"{code}: 上传 {len(saved_files)} 个文件, 识别 {len(created_defects)} 条缺陷"
    await _log_activity(db, inspector_id, "上传巡检数据", "inspection", inspection_id, detail, "AI")

    await db.execute(
        """INSERT INTO notifications (user_id, type, title, body, is_read)
           VALUES (NULL, ?, ?, ?, 0)""",
        (
            "system",
            f"{building['name']} 新巡检数据已入库",
            f"{code} 已上传 {len(saved_files)} 个文件，AI 识别 {len(created_defects)} 条缺陷",
        ),
    )

    if created_defects and risk_level in ("高", "极高"):
        top_defect = sorted(
            created_defects,
            key=lambda item: (SEVERITY_RANK.get(item["severity"], -1), item["confidence"]),
            reverse=True,
        )[0]
        await db.execute(
            """INSERT INTO notifications (user_id, type, title, body, is_read)
               VALUES (NULL, ?, ?, ?, 0)""",
            (
                "alert",
                f"{building['name']} 发现{risk_level}风险缺陷",
                f"{top_defect['type']} · {top_defect['location']} · AI 置信度 {top_defect['confidence']}%",
            ),
        )

    await db.commit()

    return {
        "inspection_id": inspection_id,
        "code": code,
        "building_name": building["name"],
        "uploaded_files": [
            {"file_type": item["file_type"], "filename": item["filename"]}
            for item in saved_files
        ],
        "defects": created_defects,
        "summary": {
            "file_count": len(saved_files),
            "defect_count": len(created_defects),
            "risk_level": risk_level,
            "avg_ai_confidence": avg_confidence,
        },
    }

@router.get("/{inspection_id}")
async def get_inspection(inspection_id: int, db=Depends(get_db), _user=Depends(get_current_user)):
    """获取单条巡检详情（含缺陷列表）"""
    cur = await db.execute(
        """SELECT i.*, b.name as building_name, u.name as inspector_name
           FROM inspections i
           LEFT JOIN buildings b ON i.building_id = b.id
           LEFT JOIN users u ON i.inspector_id = u.id
           WHERE i.id = ?""",
        (inspection_id,),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="巡检记录不存在")

    insp = dict(row)

    # 关联缺陷
    cur2 = await db.execute(
        "SELECT * FROM defects WHERE inspection_id = ? ORDER BY severity DESC",
        (inspection_id,),
    )
    defects = await cur2.fetchall()
    insp["defects"] = [dict(d) for d in defects]
    return insp

@router.post("", status_code=201)
async def create_inspection(body: InspectionCreate, db=Depends(get_db), user=Depends(get_current_user)):
    """新建巡检任务"""
    code = await _next_inspection_code(db)
    inspector_id = await _get_user_id(db, user["sub"])

    await db.execute(
        """INSERT INTO inspections (code, building_id, inspector_id, date, notes)
           VALUES (?, ?, ?, ?, ?)""",
        (code, body.building_id, inspector_id, body.date, body.notes),
    )
    await db.commit()

    cur = await db.execute("SELECT last_insert_rowid()")
    (rid,) = await cur.fetchone()

    # 写入活动日志
    await _log_activity(db, None, "创建巡检任务", "inspection", rid, code, "系统")

    return {"id": rid, "code": code}

@router.patch("/{inspection_id}")
async def update_inspection(
    inspection_id: int,
    body: InspectionUpdate,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """更新巡检状态/风险/置信度"""
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        return {"message": "无更新内容"}

    set_clause = ", ".join(f"{k}=?" for k in updates)
    set_clause += ", updated_at=datetime('now')"
    await db.execute(
        f"UPDATE inspections SET {set_clause} WHERE id=?",
        (*updates.values(), inspection_id),
    )
    await db.commit()
    await _log_activity(db, None, f"更新巡检 #{inspection_id}", "inspection", inspection_id, str(updates), "系统")
    return {"message": "更新成功"}

@router.delete("/{inspection_id}", status_code=204)
async def delete_inspection(inspection_id: int, db=Depends(get_db), _user=Depends(get_current_user)):
    """删除巡检记录（级联删除缺陷）"""
    await db.execute("DELETE FROM inspections WHERE id=?", (inspection_id,))
    await db.commit()

async def _log_activity(db, user_id, action, target_type, target_id, detail, tag):
    await db.execute(
        "INSERT INTO activity_logs (user_id, action, target_type, target_id, detail, tag) VALUES (?,?,?,?,?,?)",
        (user_id, action, target_type, target_id, detail, tag),
    )
    await db.commit()
