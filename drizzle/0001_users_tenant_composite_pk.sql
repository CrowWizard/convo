BEGIN;

LOCK TABLE users, conversations, conversation_events, flow_results IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM users
    GROUP BY tenant_id, id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'users contains duplicate (tenant_id, id) values';
  END IF;
END $$;

ALTER TABLE conversation_events DROP CONSTRAINT IF EXISTS conversation_events_user_id_fkey;
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_user_id_fkey;
ALTER TABLE flow_results DROP CONSTRAINT IF EXISTS flow_results_user_id_fkey;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_pkey;

ALTER TABLE users ADD CONSTRAINT users_pkey PRIMARY KEY (tenant_id, id);

INSERT INTO users (tenant_id, id, profile)
SELECT referenced.tenant_id, referenced.user_id, '{}'::jsonb
FROM (
  SELECT tenant_id, user_id FROM conversations
  UNION
  SELECT tenant_id, user_id FROM conversation_events
  UNION
  SELECT tenant_id, user_id FROM flow_results
) AS referenced
LEFT JOIN users
  ON users.tenant_id = referenced.tenant_id
  AND users.id = referenced.user_id
WHERE users.id IS NULL
ON CONFLICT (tenant_id, id) DO NOTHING;

ALTER TABLE conversations
  ADD CONSTRAINT conversations_user_id_fkey
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE conversation_events
  ADD CONSTRAINT conversation_events_user_id_fkey
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);
ALTER TABLE flow_results
  ADD CONSTRAINT flow_results_user_id_fkey
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id);

COMMIT;
