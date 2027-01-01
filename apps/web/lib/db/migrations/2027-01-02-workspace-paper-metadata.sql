-- Apply after 2027-01-02-my-papers.sql.
-- Let the workspace join read paper metadata for the signed-in reader's own list.
BEGIN;

DROP POLICY IF EXISTS "Readers can read metadata for their opened papers" ON public.papers;
CREATE POLICY "Readers can read metadata for their opened papers"
    ON public.papers
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.opened_papers
            WHERE opened_papers.user_id = (SELECT auth.uid())
              AND opened_papers.paper_url = papers.url
        )
    );

COMMIT;
