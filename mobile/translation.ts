import { CapacitorHttp } from '@capacitor/core';
import type { Notes } from '../utils/bookSync';

export const providers = {
  Gemini: { model: 'gemini-2.5-flash', url: 'https://generativelanguage.googleapis.com/v1beta/models/' },
  DeepSeek: { model: 'deepseek-chat', url: 'https://api.deepseek.com/chat/completions' },
  OpenRouter: { model: 'openai/gpt-4o-mini', url: 'https://openrouter.ai/api/v1/chat/completions' },
  OpenAI: { model: 'gpt-4o-mini', url: 'https://api.openai.com/v1/chat/completions' },
  'OpenAI-compatible': { model: '', url: '' },
};
export function compatibleEndpoint(input: string): string {
  const value = input.trim();
  if (!/^https:\/\/[^/]/i.test(value) || /[?#\\\s]/.test(value)) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    const base = url.pathname.replace(/\/+$/, '') || '/v1';
    return url.origin + (base.endsWith('/chat/completions') ? base : base + '/chat/completions');
  } catch { return ''; }
}
export type Provider = keyof typeof providers;
export function promptFor(target: string, text: string, notes?: Notes) {
  const matches = (name: string) => !!name && text.includes(name);
  const terms = notes?.glossary.filter(t => matches(t.original)).map(t => `${t.original}: ${t.translation}`) ?? [];
  const names = notes?.characters.filter(c => matches(c.name)).map(c => `${c.name}: ${c.translatedName}, ${c.gender}, ${c.pronouns}`) ?? [];
  return `Translate the following novel chapter into ${target}. Retain paragraph breaks. Return only the complete translation.\nTerminology and characters:\n${[...terms, ...names].join('\n')}\n\nChapter:\n${text}`;
}
export async function translate(provider: Provider, key: string, model: string, target: string, text: string, notes?: Notes, base = '') {
  return complete(provider,key,model,promptFor(target,text,notes),base);
}
export async function complete(provider: Provider, key: string, model: string, prompt: string, base = '') {
  const url = provider === 'OpenAI-compatible' ? compatibleEndpoint(base) : providers[provider].url;
  if (!url || !model || !key) throw Error('Check the HTTPS endpoint, model and API key.');
  const gemini = provider === 'Gemini';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (gemini) headers['x-goog-api-key'] = key;
  else headers.Authorization = `Bearer ${key}`;
  const result = await CapacitorHttp.post({
    url: url + (gemini ? `${encodeURIComponent(model)}:generateContent` : ''),
    headers, readTimeout: 180000, connectTimeout: 15000, disableRedirects: true,
    data: gemini ? { contents: [{ parts: [{ text: prompt }] }] } : { model, messages: [{ role: 'user', content: prompt }] },
  });
  if (result.status !== 200) throw Error(`${provider} returned ${result.status}. Check your key, model and quota.`);
  const answer = gemini ? result.data?.candidates?.[0] : result.data?.choices?.[0];
  if (gemini ? answer?.finishReason !== 'STOP' : answer?.finish_reason !== 'stop') throw Error('Incomplete response. Translation was not saved.');
  const translation = gemini ? answer.content.parts.map((p: { text: string; thought?: boolean }) => p.thought ? '' : p.text).join('') : answer.message.content;
  if (typeof translation !== 'string' || !translation.trim()) throw Error('Empty translation.');
  return translation;
}
