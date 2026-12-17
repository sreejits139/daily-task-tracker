-- 004: To-dos
-- Adds a lightweight "to-do" kind of task (no project/priority needed), used by the
-- Today and To-dos pages. Project tasks keep kind = 'task' and are unaffected.
--
-- Run this once in Supabase Dashboard -> SQL Editor. It is safe to re-run.

-- 1. New column: what kind of item this row is
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'task';

DO $$
BEGIN
    ALTER TABLE tasks ADD CONSTRAINT tasks_kind_check CHECK (kind IN ('task', 'todo'));
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_tasks_user_id_kind ON tasks(user_id, kind);

-- 2. Return `kind` from the list function.
--    The return type changes, so the function must be dropped and recreated.
--    Also only returns rows for the signed-in user (the old version trusted p_user_id).
DROP FUNCTION IF EXISTS get_tasks_with_last_comment(UUID);

CREATE FUNCTION get_tasks_with_last_comment(p_user_id UUID)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    project_id UUID,
    title TEXT,
    description TEXT,
    status task_status,
    priority task_priority,
    due_date TIMESTAMPTZ,
    reminder_date TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ,
    kind TEXT,
    last_comment_id UUID,
    last_comment_content TEXT,
    last_comment_created_at TIMESTAMPTZ
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        t.id,
        t.user_id,
        t.project_id,
        t.title,
        t.description,
        t.status,
        t.priority,
        t.due_date,
        t.reminder_date,
        t.completed_at,
        t.created_at,
        t.updated_at,
        t.kind,
        lc.id,
        lc.content,
        lc.created_at
    FROM tasks t
    LEFT JOIN LATERAL (
        SELECT ta.id, ta.content, ta.created_at
        FROM task_activities ta
        WHERE ta.task_id = t.id
        AND ta.activity_type = 'comment'
        ORDER BY ta.created_at DESC
        LIMIT 1
    ) lc ON true
    WHERE t.user_id = p_user_id
      AND p_user_id = auth.uid()
    ORDER BY t.created_at DESC;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION get_tasks_with_last_comment(UUID) TO authenticated;

-- 3. Move existing "Daily Activities" project tasks over to to-dos.
--    Status, due dates and comments are kept. The (now empty) project itself is
--    left in place - delete it from "Manage Projects" when you're happy.
UPDATE tasks
SET kind = 'todo', project_id = NULL
WHERE project_id IN (
    SELECT id FROM projects WHERE lower(trim(name)) = 'daily activities'
);
