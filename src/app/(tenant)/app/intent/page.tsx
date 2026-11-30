/**
 * Intent box, proof of concept (BCPRO-159).
 *
 * Not the feature and not in the nav: a development page that shows the numbers
 * the real intent box will hide. Type something, and see what Jev makes of it:
 * a probability per intent, per area and per field, and how long it took.
 */

import { notFound } from 'next/navigation';
import { Callout, PageHeader } from '@/components/ui';
import { NotAllowed } from '@/components/layout/not-allowed';
import { INTENT_THRESHOLDS, POC_INTENTS, buildQuestions } from '@/domain/intents';
import { jevConfig } from '@/integrations/intent/jev';
import { langfuseConfig } from '@/integrations/intent/langfuse';
import { activeTenant, can, getSession } from '@/lib/session';
import { IntentProbe } from './probe';

export const dynamic = 'force-dynamic';

export default async function IntentPoc() {
  if (process.env.NODE_ENV === 'production') notFound();

  const session = await getSession();
  if (activeTenant(session) === null) return null;
  if (!can(session, 'members.read')) {
    return <NotAllowed title="Intent box, proof of concept" role={session.user.role} what="use the intent box" />;
  }

  const config = jevConfig();
  const questionCount = Object.keys(buildQuestions(POC_INTENTS)).length;

  return (
    <>
      <PageHeader
        title="Intent box, proof of concept"
        subtitle={`${POC_INTENTS.length} intents, ${questionCount} questions per pause in typing. Development only.`}
      />
      {config === null ? (
        <Callout tone="warn" title="No TypeSafe key">
          Set <code className="font-mono text-xs">TYPESAFE_API_KEY</code> in the environment and restart the dev
          server. Nothing is sent until then.
        </Callout>
      ) : (
        <IntentProbe model={config.model} thresholds={INTENT_THRESHOLDS} logged={langfuseConfig() !== null} />
      )}
    </>
  );
}
