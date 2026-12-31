-- 008: Lists - safe editing by several people, Recently deleted, sections
--
-- Run this once in Supabase Dashboard -> SQL Editor, after 007. It is safe to
-- re-run, and the previous version of the app keeps working with it.
--
-- How changes from two people are combined:
--   Tick / untick:    the latest tap wins, by the time it was made. A tap saved
--                     late (no signal) never replaces a newer one.
--   Editing text:     if both changed the same item, both versions are kept.
--   Edit vs delete:   the edit wins; the item comes back with the new text.
--   Same item twice:  adding something already on the list ticks it instead.
-- Every function can safely be called again with the same values, because the
-- app repeats a call when it can't tell whether the first one arrived.

-- 1. New columns ------------------------------------------------------------

ALTER TABLE list_items ADD COLUMN IF NOT EXISTS is_heading BOOLEAN NOT NULL DEFAULT false;
-- When the tick and the text were last changed, by the time it was done
ALTER TABLE list_items ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE list_items ADD COLUMN IF NOT EXISTS text_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- 2. Recently deleted -------------------------------------------------------
--    Filled by triggers, so nothing can be deleted without a copy being kept.

CREATE TABLE IF NOT EXISTS deleted_list_items (
    id UUID PRIMARY KEY,
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    checked BOOLEAN NOT NULL,
    is_heading BOOLEAN NOT NULL,
    sort_order DOUBLE PRECISION NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deleted_lists (
    id UUID PRIMARY KEY,
    owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    owner_email TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    items JSONB NOT NULL,
    members JSONB NOT NULL,
    item_count INTEGER NOT NULL,
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deleted_list_items_list_id ON deleted_list_items(list_id);
CREATE INDEX IF NOT EXISTS idx_deleted_list_items_deleted_at ON deleted_list_items(deleted_at);
CREATE INDEX IF NOT EXISTS idx_deleted_lists_owner_id ON deleted_lists(owner_id);

ALTER TABLE deleted_list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE deleted_lists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON deleted_list_items, deleted_lists FROM anon, authenticated;
GRANT SELECT ON deleted_list_items, deleted_lists TO authenticated;

DROP POLICY IF EXISTS "See deleted items of own and shared lists" ON deleted_list_items;
CREATE POLICY "See deleted items of own and shared lists" ON deleted_list_items FOR SELECT TO authenticated
    USING (deleted_at > now() - interval '30 days' AND (is_list_owner(list_id) OR is_list_member(list_id)));

DROP POLICY IF EXISTS "Owner sees deleted lists" ON deleted_lists;
CREATE POLICY "Owner sees deleted lists" ON deleted_lists FOR SELECT TO authenticated
    USING (deleted_at > now() - interval '30 days' AND owner_id = auth.uid());

CREATE OR REPLACE FUNCTION keep_deleted_list_item()
RETURNS TRIGGER AS $$
BEGIN
    -- The whole list is being deleted: keep_deleted_list() already saved it
    IF NOT EXISTS (SELECT 1 FROM public.lists WHERE id = OLD.list_id) THEN
        RETURN NULL;
    END IF;
    DELETE FROM public.deleted_list_items WHERE deleted_at < now() - interval '30 days';
    INSERT INTO public.deleted_list_items (id, list_id, text, checked, is_heading, sort_order, created_at)
    VALUES (OLD.id, OLD.list_id, OLD.text, OLD.checked, OLD.is_heading, OLD.sort_order, OLD.created_at)
    ON CONFLICT (id) DO UPDATE SET
        text = EXCLUDED.text, checked = EXCLUDED.checked, sort_order = EXCLUDED.sort_order, deleted_at = now();
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

DROP TRIGGER IF EXISTS keep_deleted_list_item ON list_items;
CREATE TRIGGER keep_deleted_list_item AFTER DELETE ON list_items
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_list_item();

CREATE OR REPLACE FUNCTION keep_deleted_list()
RETURNS TRIGGER AS $$
BEGIN
    -- The owner's account is being deleted: keep nothing
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.owner_id) THEN
        RETURN OLD;
    END IF;
    DELETE FROM public.deleted_lists WHERE deleted_at < now() - interval '30 days';
    INSERT INTO public.deleted_lists (id, owner_id, owner_email, name, created_at, items, members, item_count)
    SELECT OLD.id, OLD.owner_id, OLD.owner_email, OLD.name, OLD.created_at,
        coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM public.list_items i WHERE i.list_id = OLD.id), '[]'),
        coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM public.list_members m WHERE m.list_id = OLD.id), '[]'),
        (SELECT count(*) FROM public.list_items i WHERE i.list_id = OLD.id AND NOT i.is_heading)
    ON CONFLICT (id) DO NOTHING;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

