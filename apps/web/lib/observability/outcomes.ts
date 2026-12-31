import { after } from 'next/server';
import { storeOutcome } from '@/lib/db/supabase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AnalyzeOutcome {
  attempt_id: string;
  stage: 'lookup' | 'generate';
  source: string;
  outcome: 'cache_hit' | 'checkpoint' | 'generated' | 'metadata_only' | 'error' | 'abandoned';
  reason: string | null;
  latency_ms: number;
  release: string | null;
}

/** Records how one stage of an attempt ended. Only the first outcome counts. */
export function trackOutcome(req: Request, stage: AnalyzeOutcome['stage'], source: string) {
  const startedAt = Date.now();
  const attemptId = req.headers.get('x-attempt-id') ?? '';
  let resolve!: (outcome: AnalyzeOutcome) => void;
  const finished = new Promise<AnalyzeOutcome>((done) => { resolve = done; });
  const save = async () => {
    const outcome = await finished;
    console.log('[OUTCOME]', JSON.stringify(outcome));
    await storeOutcome(outcome);
  };
  try {
    after(save);
  } catch {
    void save(); // Outside a Next.js request, such as in tests
  }

  const finish = (outcome: AnalyzeOutcome['outcome'], reason: string | null = null) => resolve({
    attempt_id: UUID.test(attemptId) ? attemptId.toLowerCase() : crypto.randomUUID(),
    stage, source, outcome, reason,
    latency_ms: Date.now() - startedAt,
    release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  });

  return {
    abandoned: () => finish('abandoned'),
    /** Call with every stream update. Updates that do not end the stage are ignored. */
    update(status: string, data?: { reason?: string }) {
      if (status === 'completed') finish(stage === 'lookup' ? 'cache_hit' : 'generated');
      if (status === 'checkpoint' || status === 'metadata_only' || status === 'error') finish(status, data?.reason);
    },
  };
}
