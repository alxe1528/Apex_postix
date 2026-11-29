-- 0003：px_media 补 updated_at（治理操作审计时间戳：上传完成/软删/孤儿标记）。
ALTER TABLE px_media ADD COLUMN updated_at TEXT;
