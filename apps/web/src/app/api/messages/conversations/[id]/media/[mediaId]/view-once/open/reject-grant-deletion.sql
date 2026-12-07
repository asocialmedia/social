CREATE FUNCTION test_reject_view_once_grant_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'fixture: view-once grant deletion unavailable';
END;
$$;

CREATE TRIGGER test_reject_view_once_grant_delete
BEFORE DELETE ON message_view_once_grants
FOR EACH ROW EXECUTE FUNCTION test_reject_view_once_grant_delete();
