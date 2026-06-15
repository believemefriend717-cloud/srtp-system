"""
数据库初始化 - SQLite (aiosqlite)
生产环境可替换为 PostgreSQL (asyncpg)
"""
import aiosqlite
import os

DB_PATH = os.getenv("DB_PATH", "srtp.db")

async def get_db():
    """依赖注入：获取数据库连接"""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        yield db

async def init_db():
    """初始化数据库表结构并插入示例数据"""
    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript(DDL)
        cur = await db.execute("SELECT COUNT(*) FROM users")
        (count,) = await cur.fetchone()
        if count == 0:
            await db.executescript(SEED)
        await db.commit()

DDL = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT    UNIQUE NOT NULL,
    password    TEXT    NOT NULL,
    name        TEXT    NOT NULL,
    role        TEXT    NOT NULL,
    avatar_url  TEXT,
    created_at  TEXT    DEFAULT (datetime('now')),
    is_active   INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS buildings (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    code        TEXT    UNIQUE NOT NULL,
    name        TEXT    NOT NULL,
    type        TEXT,
    floors      INTEGER,
    lat         REAL,
    lon         REAL,
    status      TEXT    DEFAULT '正常'
);

CREATE TABLE IF NOT EXISTS inspections (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    code        TEXT    UNIQUE NOT NULL,
    building_id INTEGER REFERENCES buildings(id),
    inspector_id INTEGER REFERENCES users(id),
    date        TEXT    NOT NULL,
    status      TEXT    DEFAULT '进行中',
    risk_level  TEXT,
    ai_confidence REAL,
    notes       TEXT,
    created_at  TEXT    DEFAULT (datetime('now')),
    updated_at  TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS defects (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    inspection_id   INTEGER REFERENCES inspections(id) ON DELETE CASCADE,
    type            TEXT    NOT NULL,
    severity        TEXT    NOT NULL,
    location        TEXT,
    confidence      REAL,
    image_url       TEXT,
    bbox_x          REAL,
    bbox_y          REAL,
    bbox_w          REAL,
    bbox_h          REAL,
    ai_label        TEXT,
    expert_verdict  TEXT,
    expert_id       INTEGER REFERENCES users(id),
    status          TEXT    DEFAULT '待复核',
    created_at      TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS risks (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    building_id     INTEGER REFERENCES buildings(id),
    defect_id       INTEGER REFERENCES defects(id),
    probability     INTEGER,
    severity_score  INTEGER,
    risk_level      TEXT,
    recommendation  TEXT,
    deadline        TEXT,
    created_at      TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workorders (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    code            TEXT    UNIQUE NOT NULL,
    defect_id       INTEGER REFERENCES defects(id),
    type            TEXT    NOT NULL,
    assignee_id     INTEGER REFERENCES users(id),
    status          TEXT    DEFAULT '待处理',
    priority        TEXT    DEFAULT '中',
    progress        INTEGER DEFAULT 0,
    deadline        TEXT,
    notes           TEXT,
    created_at      TEXT    DEFAULT (datetime('now')),
    updated_at      TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workorder_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    workorder_id    INTEGER REFERENCES workorders(id) ON DELETE CASCADE,
    user_id         INTEGER REFERENCES users(id),
    action          TEXT    NOT NULL,
    note            TEXT,
    created_at      TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER REFERENCES users(id),
    type        TEXT    NOT NULL,
    title       TEXT    NOT NULL,
    body        TEXT,
    is_read     INTEGER DEFAULT 0,
    action_url  TEXT,
    created_at  TEXT    DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER REFERENCES users(id),
    action      TEXT    NOT NULL,
    target_type TEXT,
    target_id   INTEGER,
    detail      TEXT,
    tag         TEXT,
    created_at  TEXT    DEFAULT (datetime('now'))
);
"""

SEED = """
INSERT INTO users (username, password, name, role) VALUES
  ('admin',     '$2b$12$XZ0yxvPMiTZQ8rbwNYXYd.oir4ZKsfnpLpGEj4X/zkaHfCsxKN82y', '王工', '结构工程师'),
  ('inspector', '$2b$12$oEues66REI0ZgMMJHW0arOoKgDWF2bbXk1JTyCU8Vpm2/uKH2cErq', '李工', '巡检员'),
  ('manager',   '$2b$12$zKAn0FhvQGBhNqN6F0TiUOup9gDzCgj9AkpJ9.7cBGBYXQ38krz0G', '张管', '项目经理');

INSERT INTO buildings (code, name, type, floors, status) VALUES
  ('A', 'A栋办公楼',   '办公楼',   12, '正常'),
  ('B', 'B栋住宅楼',   '住宅楼',   18, '警告'),
  ('C', 'C栋综合体',   '综合体',   22, '正常'),
  ('D', 'D栋历史建筑', '历史建筑',  4, '维修中');

INSERT INTO inspections (code, building_id, inspector_id, date, status, risk_level, ai_confidence) VALUES
  ('INS-2025-0248', 2, 2, '2025-06-14', '进行中', '极高', 94),
  ('INS-2025-0247', 3, 2, '2025-06-13', '待复核', '中',   87),
  ('INS-2025-0246', 1, 2, '2025-06-12', '已完成', '低',   76),
  ('INS-2025-0245', 4, 2, '2025-06-11', '已归档', '高',   91),
  ('INS-2025-0244', 2, 2, '2025-06-11', '已归档', '高',   88),
  ('INS-2025-0243', 3, 2, '2025-06-10', '待复核', '中',   84),
  ('INS-2025-0242', 4, 2, '2025-06-10', '已归档', '高',   82),
  ('INS-2025-0241', 1, 2, '2025-06-09', '已归档', '低',   68),
  ('INS-2025-0240', 2, 2, '2025-06-09', '已完成', '极高', 93),
  ('INS-2025-0239', 3, 2, '2025-06-08', '已归档', '低',   71),
  ('INS-2025-0238', 4, 2, '2025-06-07', '已完成', '中',   79);

INSERT INTO defects (inspection_id, type, severity, location, confidence, status) VALUES
  (1, '混凝土剥落', '高', 'B栋东立面8F', 94, '待复核'),
  (1, '渗水痕迹',   '高', 'B栋地下室',   89, '待复核'),
  (1, '裂缝',       '中', 'B栋北面3F',   82, '待复核'),
  (2, '裂缝',       '中', 'C栋西墙5F',   87, '待复核'),
  (2, '钢筋外露',   '高', 'C栋顶层',     91, '待复核'),
  (3, '表面磨损',   '低', 'A栋南面2F',   76, '已确认');

INSERT INTO workorders (code, defect_id, type, assignee_id, status, priority, progress, deadline) VALUES
  ('WO-2025-0089', 1, '混凝土剥落修复', 2, '进行中', '紧急', 65, '2025-06-20'),
  ('WO-2025-0088', 2, '防水处理',       2, '待处理', '高',   0,  '2025-06-25'),
  ('WO-2025-0087', 4, '裂缝注胶',       2, '待复核', '中',   90, '2025-06-15'),
  ('WO-2025-0086', 5, '钢筋防锈处理',   2, '进行中', '高',   40, '2025-06-22'),
  ('WO-2025-0085', 6, '表面修复',       2, '已完成', '低',   100,'2025-06-10');

INSERT INTO notifications (user_id, type, title, body, is_read) VALUES
  (NULL, 'alert',  'B栋发现极高风险缺陷', 'AI 检测到混凝土大面积剥落，置信度 94%，建议立即处置', 0),
  (NULL, 'ai',     'Qwen 模型完成批量分析', '本次共分析 12 张图像，识别缺陷 7 处', 0),
  (NULL, 'system', '系统维护通知', '今晚 23:00-01:00 系统维护，请提前保存工作', 0),
  (NULL, 'alert',  'D栋历史建筑需专家复核', '3 处裂缝已超出 AI 置信度阈值，需人工确认', 1);
"""
