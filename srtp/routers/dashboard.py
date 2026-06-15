"""
仪表盘模块 - 统计数据、活动日志、告警
"""
from fastapi import APIRouter, Depends
from database import get_db
from routers.auth import get_current_user

router = APIRouter()

@router.get("/stats")
async def get_stats(db=Depends(get_db), _user=Depends(get_current_user)):
    """
    返回顶部四格统计卡片数据：
    - 待处理告警数
    - 活跃工单数
    - 本月巡检次数
    - AI 置信度均值
    """
    # 待处理告警（高/极高风险且状态为待复核的缺陷）
    cur = await db.execute(
        "SELECT COUNT(*) FROM defects WHERE status='待复核' AND severity IN ('高','极高')"
    )
    (alerts,) = await cur.fetchone()

    # 活跃工单
    cur = await db.execute(
        "SELECT COUNT(*) FROM workorders WHERE status IN ('待处理','进行中','待复核')"
    )
    (active_wo,) = await cur.fetchone()

    # 本月巡检次数
    cur = await db.execute(
        "SELECT COUNT(*) FROM inspections WHERE date >= date('now','start of month')"
    )
    (monthly_insp,) = await cur.fetchone()

    # AI 置信度均值
    cur = await db.execute(
        "SELECT ROUND(AVG(ai_confidence),1) FROM inspections WHERE ai_confidence IS NOT NULL"
    )
    (avg_conf,) = await cur.fetchone()

    return {
        "alerts":       alerts,
        "active_workorders": active_wo,
        "monthly_inspections": monthly_insp,
        "avg_ai_confidence": avg_conf or 0,
    }

@router.get("/activity")
async def get_activity(limit: int = 20, db=Depends(get_db), _user=Depends(get_current_user)):
    """
    最新活动日志（仪表盘右下角活动流）
    """
    cur = await db.execute(
        """SELECT al.*, u.name as user_name
           FROM activity_logs al
           LEFT JOIN users u ON al.user_id = u.id
           ORDER BY al.created_at DESC LIMIT ?""",
        (limit,)
    )
    rows = await cur.fetchall()
    return [dict(r) for r in rows]

@router.get("/alerts")
async def get_alerts(db=Depends(get_db), _user=Depends(get_current_user)):
    """
    仪表盘顶部告警横幅数据
    """
    cur = await db.execute(
        """SELECT d.*, i.code as inspection_code, b.name as building_name
           FROM defects d
           JOIN inspections i ON d.inspection_id = i.id
           JOIN buildings b ON i.building_id = b.id
           WHERE d.status = '待复核' AND d.severity = '高'
           ORDER BY d.confidence DESC LIMIT 5"""
    )
    rows = await cur.fetchall()
    return [dict(r) for r in rows]

@router.get("/recent-tasks")
async def get_recent_tasks(limit: int = 10, db=Depends(get_db), _user=Depends(get_current_user)):
    """
    仪表盘任务列表（最近缺陷）
    """
    cur = await db.execute(
        """SELECT d.id, d.type, d.severity, d.location, d.confidence, d.status,
                  b.name as building_name, i.code as inspection_code, i.date
           FROM defects d
           JOIN inspections i ON d.inspection_id = i.id
           JOIN buildings b ON i.building_id = b.id
           ORDER BY d.created_at DESC LIMIT ?""",
        (limit,)
    )
    rows = await cur.fetchall()
    return [dict(r) for r in rows]
