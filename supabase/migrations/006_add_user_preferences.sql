-- Migration 006: save view preferences (filters, sort, columns, Today/To-dos
-- toggles) to the user's account, so they follow them across browsers.
-- Safe to run more than once.

-- 1. One row per user holding a JSON object of preferences
CREATE TABLE IF NOT EXISTS user_preferences (
    user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    prefs JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own preferences" ON user_preferences;
CREATE POLICY "Users can view their own preferences"
    ON user_preferences FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own preferences" ON user_preferences;
CREATE POLICY "Users can insert their own preferences"
    ON user_preferences FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own preferences" ON user_preferences;
CREATE POLICY "Users can update their own preferences"
    ON user_preferences FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- 2. Merge changed keys into the saved object (other keys are kept, so two
--    open tabs changing different settings don't overwrite each other).
--    Runs as the caller, so Row Level Security still applies. Only accepts a
--    JSON object under 64 KB.
CREATE OR REPLACE FUNCTION merge_user_preferences(p_patch JSONB)
RETURNS VOID AS $$
    INSERT INTO user_preferences (user_id, prefs, updated_at)
    SELECT auth.uid(), p_patch, now()
    WHERE auth.uid() IS NOT NULL
      AND jsonb_typeof(p_patch) = 'object'
      AND octet_length(p_patch::text) < 65536
    ON CONFLICT (user_id) DO UPDATE
    SET prefs = user_preferences.prefs || EXCLUDED.prefs,
        updated_at = now();
$$ LANGUAGE sql SECURITY INVOKER;

GRANT EXECUTE ON FUNCTION merge_user_preferences(JSONB) TO authenticated;
