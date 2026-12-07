/*
 * What the models of a project's conversation are called in the app: the one
 * that wrote a reply, and the one that wrote the report. Both come from what
 * each assistant turn records about itself, not from the project's current
 * pick — a project from before there was a pick may have fallen back to
 * another model.
 */

import {say, type Turn, type Wording} from './types';

/** fallbackNote's words, by the app's i18n key (Wording in types.ts). */
export const MODELS_EN = {
  lab_fallback_note: '{names} did not answer; {model} answered instead.',
  lab_fallback_note_why: '{names} did not answer ({why}); {model} answered instead.',
  lab_fallback_another_model: 'another model',
} as const;

export type ModelsKey = keyof typeof MODELS_EN;

/** What the model that wrote an assistant turn is called: the server's label, or (an older server) its bare model name. */
export function modelNameOf(turn: Turn): string | undefined {
  return turn.modelLabel ?? (turn.model ? turn.model.slice(turn.model.indexOf('/') + 1) : undefined);
}

/**
 * The line under a reply that another model wrote because the project's
 * first gave up: who did not answer, why (the last one's reason, cut short),
 * and who did. Null for a reply the first model wrote.
 */
export function fallbackNote(turns: Turn[], tr?: Wording<ModelsKey>): string | null {
  const turn = turns.find(t => t.role === 'assistant' && (t.fallbacks?.length ?? 0) > 0);
  if (!turn) {
    return null;
  }
  const failed = turn.fallbacks ?? [];
  const names = failed.map(f => f.label ?? f.model.slice(f.model.indexOf('/') + 1)).join(', ');
  const why = failed[failed.length - 1]?.error.slice(0, 120);
  const model = modelNameOf(turn) ?? say(MODELS_EN, 'lab_fallback_another_model', tr);
  return why
    ? say(MODELS_EN, 'lab_fallback_note_why', tr, {names, why, model})
    : say(MODELS_EN, 'lab_fallback_note', tr, {names, model});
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
