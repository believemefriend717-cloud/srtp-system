"""通知模块"""
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from typing import Optional
from database import get_db
from routers.auth import get_current_user

router = APIRouter()

@router.get("")
async def list_notifications(
    unread_only: bool = False,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    cur_user = await db.execute("SELECT id FROM users WHERE username=?", (user["sub"],))
    row = await cur_user.fetchone()
    uid = row["id"] if row else None

    conditions = ["(user_id IS NULL OR user_id=?)"]
    params = [uid]
    if unread_only:
        conditions.append("is_read=0")

    where = "WHERE " + " AND ".join(conditions)
    cur = await db.execute(
        f"SELECT * FROM notifications {where} ORDER BY created_at DESC LIMIT 50",
        params,
    )
    rows = await cur.fetchall()

    # 未读数
    cur2 = await db.execute(
        "SELECT COUNT(*) FROM notifications WHERE (user_id IS NULL OR user_id=?) AND is_read=0",
        (uid,),
    )
    (unread_count,) = await cur2.fetchone()

    return {"unread_count": unread_count, "items": [dict(r) for r in rows]}

@router.patch("/{notif_id}/read")
async def mark_read(notif_id: int, db=Depends(get_db), _user=Depends(get_current_user)):
    await db.execute("UPDATE notifications SET is_read=1 WHERE id=?", (notif_id,))
    await db.commit()
    return {"message": "已标为已读"}

@router.post("/read-all")
async def mark_all_read(db=Depends(get_db), user=Depends(get_current_user)):
    cur_user = await db.execute("SELECT id FROM users WHERE username=?", (user["sub"],))
    row = await cur_user.fetchone()
    uid = row["id"] if row else None
    await db.execute(
        "UPDATE notifications SET is_read=1 WHERE user_id IS NULL OR user_id=?", (uid,)
    )
    await db.commit()
    return {"message": "全部已读"}
