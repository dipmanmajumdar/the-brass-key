-- FR 1.28: audit records are immutable. Any UPDATE or DELETE on audit_logs is rejected by the database itself.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_logs_no_update ON audit_logs;
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
--> statement-breakpoint
-- A guest can never hold two active stays in the same room, and a room cannot hold two active stays.
CREATE UNIQUE INDEX IF NOT EXISTS stays_active_room_uq ON stays (room_id) WHERE status = 'ACTIVE';
