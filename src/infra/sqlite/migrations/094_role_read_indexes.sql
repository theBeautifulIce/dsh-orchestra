ALTER TABLE fixed_roles ADD COLUMN thumbnail TEXT;
CREATE INDEX IF NOT EXISTS fixed_role_history ON fixed_role_contributions(role_id,node_run_id,attempt);
CREATE INDEX IF NOT EXISTS role_human_reviews ON node_run_events(created_at DESC,id,node_run_id) WHERE type='approval.role_human';
