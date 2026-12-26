import { CapacitorHttp } from '@capacitor/core';
import { native,reader } from './native';
import {openDB} from 'idb';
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
export const defaults={source:'',instruction:'',temperature:'',effort:'',order:'',stream:false,memory:false,characters:false,requireTest:false};
export type Options=typeof defaults;
export function context(text:string,notes?:Notes){
  const lower=text.toLowerCase();
  const matches = (name: string) => !!name && lower.includes(name.toLowerCase());
  const terms = notes?.glossary.filter(t => matches(t.original)).map(t => `${t.original}: ${t.translation}`) ?? [];
  const names = notes?.characters.filter(c => matches(c.name)).map(c => `${c.name}: ${c.translatedName}, ${c.gender}, ${c.pronouns}`) ?? [];
  return [...terms,...names].join('\n');
}
export function promptFor(target:string,text:string,notes?:Notes,options=defaults){
  return `Translate the following novel chapter${options.source?' from '+options.source:''} into ${target}. Retain paragraph breaks. Return only the complete translation.\nTerminology and characters:\n${context(text,notes)}\n\nChapter:\n${text}`;
}
export function payload(provider:Provider,model:string,prompt:string,o=defaults,stream=false){
  const temperature=o.temperature===''?{}:{temperature:Number(o.temperature)};
  if(provider==='Gemini') return {contents:[{parts:[{text:prompt}]}],...(o.instruction&&{systemInstruction:{parts:[{text:o.instruction}]}}),generationConfig:temperature};
  const messages=[{role:'user',content:prompt}];
  if(o.instruction) messages.unshift({role:'system',content:o.instruction});
  return {model,messages,...temperature,...(stream&&{stream}),...(o.effort&&(provider==='OpenRouter'?{reasoning:{effort:o.effort}}:{reasoning_effort:o.effort})),
    ...(provider==='OpenRouter'&&o.order.trim()&&{provider:{order:o.order.split(',').map(s=>s.trim()).filter(Boolean)}})};
}
export async function models(provider:Provider,key:string,base:string){
  const gemini=provider==='Gemini';
  const url=provider==='OpenAI-compatible'?compatibleEndpoint(base):providers[provider].url;
  if(!url||!key) throw Error('Check endpoint and key.');
  const res=await CapacitorHttp.get({url:gemini?url.slice(0,-1):url.replace(/chat\/completions$/,'models'),headers:gemini?{'x-goog-api-key':key}:{Authorization:`Bearer ${key}`},disableRedirects:true,connectTimeout:15000,readTimeout:30000});
  const rows=gemini?res.data?.models:res.data?.data;
  if(res.status!==200||!Array.isArray(rows)) throw Error('Provider did not return a model list. Enter the model ID manually.');
  return rows.map(r=>String(r.id??r.name??'').replace(/^models\//,'')).filter(Boolean).sort() as string[];
}
export async function memoryId(book:string,provider:string,model:string,prompt:string,options:Options){
  const data=JSON.stringify([book,provider,model,prompt,options.instruction,options.temperature,options.effort,options.order]);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
  return book+':'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function memory(){
  return openDB('translation-cache',1,{upgrade(db){db.createObjectStore('texts');}});
}
export async function translate(provider: Provider, key: string, model: string, target: string, text: string, notes?: Notes, base = '') {
  return complete(provider,key,model,promptFor(target,text,notes),base);
}
export async function complete(provider: Provider, key: string, model: string, prompt: string, base = '',o=defaults,delta?:(s:string)=>void):Promise<string> {
  const url = provider === 'OpenAI-compatible' ? compatibleEndpoint(base) : providers[provider].url;
  if (!url || !model || !key) throw Error('Check the HTTPS endpoint, model and API key.');
  const gemini = provider === 'Gemini';
  const stream=!!delta && o.stream && native;
  const dest=url+(gemini?`${encodeURIComponent(model)}:${stream?'streamGenerateContent?alt=sse':'generateContent'}`:'');
  const body=payload(provider,model,prompt,o,stream);
  if(native){
    const sub=stream?await reader.addListener('delta',e=>delta?.(e.text)):undefined;
    try{return (await reader.generate({url:dest,key,gemini,body,stream})).text;}
    finally{await sub?.remove();}
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (gemini) headers['x-goog-api-key'] = key;
  else headers.Authorization = `Bearer ${key}`;
  const result = await CapacitorHttp.post({
    url: dest,
    headers, readTimeout: 180000, connectTimeout: 15000, disableRedirects: true,
    data: body,
  });
  if (result.status !== 200) throw Error(`${provider} returned ${result.status}. Check your key, model and quota.`);
  const answer = gemini ? result.data?.candidates?.[0] : result.data?.choices?.[0];
  if (gemini ? answer?.finishReason !== 'STOP' : answer?.finish_reason !== 'stop') throw Error('Incomplete response. Translation was not saved.');
  const translation = gemini ? answer.content.parts.map((p: { text: string; thought?: boolean }) => p.thought ? '' : p.text).join('') : answer.message.content;
  if (typeof translation !== 'string' || !translation.trim()) throw Error('Empty translation.');
  return translation;
}
