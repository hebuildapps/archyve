import type { HistoryPaper } from '@/components/HistoryReportCard';
import { supabaseClient } from './supabaseClient';

/** Adds a saved paper to the signed-in reader's own list. A list that cannot be written never disturbs reading. */
export async function rememberOpenedPaper(paperUrl: string): Promise<void> {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return;
  // A paper that is not saved yet is refused by the database, and added once its assessment is saved.
  await supabaseClient.from('opened_papers')
    .upsert({ user_id: session.user.id, paper_url: paperUrl, opened_at: new Date().toISOString() }, { onConflict: 'user_id,paper_url' });
}

/** The signed-in reader's papers, last opened first. The database returns nobody else's. */
export async function listOpenedPapers(): Promise<HistoryPaper[]> {
  const { data, error } = await supabaseClient.from('opened_papers')
    .select('opened_at, papers(id, title, publisher, publication_year, url, updated_at, abstract, authors, doi, venue, confidence_score, publisher_id)')
    .order('opened_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).flatMap((row: { papers: unknown }) => (row.papers ? [row.papers as HistoryPaper] : []));
}
