-- 005: Manual ordering ("My order" on the Today page)
-- Adds a sort_order column so items can be arranged by drag and drop, and a
-- small function that saves a whole reorder in one call.
--
-- Run this once in Supabase Dashboard -> SQL Editor. It is safe to re-run.
-- Existing items keep sort_order = NULL, which simply means "not arranged yet"
-- (they show at the top in My order, newest first).

-- 1. New column
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS sort_order DOUBLE PRECISION;

-- 2. Return sort_order from the list function (return type changes -> drop + recreate)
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
    sort_order DOUBLE PRECISION,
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
        t.sort_order,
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

-- 3. Save several positions at once. Runs as the caller, so Row Level Security
--    still applies, and it only touches the signed-in user's own rows.
CREATE OR REPLACE FUNCTION set_task_sort_orders(p_ids UUID[], p_orders DOUBLE PRECISION[])
RETURNS VOID AS $$
    UPDATE tasks t
    SET sort_order = u.ord
    FROM unnest(p_ids, p_orders) AS u(id, ord)
    WHERE t.id = u.id
      AND t.user_id = auth.uid();
$$ LANGUAGE sql SECURITY INVOKER;

GRANT EXECUTE ON FUNCTION set_task_sort_orders(UUID[], DOUBLE PRECISION[]) TO authenticated;
