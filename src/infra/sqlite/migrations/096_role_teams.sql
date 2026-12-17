-- Teams belong to the profile. Their revisions never change an approved run.
CREATE TABLE role_teams (
  team_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK(revision > 0),
  name_key TEXT UNIQUE,
  deleted_at TEXT,
  CHECK ((deleted_at IS NULL) = (name_key IS NOT NULL))
);
;
CREATE TABLE role_team_versions (
  seq INTEGER PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES role_teams(team_id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  definition TEXT NOT NULL CHECK(json_valid(definition)),
  definition_hash TEXT NOT NULL CHECK(length(definition_hash)=64),
  request_id TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('manual','assistant','assisted_edit')),
  operation TEXT NOT NULL CHECK(operation IN ('create','update','remove')),
  created_at TEXT NOT NULL,
  UNIQUE(team_id,revision)
);
;
-- Only current membership blocks a role removal. Version rows retain their own snapshots.
CREATE TABLE role_team_members (
  team_id TEXT NOT NULL REFERENCES role_teams(team_id),
  role_id TEXT NOT NULL REFERENCES fixed_roles(role_id),
  PRIMARY KEY(team_id,role_id)
);
;
CREATE INDEX role_team_members_by_role ON role_team_members(role_id);
