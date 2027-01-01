-- Which papers each signed-in reader has opened, so "Your workspace" shows their own and nobody else's.
CREATE TABLE IF NOT EXISTS public.opened_papers (
    user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    paper_url TEXT NOT NULL REFERENCES public.papers(url) ON UPDATE CASCADE ON DELETE CASCADE,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, paper_url)
);

CREATE INDEX IF NOT EXISTS opened_papers_recent_idx ON public.opened_papers(user_id, opened_at DESC);

ALTER TABLE public.opened_papers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Readers manage only their own list" ON public.opened_papers;
CREATE POLICY "Readers manage only their own list" ON public.opened_papers
    FOR ALL TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.opened_papers TO authenticated;
