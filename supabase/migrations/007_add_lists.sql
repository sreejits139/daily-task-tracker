-- 007: Shared lists (Costco, House, School...)
-- Simple checkbox lists, separate from tasks and to-dos. The owner can share a
-- list by creating an invite link for an email address.
--
-- Run this once in Supabase Dashboard -> SQL Editor. It is safe to re-run.
--
-- Who can do what (enforced here, not just in the app):
--   Owner:          everything, including rename, delete and sharing
--   Shared person:  add / edit / tick / delete items, and leave the list

-- 1. Tables -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lists (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    -- Shown to shared people as "Shared by ..."
    owner_email TEXT NOT NULL DEFAULT coalesce(auth.jwt() ->> 'email', ''),
    name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS list_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    text TEXT NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 500),
    -- Ticked = still needed. New items always start ticked.
    checked BOOLEAN NOT NULL DEFAULT true,
    sort_order DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS list_members (
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (list_id, user_id)
);

-- Pending invites. Deleted once accepted, so each link works once.
CREATE TABLE IF NOT EXISTS list_invites (
    token UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    email TEXT NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%_@_%'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '5 minutes',
    UNIQUE (list_id, email)
);
-- Also applies the expiry time if the table was created by an earlier run
ALTER TABLE list_invites ALTER COLUMN expires_at SET DEFAULT now() + interval '5 minutes';

CREATE INDEX IF NOT EXISTS idx_lists_owner_id ON lists(owner_id);
CREATE INDEX IF NOT EXISTS idx_list_items_list_id ON list_items(list_id);
CREATE INDEX IF NOT EXISTS idx_list_members_user_id ON list_members(user_id);

-- 2. Access checks ----------------------------------------------------------
--    SECURITY DEFINER so the policies on lists and list_members can look at
--    each other's table without looping. They only answer for the caller.

CREATE OR REPLACE FUNCTION is_list_owner(p_list_id UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.lists WHERE id = p_list_id AND owner_id = auth.uid()
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

CREATE OR REPLACE FUNCTION is_list_member(p_list_id UUID)
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.list_members WHERE list_id = p_list_id AND user_id = auth.uid()
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- 3. Row Level Security -----------------------------------------------------

ALTER TABLE lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE list_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE list_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE list_invites ENABLE ROW LEVEL SECURITY;

-- Column limits: an update can never move a list to another owner, or an item
-- to another list. Memberships are only created by accept_list_invite().
REVOKE ALL ON lists, list_items, list_members, list_invites FROM anon, authenticated;
GRANT SELECT, DELETE ON lists, list_items, list_members, list_invites TO authenticated;
GRANT INSERT (id, name) ON lists TO authenticated;
GRANT UPDATE (name) ON lists TO authenticated;
GRANT INSERT (id, list_id, text, checked, sort_order) ON list_items TO authenticated;
GRANT UPDATE (text, checked, sort_order) ON list_items TO authenticated;
GRANT INSERT (list_id, email) ON list_invites TO authenticated;

DROP POLICY IF EXISTS "View own and shared lists" ON lists;
CREATE POLICY "View own and shared lists" ON lists FOR SELECT TO authenticated
    USING (owner_id = auth.uid() OR is_list_member(id));

DROP POLICY IF EXISTS "Create own lists" ON lists;
CREATE POLICY "Create own lists" ON lists FOR INSERT TO authenticated
    WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owner renames list" ON lists;
CREATE POLICY "Owner renames list" ON lists FOR UPDATE TO authenticated
    USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owner deletes list" ON lists;
CREATE POLICY "Owner deletes list" ON lists FOR DELETE TO authenticated
    USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owner and members manage items" ON list_items;
CREATE POLICY "Owner and members manage items" ON list_items FOR ALL TO authenticated
    USING (is_list_owner(list_id) OR is_list_member(list_id))
    WITH CHECK (is_list_owner(list_id) OR is_list_member(list_id));

DROP POLICY IF EXISTS "See who shares a list" ON list_members;
CREATE POLICY "See who shares a list" ON list_members FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR is_list_owner(list_id));

DROP POLICY IF EXISTS "Owner removes people, members leave" ON list_members;
CREATE POLICY "Owner removes people, members leave" ON list_members FOR DELETE TO authenticated
    USING (user_id = auth.uid() OR is_list_owner(list_id));

DROP POLICY IF EXISTS "Owner manages invites" ON list_invites;
CREATE POLICY "Owner manages invites" ON list_invites FOR ALL TO authenticated
    USING (is_list_owner(list_id)) WITH CHECK (is_list_owner(list_id));

-- 4. Accept an invite -------------------------------------------------------
--    Needs both the secret link and the invited email address, because this
--    project doesn't verify emails at signup. Returns the list id.

CREATE OR REPLACE FUNCTION accept_list_invite(p_token UUID)
RETURNS UUID AS $$
DECLARE
    v_invite public.list_invites;
    v_email TEXT;
BEGIN
    SELECT lower(email) INTO v_email FROM auth.users WHERE id = auth.uid();
    IF v_email IS NULL THEN
        RAISE EXCEPTION 'not_signed_in';
    END IF;

    SELECT * INTO v_invite FROM public.list_invites WHERE token = p_token FOR UPDATE;
    IF NOT FOUND OR v_invite.expires_at < now() THEN
        RAISE EXCEPTION 'invite_invalid';
    END IF;
    IF v_invite.email <> v_email THEN
        RAISE EXCEPTION 'invite_wrong_email';
    END IF;

    INSERT INTO public.list_members (list_id, user_id, email)
    VALUES (v_invite.list_id, auth.uid(), v_email)
    ON CONFLICT DO NOTHING;
    DELETE FROM public.list_invites WHERE token = p_token;
    RETURN v_invite.list_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- 5. Save a drag-and-drop reorder in one call (Row Level Security applies) ---

CREATE OR REPLACE FUNCTION set_list_item_orders(p_ids UUID[], p_orders DOUBLE PRECISION[])
RETURNS VOID AS $$
    UPDATE public.list_items i
    SET sort_order = u.ord
    FROM unnest(p_ids, p_orders) AS u(id, ord)
    WHERE i.id = u.id;
$$ LANGUAGE sql SECURITY INVOKER SET search_path = '';

REVOKE EXECUTE ON FUNCTION is_list_owner(UUID), is_list_member(UUID),
    accept_list_invite(UUID), set_list_item_orders(UUID[], DOUBLE PRECISION[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_list_owner(UUID), is_list_member(UUID),
    accept_list_invite(UUID), set_list_item_orders(UUID[], DOUBLE PRECISION[]) TO authenticated;

-- 6. Live updates -----------------------------------------------------------

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['lists', 'list_items', 'list_members'] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;

-- Make the new tables visible to the API straight away
NOTIFY pgrst, 'reload schema';
