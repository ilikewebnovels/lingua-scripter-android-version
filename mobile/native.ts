import { Capacitor, registerPlugin } from '@capacitor/core';
import type { BatchResult } from './library';
export const native = Capacitor.getPlatform() === 'android';
export const reader = registerPlugin<{
  vault(options: { provider: string; key?: string }): Promise<{ key: string }>;
  start(options: { provider: string; endpoint?: string; model: string; rows: object[] }): Promise<void>;
  print(options:{html:string;title:string}):Promise<void>;
  generate(options:{url:string;gemini:boolean;key:string;body:object;stream:boolean}):Promise<{text:string}>;
  stop():Promise<void>;
  addListener(event:'delta', listener:(data:{text:string})=>void):Promise<import('@capacitor/core').PluginListenerHandle>;
  status(options: { stop?: boolean; ack?: string }): Promise<{ message: string; running: boolean; result?: BatchResult }>;
  exchange(options: { pair: string; data: object }): Promise<{ id: string; revision: string; book?: string }>;
}>('Reader');
