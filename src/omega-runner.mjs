import {
  ChatCompletionsCompatibleProvider,
  EchoModelProvider,
  OmegaRuntime,
  ProviderRegistry,
  SkillRegistry,
  ToolRegistry,
} from '@future-agi/omega-core';
import agentSpec from '../omega.agent.json' with { type: 'json' };
import { createNightQaTools } from './omega-tools.mjs';

async function main() {
  const targetRepo = process.env.TARGET_REPO;
  if (!targetRepo) throw new Error('TARGET_REPO is required');

  const providers = new ProviderRegistry();
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (geminiKey) {
    providers.register(
      new ChatCompletionsCompatibleProvider({
        id: 'gemini-3.5-flash-lite',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: geminiKey,
        model: 'gemini-3.5-flash-lite',
      }),
    );
  } else {
    providers.register(new EchoModelProvider());
  }

  const tools = new ToolRegistry();
  for (const t of createNightQaTools(targetRepo)) {
    tools.register(t);
  }

  const skills = new SkillRegistry();
  const runtime = new OmegaRuntime({ providers, tools, skills });

  const maxFiles = Number(process.env.MAX_FILES || 1);
  const maxRetries = Number(process.env.MAX_RETRIES || 2);

  const spec = {
    ...agentSpec,
    model: geminiKey ? 'gemini-3.5-flash-lite' : 'echo',
  };

  console.log('[Omega] Starting Night QA Crew via OmegaRuntime...');
  const result = await runtime.run(spec, {
    input: `Run Night QA Crew on ${targetRepo}. Step 1: call scout_sonarqube. Step 2: process up to ${maxFiles} file(s) using writer_tirion -> skeptic_trust_gate (retry writer_tirion up to ${maxRetries} times with survivingMutantsPrompt if mutation score < threshold) -> gatekeeper_pr. Step 3: call reporter_morning and summarize the Morning Report.`,
    sessionId: `night-qa-${Date.now()}`,
    userId: 'night-qa-operator',
    workspaceId: 'night-qa-crew',
  });

  console.log('\n[Omega] Run complete:\n', result.content);
}

main().catch((err) => {
  console.error('[Omega] Fatal:', err);
  process.exit(1);
});
