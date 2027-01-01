-- Closes the analytics table to everyone but the server, which uses the service key.
-- Without this, anyone holding the public key could read, add or delete its rows.
ALTER TABLE public.analytics ENABLE ROW LEVEL SECURITY;
