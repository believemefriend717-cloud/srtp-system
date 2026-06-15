"""风险评估模块"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional
from database import get_db
from routers.auth import get_current_user

router = APIRouter()

RISK_MATRIX = {
    # (probability 1-4, severity 1-4) → risk_level
    (1,1):"低",(1,2):"低",(1,3):"中",(1,4):"高",
    (2,1):"低",(2,2):"中",(2,3):"高",(2,4):"极高",
    (3,1):"中",(3,2):"高",(3,3):"极高",(3,4):"极高",
    (4,1):"高",(4,2):"极高",(4,3):"极高",(4,4):"极高",
}

class RiskCreate(BaseModel):
    building_id: int
    defect_id: Optional[int] = None
    probability: int       # 1~4
    severity_score: int    # 1~4
    recommendation: Optional[str] = None
    deadline: Optional[str] = None

@router.get("")
async def list_risks(
    building_id: Optional[int] = None,
    risk_level: Optional[str] = None,
    db=Depends(get_db),
    _user=Depends(get_current_user),
):
    conditions, params = [], []
    if building_id:
        conditions.append("r.building_id=?"); params.append(building_id)
    if risk_level:
        conditions.append("r.risk_level=?"); params.append(risk_level)
    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""

    cur = await db.execute(
        f"""SELECT r.*, b.name as building_name, d.type as defect_type
            FROM risks r
            LEFT JOIN buildings b ON r.building_id = b.id
            LEFT JOIN defects d ON r.defect_id = d.id
            {where}
            ORDER BY r.created_at DESC""",
        params,
    )
    return [dict(row) for row in await cur.fetchall()]

@router.get("/matrix")
async def risk_matrix(_user=Depends(get_current_user)):
    """返回风险矩阵定义（供前端渲染矩阵格子颜色）"""
    return {f"{p},{s}": level for (p, s), level in RISK_MATRIX.items()}

@router.post("", status_code=201)
async def create_risk(body: RiskCreate, db=Depends(get_db), _user=Depends(get_current_user)):
    risk_level = RISK_MATRIX.get((body.probability, body.severity_score), "未知")
    await db.execute(
        """INSERT INTO risks (building_id, defect_id, probability, severity_score, risk_level, recommendation, deadline)
           VALUES (?,?,?,?,?,?,?)""",
        (body.building_id, body.defect_id, body.probability, body.severity_score,
         risk_level, body.recommendation, body.deadline),
    )
    await db.commit()
    cur = await db.execute("SELECT last_insert_rowid()")
    (rid,) = await cur.fetchone()
    return {"id": rid, "risk_level": risk_level}
