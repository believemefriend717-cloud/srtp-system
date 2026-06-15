"""档案归档模块"""
from fastapi import APIRouter, Depends, Query
from typing import Optional
from database import get_db
from routers.auth import get_current_user

router = APIRouter()

@router.get("")
async def list_archives(
    q: Optional[str] = None,
    risk: Optional[str] = None,
    sort_by: str = "date",
    sort_dir: int = -1,        # -1=DESC, 1=ASC
    page: int = 1,
    page_size: int = 20,
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    """已归档 / 已完成巡检记录"""
    conditions = ["i.status IN ('已归档','已完成')"]
    params = []

    if q:
        conditions.append("(i.code LIKE ? OR b.name LIKE ?)")
        params += [f"%{q}%", f"%{q}%"]
    if risk:
        risk_map = {"high": ["极高","高"], "medium": ["中"], "low": ["低","正常"]}
        levels = risk_map.get(risk, [])
        if levels:
            placeholders = ",".join("?" * len(levels))
            conditions.append(f"i.risk_level IN ({placeholders})")
            params += levels

    col_map = {"id": "i.id", "date": "i.date", "building": "b.name", "defects": "defect_count", "risk": "i.risk_level"}
    order_col = col_map.get(sort_by, "i.date")
    direction = "DESC" if sort_dir == -1 else "ASC"
    offset = (page - 1) * page_size
    where = "WHERE " + " AND ".join(conditions)

    cur = await db.execute(
        f"""SELECT i.*, b.name as building_name,
                   (SELECT COUNT(*) FROM defects d WHERE d.inspection_id=i.id) as defect_count
            FROM inspections i
            LEFT JOIN buildings b ON i.building_id=b.id
            {where}
            ORDER BY {order_col} {direction}
            LIMIT ? OFFSET ?""",
        (*params, page_size, offset),
    )
    rows = await cur.fetchall()
    cur2 = await db.execute(
        f"SELECT COUNT(*) FROM inspections i LEFT JOIN buildings b ON i.building_id=b.id {where}", params
    )
    (total,) = await cur2.fetchone()
    return {"total": total, "page": page, "items": [dict(r) for r in rows]}
