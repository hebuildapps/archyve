-- One row per finished stage of an Analyze attempt. Holds no URL, title, user or key.
CREATE TABLE IF NOT EXISTS public.analyze_outcomes (
    attempt_id UUID NOT NULL,
    stage TEXT NOT NULL CHECK (stage IN ('lookup', 'generate')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    source TEXT NOT NULL,
    outcome TEXT NOT NULL,
    reason TEXT,
    latency_ms INTEGER NOT NULL,
    release TEXT,
    PRIMARY KEY (attempt_id, stage)
);
CREATE INDEX IF NOT EXISTS analyze_outcomes_created_idx ON public.analyze_outcomes(created_at);
-- No policies: only the server's service role can read or write it.
ALTER TABLE public.analyze_outcomes ENABLE ROW LEVEL SECURITY;

-- One final outcome per attempt. A lookup that reached the checkpoint but was never generated
-- (no login, no AI key, or the visitor left) counts as 'awaiting_generation'.
CREATE OR REPLACE VIEW public.analyze_attempts WITH (security_invoker = true) AS
SELECT DISTINCT ON (attempt_id)
    attempt_id, created_at, source, reason, release,
    CASE WHEN stage = 'lookup' AND outcome = 'checkpoint' THEN 'awaiting_generation' ELSE outcome END AS outcome
FROM public.analyze_outcomes
ORDER BY attempt_id, (stage = 'generate') DESC;