DROP TRIGGER IF EXISTS keep_deleted_list ON lists;
CREATE TRIGGER keep_deleted_list BEFORE DELETE ON lists
    FOR EACH ROW EXECUTE FUNCTION keep_deleted_list();

-- 3. Change times for direct updates (the previous version of the app) -------

CREATE OR REPLACE FUNCTION set_list_item_times()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.checked IS DISTINCT FROM OLD.checked AND NEW.checked_at = OLD.checked_at THEN
        NEW.checked_at := now();
    END IF;
    IF NEW.text IS DISTINCT FROM OLD.text AND NEW.text_at = OLD.text_at THEN
        NEW.text_at := now();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

DROP TRIGGER IF EXISTS set_list_item_times ON list_items;
CREATE TRIGGER set_list_item_times BEFORE UPDATE ON list_items
    FOR EACH ROW EXECUTE FUNCTION set_list_item_times();

-- 4. Changes from the app ---------------------------------------------------
--    p_age_ms is how long ago the change was made on the person's device, so a
--    wrong clock on a phone doesn't matter. Changes within 15 seconds of each
--    other count as simultaneous: the one that arrives last wins.
--
--    SECURITY DEFINER because they also use deleted_list_items. Each one checks
--    can_use_list() for every row it touches.

CREATE OR REPLACE FUNCTION can_use_list(p_list_id UUID)
RETURNS BOOLEAN AS $$
    SELECT public.is_list_owner(p_list_id) OR public.is_list_member(p_list_id);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE FUNCTION list_change_time(p_age_ms DOUBLE PRECISION)
RETURNS TIMESTAMPTZ AS $$
    SELECT now() - make_interval(secs => least(greatest(coalesce(p_age_ms, 0), 0), 31536000000) / 1000);
$$ LANGUAGE sql STABLE SET search_path = '';

-- Adds items ([{id, text, checked, is_heading, sort_order}]). Returns the ones
-- that were already on the list as {new id: existing id}.
CREATE OR REPLACE FUNCTION add_list_items(p_list_id UUID, p_items JSONB, p_age_ms DOUBLE PRECISION DEFAULT 0)
RETURNS JSONB AS $$
DECLARE
    v_at TIMESTAMPTZ := public.list_change_time(p_age_ms);
    v_item RECORD;
    v_existing UUID;
    v_merged JSONB := '{}';
BEGIN
    IF NOT public.can_use_list(p_list_id) THEN
        RAISE EXCEPTION 'list_no_access';
    END IF;
    -- One add at a time per list, so two people can't add the same item twice
    PERFORM pg_advisory_xact_lock(hashtextextended(p_list_id::text, 0));

    FOR v_item IN
        SELECT * FROM jsonb_to_recordset(p_items)
            AS x(id UUID, text TEXT, checked BOOLEAN, is_heading BOOLEAN, sort_order DOUBLE PRECISION)
    LOOP
        -- Already saved by an earlier try (and maybe deleted since)
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.list_items WHERE id = v_item.id)
            OR EXISTS (SELECT 1 FROM public.deleted_list_items WHERE id = v_item.id);

        v_existing := NULL;
        IF NOT coalesce(v_item.is_heading, false) THEN
            SELECT i.id INTO v_existing FROM public.list_items i
            WHERE i.list_id = p_list_id AND NOT i.is_heading AND lower(btrim(i.text)) = lower(btrim(v_item.text))
            ORDER BY i.created_at LIMIT 1;
        END IF;

        IF v_existing IS NOT NULL THEN
            UPDATE public.list_items
            SET checked = true, checked_at = greatest(v_at, checked_at + interval '1 microsecond')
            WHERE id = v_existing AND v_at >= checked_at - interval '15 seconds';
            v_merged := v_merged || jsonb_build_object(v_item.id::text, v_existing);
        ELSE
            INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, checked_at, text_at)
            VALUES (v_item.id, p_list_id, btrim(v_item.text),
                coalesce(v_item.checked, true) AND NOT coalesce(v_item.is_heading, false),
                coalesce(v_item.is_heading, false), coalesce(v_item.sort_order, 0), v_at, v_at);
        END IF;
    END LOOP;
    RETURN v_merged;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE FUNCTION set_list_items_checked(p_ids UUID[], p_checked BOOLEAN, p_age_ms DOUBLE PRECISION DEFAULT 0)
RETURNS VOID AS $$
DECLARE
    v_at TIMESTAMPTZ := public.list_change_time(p_age_ms);
