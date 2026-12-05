use sqlx::{SqlitePool, sqlite::SqlitePoolOptions};
use chrono::Utc;
use anyhow::Result;
use serde::{Deserialize, Serialize};

/// Database manager
#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    /// Create new database connection
    pub async fn new(db_path: &str) -> Result<Self> {
        // Ensure parent directory exists
        if let Some(parent) = std::path::Path::new(db_path).parent() {
            std::fs::create_dir_all(parent)?;
        }

        let connection_string = format!("sqlite://{}?mode=rwc", db_path);

        // Create pool
        let pool = SqlitePoolOptions::new()
            .max_connections(10)
            .connect(&connection_string)
            .await?;

        // Enable WAL mode
        sqlx::query("PRAGMA journal_mode = WAL")
            .execute(&pool)
            .await?;

        // Run migrations
        Self::run_migrations(&pool).await?;

        Ok(Self { pool })
    }

    /// Run database migrations
    async fn run_migrations(pool: &SqlitePool) -> Result<()> {
        // Create frames table
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS frames (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                app_name TEXT,
                window_name TEXT,
                focused BOOLEAN NOT NULL DEFAULT 0
            )
            "#,
        )
        .execute(pool)
        .await?;

        // Reason: no `ocr_text` table any more (plans/07). Databases created
        // before Dec 2026 still have an empty one that nothing reads.

        // Per-frame window context metadata
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS frame_context (
                frame_id INTEGER PRIMARY KEY,
                focused_app TEXT,
                focused_title TEXT,
                visible_windows_json TEXT NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (frame_id) REFERENCES frames(id)
            )
            "#,
        )
        .execute(pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_frame_context_frame_id
            ON frame_context(frame_id)
            "#,
        )
        .execute(pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_frames_timestamp
            ON frames(timestamp)
            "#,
        )
        .execute(pool)
        .await?;

        // UIA accessibility tree snapshots
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS uia_trees (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                window_name TEXT,
                app_name TEXT,
                tree_json TEXT NOT NULL
            )
            "#,
        )
        .execute(pool)
        .await?;

        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_uia_trees_timestamp
            ON uia_trees(timestamp)
            "#,
        )
        .execute(pool)
        .await?;

        Ok(())
    }

    /// Insert a frame
    pub async fn insert_frame(
        &self,
        app_name: &str,
        window_name: &str,
        focused: bool,
    ) -> Result<i64> {
        let timestamp = Utc::now();

        let result = sqlx::query(
            "INSERT INTO frames (timestamp, app_name, window_name, focused) VALUES (?, ?, ?, ?)",
        )
        .bind(timestamp)
        .bind(app_name)
        .bind(window_name)
        .bind(focused)
        .execute(&self.pool)
        .await?;

        Ok(result.last_insert_rowid())
    }

    /// Insert context metadata for a frame
    pub async fn insert_frame_context(
        &self,
        frame_id: i64,
        focused_app: Option<&str>,
        focused_title: Option<&str>,
        visible_windows_json: &str,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO frame_context (frame_id, focused_app, focused_title, visible_windows_json) \
             VALUES (?, ?, ?, ?) \
             ON CONFLICT(frame_id) DO UPDATE SET \
                 focused_app = excluded.focused_app, \
                 focused_title = excluded.focused_title, \
                 visible_windows_json = excluded.visible_windows_json",
        )
        .bind(frame_id)
        .bind(focused_app)
        .bind(focused_title)
        .bind(visible_windows_json)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Insert UIA accessibility tree snapshot
    pub async fn insert_uia_tree(
        &self,
        window_name: Option<&str>,
        app_name: Option<&str>,
        tree_json: &str,
    ) -> Result<i64> {
        let timestamp = Utc::now();

        let result = sqlx::query(
            "INSERT INTO uia_trees (timestamp, window_name, app_name, tree_json) VALUES (?, ?, ?, ?)",
        )
        .bind(timestamp)
        .bind(window_name)
        .bind(app_name)
        .bind(tree_json)
        .execute(&self.pool)
        .await?;

        Ok(result.last_insert_rowid())
    }

    /// Get recent frames for debugging
    pub async fn get_recent_frames(&self, limit: i64) -> Result<Vec<FrameRecord>> {
        let results = sqlx::query_as::<_, FrameRecord>(
            "SELECT id, timestamp, app_name, window_name, focused FROM frames ORDER BY timestamp DESC LIMIT ?"
        )
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;

        Ok(results)
    }
}

#[derive(sqlx::FromRow)]
pub struct FrameRecord {
    pub id: i64,
    pub timestamp: chrono::DateTime<Utc>,
    pub app_name: Option<String>,
    pub window_name: Option<String>,
    pub focused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisibleWindowContext {
    pub app_name: String,
    pub title: String,
    pub z: i32,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
