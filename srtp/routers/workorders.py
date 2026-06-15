"""工单管理模块"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional
from database import get_db
from routers.auth import get_current_user

router = APIRouter()

STATUS_FLOW = {
    "待处理": ["进行中"],
    "进行中": ["待复核", "待处理"],
    "待复核": ["已完成", "进行中"],
    "已完成": [],
}

class WorkorderCreate(BaseModel):
    defect_id: int
    type: str
    assignee_id: Optional[int] = None
    priority: str = "中"
    deadline: Optional[str] = None
    notes: Optional[str] = None

class WorkorderUpdate(BaseModel):
    status: Optional[str] = None
    progress: Optional[int] = None
    notes: Optional[str] = None
    assignee_id: Optional[int] = None

class StatusTransition(BaseModel):
    new_status: str
    note: Optional[str] = None

@router.get("")
async def list_workorders(
    status: Optional[str] = None,
    priority: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    conditions, params = [], []
    if status:
        conditions.append("w.status=?"); params.append(status)
    if priority:
        conditions.append("w.priority=?"); params.append(priority)
    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    offset = (page - 1) * page_size

    cur = await db.execute(
        f"""SELECT w.*, u.name as assignee_name, d.type as defect_type,
                   b.name as building_name
            FROM workorders w
            LEFT JOIN users u ON w.assignee_id = u.id
            LEFT JOIN defects d ON w.defect_id = d.id
            LEFT JOIN inspections i ON d.inspection_id = i.id
            LEFT JOIN buildings b ON i.building_id = b.id
            {where}
            ORDER BY w.updated_at DESC
            LIMIT ? OFFSET ?""",
        (*params, page_size, offset),
    )
    rows = await cur.fetchall()
    cur2 = await db.execute(f"SELECT COUNT(*) FROM workorders w {where}", params)
    (total,) = await cur2.fetchone()
    return {"total": total, "page": page, "items": [dict(r) for r in rows]}

@router.get("/stats")
async def workorder_stats(db=Depends(get_db), _user=Depends(get_current_user)):
    """工单状态统计（四格卡片）"""
    cur = await db.execute(
        "SELECT status, COUNT(*) as cnt FROM workorders GROUP BY status"
    )
    rows = await cur.fetchall()
    result = {r["status"]: r["cnt"] for r in rows}
    return {
        "pending":    result.get("待处理", 0),
        "in_progress": result.get("进行中", 0),
        "reviewing":  result.get("待复核", 0),
        "done":       result.get("已完成", 0),
        "total":      sum(result.values()),
    }

@router.get("/{wo_id}")
async def get_workorder(wo_id: int, db=Depends(get_db), _user=Depends(get_current_user)):
    cur = await db.execute(
        """SELECT w.*, u.name as assignee_name, d.type as defect_type
           FROM workorders w
           LEFT JOIN users u ON w.assignee_id = u.id
           LEFT JOIN defects d ON w.defect_id = d.id
           WHERE w.id=?""",
        (wo_id,),
    )
    row = await cur.fetchone()
    if not row:
        raise HTTPException(404, "工单不存在")
    wo = dict(row)

    # 获取工单日志
    cur2 = await db.execute(
        """SELECT wl.*, u.name as user_name
           FROM workorder_logs wl LEFT JOIN users u ON wl.user_id=u.id
           WHERE wl.workorder_id=? ORDER BY wl.created_at""",
        (wo_id,),
    )
    wo["logs"] = [dict(r) for r in await cur2.fetchall()]
    return wo

@router.post("", status_code=201)
async def create_workorder(body: WorkorderCreate, db=Depends(get_db), _user=Depends(get_current_user)):
    cur = await db.execute("SELECT MAX(id) FROM workorders")
    (max_id,) = await cur.fetchone()
    code = f"WO-2025-{(max_id or 0) + 1:04d}"

    await db.execute(
        """INSERT INTO workorders (code, defect_id, type, assignee_id, priority, deadline, notes)
           VALUES (?,?,?,?,?,?,?)""",
        (code, body.defect_id, body.type, body.assignee_id, body.priority, body.deadline, body.notes),
    )
    await db.commit()
    cur = await db.execute("SELECT last_insert_rowid()")
    (rid,) = await cur.fetchone()
    return {"id": rid, "code": code}

@router.patch("/{wo_id}")
async def update_workorder(wo_id: int, body: WorkorderUpdate, db=Depends(get_db), _user=Depends(get_current_user)):
    updates = {k: v for k, v in body.dict().items() if v is not None}
    if not updates:
        return {"message": "无更新"}
    updates["updated_at"] = "datetime('now')"
    set_clause = ", ".join(
        f"{k}={v}" if k == "updated_at" else f"{k}=?"
        for k in updates
    )
    vals = [v for k, v in updates.items() if k != "updated_at"]
    await db.execute(f"UPDATE workorders SET {set_clause} WHERE id=?", (*vals, wo_id))
    await db.commit()
    return {"message": "更新成功"}

@router.post("/{wo_id}/transition")
async def transition_status(
    wo_id: int,
    body: StatusTransition,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """工单状态流转（带校验）"""
    cur = await db.execute("SELECT status FROM workorders WHERE id=?", (wo_id,))
    row = await cur.fetchone()
    if not row:
        raise HTTPException(404, "工单不存在")
    current = row["status"]
    allowed = STATUS_FLOW.get(current, [])
    if body.new_status not in allowed:
        raise HTTPException(400, f"不允许从 '{current}' 转为 '{body.new_status}'，可选: {allowed}")

    await db.execute(
        "UPDATE workorders SET status=?, updated_at=datetime('now') WHERE id=?",
        (body.new_status, wo_id),
    )
    # 写日志
    cur2 = await db.execute("SELECT id FROM users WHERE username=?", (user["sub"],))
    u = await cur2.fetchone()
    uid = u["id"] if u else None
    await db.execute(
        "INSERT INTO workorder_logs (workorder_id, user_id, action, note) VALUES (?,?,?,?)",
        (wo_id, uid, f"{current} → {body.new_status}", body.note),
    )
    await db.commit()
    return {"message": "状态更新成功", "status": body.new_status}