BEGIN
    UPDATE public.list_items
    SET checked = p_checked, checked_at = greatest(v_at, checked_at + interval '1 microsecond')
    WHERE id = ANY(p_ids) AND NOT is_heading
        AND v_at >= checked_at - interval '15 seconds'
        AND public.can_use_list(list_id);

    -- Ticked after someone else deleted it: it is still needed, so bring it back
    IF p_checked THEN
        WITH back AS (
            DELETE FROM public.deleted_list_items
            WHERE id = ANY(p_ids) AND NOT is_heading AND deleted_at < v_at AND public.can_use_list(list_id)
            RETURNING *
        )
        INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, created_at, checked_at, text_at)
        SELECT id, list_id, text, true, false, sort_order, created_at, v_at, v_at FROM back
        ON CONFLICT (id) DO NOTHING;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- p_base is the text the person started from. Returns 'saved', 'restored' (it
-- had been deleted), 'kept_both' (someone else changed the text too; this
-- version is saved as a separate item p_copy_id) or 'gone'.
CREATE OR REPLACE FUNCTION edit_list_item(
    p_id UUID, p_text TEXT, p_base TEXT, p_copy_id UUID, p_age_ms DOUBLE PRECISION DEFAULT 0
)
RETURNS TEXT AS $$
DECLARE
    v_at TIMESTAMPTZ := public.list_change_time(p_age_ms);
    v_item public.list_items;
    v_deleted public.deleted_list_items;
    v_other DOUBLE PRECISION;
BEGIN
    -- Twice, in case it is deleted or restored at this very moment
    FOR n IN 1..2 LOOP
        SELECT * INTO v_item FROM public.list_items
        WHERE id = p_id AND public.can_use_list(list_id) FOR UPDATE;
        IF FOUND THEN
            IF v_item.text = p_text THEN
                RETURN 'saved';
            END IF;
            IF v_item.text = p_base THEN
                UPDATE public.list_items
                SET text = p_text, text_at = greatest(v_at, text_at + interval '1 microsecond') WHERE id = p_id;
                RETURN 'saved';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM public.deleted_list_items WHERE id = p_copy_id) THEN
                -- Next to the other version. A section title goes before it, so
                -- the items below stay in their section.
                IF v_item.is_heading THEN
                    SELECT max(sort_order) INTO v_other FROM public.list_items
                    WHERE list_id = v_item.list_id AND sort_order < v_item.sort_order;
                    v_other := coalesce(v_other, v_item.sort_order - 2);
                ELSE
                    SELECT min(sort_order) INTO v_other FROM public.list_items
                    WHERE list_id = v_item.list_id AND sort_order > v_item.sort_order;
                    v_other := coalesce(v_other, v_item.sort_order + 2);
                END IF;
                INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, checked_at, text_at)
                VALUES (p_copy_id, v_item.list_id, p_text, v_item.checked, v_item.is_heading,
                    (v_item.sort_order + v_other) / 2, v_item.checked_at, v_at)
                ON CONFLICT (id) DO NOTHING;
            END IF;
            RETURN 'kept_both';
        END IF;

        DELETE FROM public.deleted_list_items
        WHERE id = p_id AND public.can_use_list(list_id) RETURNING * INTO v_deleted;
        IF FOUND THEN
            INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, created_at, checked_at, text_at)
            VALUES (v_deleted.id, v_deleted.list_id, p_text, v_deleted.checked, v_deleted.is_heading,
                v_deleted.sort_order, v_deleted.created_at, v_at, v_at);
            RETURN 'restored';
        END IF;
    END LOOP;
    RETURN 'gone';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Returns 'deleted', or 'kept' when someone changed the item after this delete
-- was made (only possible when it is saved late).
CREATE OR REPLACE FUNCTION delete_list_item(p_id UUID, p_age_ms DOUBLE PRECISION DEFAULT 0)
RETURNS TEXT AS $$
DECLARE
    v_at TIMESTAMPTZ := public.list_change_time(p_age_ms);
BEGIN
    DELETE FROM public.list_items
    WHERE id = p_id AND public.can_use_list(list_id)
        AND v_at >= greatest(checked_at, text_at) - interval '15 seconds';
    IF FOUND THEN
        UPDATE public.deleted_list_items SET deleted_at = v_at WHERE id = p_id;
        RETURN 'deleted';
    END IF;
    IF EXISTS (SELECT 1 FROM public.list_items WHERE id = p_id AND public.can_use_list(list_id)) THEN
        RETURN 'kept';
    END IF;
    RETURN 'deleted';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Undo, and Restore in Recently deleted. Returns 'restored', 'merged' (the same
-- item was added again meanwhile) or 'gone'.
CREATE OR REPLACE FUNCTION restore_list_item(p_id UUID, p_age_ms DOUBLE PRECISION DEFAULT 0)
RETURNS TEXT AS $$
DECLARE
    v_at TIMESTAMPTZ := public.list_change_time(p_age_ms);
    v_deleted public.deleted_list_items;
    v_existing UUID;
