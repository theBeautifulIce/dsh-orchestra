-- Roles live in the profile ledger. Approved plans pin an immutable revision.
CREATE TABLE fixed_roles (
  role_id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>=1),
  art TEXT, art_position INTEGER NOT NULL DEFAULT 50 CHECK(art_position BETWEEN 0 AND 100),
  framing TEXT CHECK(framing IS NULL OR json_valid(framing)), art_revision INTEGER NOT NULL DEFAULT 0
);
;
CREATE TABLE fixed_role_versions (
  role_id TEXT NOT NULL REFERENCES fixed_roles(role_id), version INTEGER NOT NULL,
  definition TEXT NOT NULL CHECK(json_valid(definition)), digest TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY(role_id,version)
);
;
CREATE TRIGGER fixed_role_version_no_replace BEFORE INSERT ON fixed_role_versions
WHEN EXISTS(SELECT 1 FROM fixed_role_versions WHERE role_id=NEW.role_id AND version=NEW.version)
BEGIN SELECT RAISE(ABORT,'retained role revision'); END;
;
CREATE TRIGGER fixed_role_version_immutable BEFORE UPDATE ON fixed_role_versions
BEGIN SELECT RAISE(ABORT,'immutable role revision'); END;
;
CREATE TRIGGER fixed_role_version_retained BEFORE DELETE ON fixed_role_versions
BEGIN SELECT RAISE(ABORT,'retained role revision'); END;
;
CREATE TABLE fixed_role_proposals (
  proposal_id TEXT PRIMARY KEY, role_id TEXT, base_version INTEGER NOT NULL, project TEXT,
  source_scope TEXT NOT NULL REFERENCES local_execution_sources(source_scope),
  task_id TEXT NOT NULL REFERENCES tasks(task_id), evidence_key TEXT NOT NULL, changes TEXT NOT NULL CHECK(json_valid(changes)), created_at TEXT NOT NULL
);
;
CREATE INDEX fixed_role_proposal_role ON fixed_role_proposals(role_id,created_at);
;
CREATE TABLE fixed_role_contributions (
  node_run_id TEXT NOT NULL REFERENCES node_runs(node_run_id), attempt INTEGER NOT NULL,
  role_id TEXT NOT NULL, role_version INTEGER NOT NULL, receipt_id TEXT NOT NULL,
  PRIMARY KEY(node_run_id,attempt), FOREIGN KEY(role_id,role_version) REFERENCES fixed_role_versions(role_id,version)
);
;
CREATE INDEX fixed_role_contributions_role ON fixed_role_contributions(role_id,node_run_id);
;
CREATE TABLE fixed_role_waits(node_run_id TEXT PRIMARY KEY REFERENCES node_runs(node_run_id),attempt INTEGER NOT NULL, reason TEXT NOT NULL, changed_at TEXT NOT NULL);
