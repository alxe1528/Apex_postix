-- 0002：发布目标按平台参数。Reddit 需要 subreddit；后续平台特殊参数也存这里（json 对象）。
ALTER TABLE px_post_targets ADD COLUMN options TEXT;
