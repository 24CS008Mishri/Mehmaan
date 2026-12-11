-- Ownership transfer rewrites the old owner's implicit ACL. Grant the PAL
-- connection explicit execution from the final function owner.
DO $$
DECLARE
    pal_role text := current_user;
BEGIN
    SET LOCAL ROLE mehmaan_core_append;
    EXECUTE format('GRANT EXECUTE ON FUNCTION mehmaan_core.append_pal_event(text,text,uuid,text,text,uuid,text,jsonb) TO %I',pal_role);
    RESET ROLE;
END;
$$;
