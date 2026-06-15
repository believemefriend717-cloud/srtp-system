"""
认证模块 - JWT Bearer Token
"""
from fastapi import APIRouter, HTTPException, Depends, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel
import jwt
import bcrypt
import secrets
from datetime import datetime, timezone, timedelta
import os

from database import get_db

router = APIRouter()
security = HTTPBearer()

SECRET_KEY = os.getenv("JWT_SECRET", "")
if not SECRET_KEY:
    raise RuntimeError("JWT_SECRET 环境变量未设置，请先配置后再启动。示例: set JWT_SECRET=your-secret-key")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 120  # 2小时（生产环境建议 15-60 分钟 + 刷新令牌）
MAX_LOGIN_ATTEMPTS = 5  # 连续失败上限
LOGIN_LOCKOUT_MINUTES = 15  # 锁定时间

# 内存中的登录失败计数器（生产环境应使用 Redis）
_login_attempts: dict = {}

class LoginRequest(BaseModel):
    username: str
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict

def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    to_encode["exp"] = expire
    to_encode["jti"] = secrets.token_hex(16)
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)

def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    try:
        payload = jwt.decode(credentials.credentials, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("type") != "access":
            raise HTTPException(status_code=401, detail="无效的 Token 类型")
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token 已过期")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="无效的 Token")

@router.post("/login", response_model=TokenResponse)
async def login(req: LoginRequest, db=Depends(get_db)):
    """用户登录，返回 JWT Token。含暴力破解防护。"""
    # 暴力破解防护：检查锁定状态
    now = datetime.now(timezone.utc)
    attempt_key = req.username
    if attempt_key in _login_attempts:
        last_time, count = _login_attempts[attempt_key]
        if count >= MAX_LOGIN_ATTEMPTS:
            lockout_until = last_time + timedelta(minutes=LOGIN_LOCKOUT_MINUTES)
            if now < lockout_until:
                remaining = int((lockout_until - now).total_seconds())
                raise HTTPException(
                    status_code=429,
                    detail=f"登录尝试次数过多，请 {remaining} 秒后再试",
                )

    # 从数据库查询用户
    cur = await db.execute("SELECT * FROM users WHERE username=? AND is_active=1", (req.username,))
    row = await cur.fetchone()
    if not row:
        _login_attempts[attempt_key] = (now, _login_attempts.get(attempt_key, (now, 0))[1] + 1)
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    user_data = dict(row)

    # bcrypt 密码验证
    if not bcrypt.checkpw(req.password.encode("utf-8"), user_data["password"].encode("utf-8")):
        _login_attempts[attempt_key] = (now, _login_attempts.get(attempt_key, (now, 0))[1] + 1)
        raise HTTPException(status_code=401, detail="用户名或密码错误")

    # 登录成功，清空失败计数
    _login_attempts.pop(attempt_key, None)

    payload = {
        "sub": user_data["username"],
        "name": user_data["name"],
        "role": user_data["role"],
        "user_id": user_data["id"],
        "type": "access",
    }
    token = create_access_token(payload)
    return TokenResponse(
        access_token=token,
        user={"username": user_data["username"], "name": user_data["name"], "role": user_data["role"]},
    )

@router.get("/me")
async def me(user=Depends(get_current_user)):
    """获取当前用户信息"""
    return {"username": user.get("sub"), "name": user.get("name"), "role": user.get("role")}

@router.post("/logout")
async def logout():
    """登出（客户端删除 Token 即可，此接口可做审计日志）"""
    return {"message": "已安全退出"}
