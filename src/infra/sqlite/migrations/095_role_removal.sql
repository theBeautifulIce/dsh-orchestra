-- A removed role stays addressable by approved work and historical receipts.
ALTER TABLE fixed_roles ADD COLUMN deleted_at TEXT;