BEGIN
    SELECT * INTO v_deleted FROM public.deleted_list_items WHERE id = p_id AND public.can_use_list(list_id);
    IF FOUND THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(v_deleted.list_id::text, 0));
        DELETE FROM public.deleted_list_items WHERE id = p_id RETURNING * INTO v_deleted;
    END IF;
    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.list_items WHERE id = p_id AND public.can_use_list(list_id)) THEN
            RETURN 'restored';
        END IF;
        RETURN 'gone';
    END IF;

    IF NOT v_deleted.is_heading THEN
        SELECT i.id INTO v_existing FROM public.list_items i
        WHERE i.list_id = v_deleted.list_id AND NOT i.is_heading
            AND lower(btrim(i.text)) = lower(btrim(v_deleted.text)) LIMIT 1;
        IF v_existing IS NOT NULL THEN
            IF v_deleted.checked THEN
                UPDATE public.list_items SET checked = true WHERE id = v_existing AND NOT checked;
            END IF;
            RETURN 'merged';
        END IF;
    END IF;
    INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, created_at, checked_at, text_at)
    VALUES (v_deleted.id, v_deleted.list_id, v_deleted.text, v_deleted.checked, v_deleted.is_heading,
        v_deleted.sort_order, v_deleted.created_at, v_at, v_at)
    ON CONFLICT (id) DO NOTHING;
    RETURN 'restored';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Brings a deleted list back with its items and the people it was shared with.
CREATE OR REPLACE FUNCTION restore_list(p_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    v_list public.deleted_lists;
BEGIN
    DELETE FROM public.deleted_lists
    WHERE id = p_id AND owner_id = auth.uid() AND deleted_at > now() - interval '30 days'
    RETURNING * INTO v_list;
    IF NOT FOUND THEN
        RETURN EXISTS (SELECT 1 FROM public.lists WHERE id = p_id AND owner_id = auth.uid());
    END IF;
    INSERT INTO public.lists (id, owner_id, owner_email, name, created_at)
    VALUES (v_list.id, v_list.owner_id, v_list.owner_email, v_list.name, v_list.created_at);
    INSERT INTO public.list_items (id, list_id, text, checked, is_heading, sort_order, created_at, checked_at, text_at)
    SELECT x.id, v_list.id, x.text, x.checked, x.is_heading, x.sort_order, x.created_at, x.checked_at, x.text_at
    FROM jsonb_to_recordset(v_list.items) AS x(id UUID, text TEXT, checked BOOLEAN, is_heading BOOLEAN,
        sort_order DOUBLE PRECISION, created_at TIMESTAMPTZ, checked_at TIMESTAMPTZ, text_at TIMESTAMPTZ);
    INSERT INTO public.list_members (list_id, user_id, email, created_at)
    SELECT v_list.id, x.user_id, x.email, x.created_at
    FROM jsonb_to_recordset(v_list.members) AS x(user_id UUID, email TEXT, created_at TIMESTAMPTZ)
    WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id = x.user_id);
    RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- 5. Who may call what ------------------------------------------------------

REVOKE EXECUTE ON FUNCTION keep_deleted_list_item(), keep_deleted_list(), set_list_item_times()
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION can_use_list(UUID), list_change_time(DOUBLE PRECISION),
    add_list_items(UUID, JSONB, DOUBLE PRECISION), set_list_items_checked(UUID[], BOOLEAN, DOUBLE PRECISION),
    edit_list_item(UUID, TEXT, TEXT, UUID, DOUBLE PRECISION), delete_list_item(UUID, DOUBLE PRECISION),
    restore_list_item(UUID, DOUBLE PRECISION), restore_list(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION can_use_list(UUID), list_change_time(DOUBLE PRECISION),
    add_list_items(UUID, JSONB, DOUBLE PRECISION), set_list_items_checked(UUID[], BOOLEAN, DOUBLE PRECISION),
    edit_list_item(UUID, TEXT, TEXT, UUID, DOUBLE PRECISION), delete_list_item(UUID, DOUBLE PRECISION),
    restore_list_item(UUID, DOUBLE PRECISION), restore_list(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
