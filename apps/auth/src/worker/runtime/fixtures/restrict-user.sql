CREATE TABLE test_worker_retained_user (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT
);
