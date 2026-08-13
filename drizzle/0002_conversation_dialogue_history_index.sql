DROP INDEX IF EXISTS idx_conversation_events_dialogue_history;

CREATE INDEX idx_conversation_events_dialogue_history
  ON conversation_events (tenant_id, conversation_id, created_at DESC, id DESC)
  WHERE (type = 'message_received' AND length(btrim(coalesce(payload->>'message', ''))) > 0)
     OR (type = 'reply_sent' AND length(btrim(coalesce(payload->>'reply', ''))) > 0);
