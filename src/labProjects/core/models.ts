/*
 * What the models of a project's conversation are called in the app: the one
 * that wrote a reply, and the one that wrote the report. Both come from what
 * each assistant turn records about itself, not from the project's current
 * pick — a project from before there was a pick may have fallen back to
 * another model.
 */

import type {Turn} from './types';

/** What the model that wrote an assistant turn is called: the server's label, or (an older server) its bare model name. */
export function modelNameOf(turn: Turn): string | undefined {
  return turn.modelLabel ?? (turn.model ? turn.model.slice(turn.model.indexOf('/') + 1) : undefined);
}

/**
 * The line under a reply that another model wrote because the project's
 * first gave up: who did not answer, why (the last one's reason, cut short),
 * and who did. Null for a reply the first model wrote. English until the
 * i18n pass (CLAUDE.md).
 */
export function fallbackNote(turns: Turn[]): string | null {
  const turn = turns.find(t => t.role === 'assistant' && (t.fallbacks?.length ?? 0) > 0);
  if (!turn) {
    return null;
  }
  const failed = turn.fallbacks ?? [];
  const names = failed.map(f => f.label ?? f.model.slice(f.model.indexOf('/') + 1)).join(', ');
  const why = failed[failed.length - 1]?.error.slice(0, 120);
  return `${names} did not answer${why ? ` (${why})` : ''}; ${modelNameOf(turn) ?? 'another model'} answered instead.`;
}

/**
 * What the model that wrote the project's report is called: the one whose
 * reply made the write_report call the report came from. Each call replaces
 * the report, so it is the last one; a call the server refused (an empty
 * report) wrote nothing. Null when the conversation holds no such call.
 */
export function reportModelName(turns: Turn[]): string | null {
  const refused = new Set(turns.filter(t => t.role === 'tool' && t.ok === false).map(t => t.callId));
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (t.role === 'assistant' && t.toolCalls?.some(c => c.name === 'write_report' && !refused.has(c.id))) {
      return modelNameOf(t) ?? null;
    }
  }
  return null;
}
