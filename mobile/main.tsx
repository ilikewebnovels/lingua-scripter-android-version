import { useState, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@capacitor/app';
import { BookOpen, Plus, ArrowLeft, ChevronRight, ChevronLeft, Moon, Sun, Languages, Share2, Trash2, Library, Search, ArrowUpRight } from 'lucide-react';
import { list, openChapter, store, remove, snapshot, saveTranslation, type ShelfEntry } from './library';
import { share, readFile } from './transfer';
import { compatibleEndpoint, providers, translate, complete, promptFor, type Provider } from './translation';
import { scanGlossary } from '../utils/autoGlossary';
import { native, reader } from './native';
import { Updates } from './Updates';
import { applyBatch, batchRows, saveNotes } from './library';
import { NotesEditor } from './NotesEditor';
import { synchronize } from './sync';
import './reader.css';

type Page = Awaited<ReturnType<typeof openChapter>>;
function Reader() {
  const [books, setBooks] = useState<ShelfEntry[]>([]);
  const [page, show] = useState<Page>();
  const [busy, setBusy] = useState('');
  const [message, report] = useState('');
  const [search, filter] = useState('');
  const [night, dark] = useState(localStorage.night === 'true');
  const [size, resize] = useState(Number(localStorage.readerSize) || 21);
  const [original, source] = useState(false);
  const [editing, edit] = useState(false);
  const [provider, choose] = useState<Provider>('Gemini');
  const [model, setModel] = useState(providers.Gemini.model);
  const [base, setBase] = useState(localStorage.compatibleBase || '');
  const custom = provider === 'OpenAI-compatible';
  const endpoint = custom ? compatibleEndpoint(base) : undefined;
  const vaultId = custom ? (endpoint ? `${provider}:${endpoint}` : '') : provider;
  function rememberProvider() {
    if (custom && endpoint) {
      localStorage.compatibleBase = base.trim();
      localStorage.compatibleModel = model.trim();
    }
  }
  const [target, language] = useState('English');
  const [key, setKey] = useState('');
  const [autoGlossary, setAutoGlossary] = useState(localStorage.autoGlossary === 'true');
  const [mode, setMode] = useState(localStorage.glossaryMode === 'separate' ? 'separate' : 'same');
  const [gp, setGp] = useState<Provider>(localStorage.glossaryProvider || 'Gemini');
  const [gm, setGm] = useState(localStorage.glossaryModel ?? providers[gp].model);
  const [gb, setGb] = useState(localStorage.glossaryBase || '');
  const [gk, setGk] = useState('');
  const separate = autoGlossary && mode === 'separate';
  const glossaryUrl = gp === 'OpenAI-compatible' ? compatibleEndpoint(gb) : providers[gp].url;
  const glossaryVault = glossaryUrl && `glossary:${gp}:${glossaryUrl}`;
  const [dirty, setDirty] = useState(false);
  const [revision, refreshNotes] = useState(0);
  const scanning = useRef<AbortController>();
  useEffect(() => {
    localStorage.autoGlossary = String(autoGlossary);
    localStorage.glossaryMode = mode;
    localStorage.glossaryProvider = gp;
    localStorage.glossaryModel = gm;
    if (compatibleEndpoint(gb)) localStorage.glossaryBase = gb;
    else localStorage.removeItem('glossaryBase');
  }, [autoGlossary,mode,gp,gm,gb]);
  useEffect(() => {
    let active = true;
    if (native && glossaryVault) reader.vault({provider:glossaryVault}).then(v => {
      if (active) setGk(k=>k || v.key);
    }).catch(e=>report(String(e)));
    return () => { active = false; };
  },[glossaryVault]);
  async function prepare(book: ShelfEntry, texts: string[]) {
    if (!autoGlossary) return book;
    if (dirty) throw Error('Save your glossary and character edits before scanning.');
    const notes = book.notes ?? {glossary:[],characters:[]};
    const controller = new AbortController();
    scanning.current = controller;
    try {
      const additions = await scanGlossary(texts,target.trim(),notes.glossary,notes.characters.map(c=>c.name),
        (prompt,i) => {
          setBusy(`Auto Glossary · Scanning ${i+1} of ${texts.length}`);
          return separate ? complete(gp,gk.trim(),gm.trim(),prompt,gb) : complete(provider,key.trim(),model.trim(),prompt,base);
        },controller.signal);
      if (!additions.length) return book;
      const updated = await saveNotes(book,{...notes,glossary:[...notes.glossary,...additions]});
      show(p=>p && ({...p,current:{...p.current,notes:updated.notes}}));
      refreshNotes(r=>r+1);
      setBooks(await list());
      report(`Auto Glossary saved ${additions.length} new terms.`);
      return updated;
    } finally { scanning.current = undefined; }
  }
  const [count, setCount] = useState(5);
  const [batch, setBatch] = useState({ running: false, message: '' });
  const [code, setCode] = useState('');
  const [pair, connect] = useState('');
  const [checked, setChecked] = useState('');
  const syncing = useRef(false);
  const working = useRef(false);
  const polling = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const swipe = useRef([0, 0]);
  const recent = books[0];
  const { chapter, current, index = 0 } = page ?? {};

  async function run(label: string, work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(label); report('');
    try { await work(); } catch (err) { report(err instanceof Error ? err.message : 'Could not finish. Please retry.'); }
    finally { working.current = false; setBusy(''); }
  }
  useEffect(() => { void run('Opening library', async () => setBooks(await list())); }, []);
  useEffect(() => {
    if (!native) return;
    let active = true;
    if (vaultId) reader.vault({ provider: vaultId }).then(value => { if (active) setKey(k => k || value.key); }).catch(e => report(String(e)));
    return () => { active = false; };
  }, [vaultId]);
  useEffect(() => {
    if (!native) return;
    async function poll() {
      if (polling.current) return;
      polling.current = true;
      try {
        let state = await reader.status({});
        while (state.result) {
          const updated = await applyBatch(state.result);
          if (updated) show(p => p?.chapter.id === updated.id && p.current.id === updated.projectId ? { ...p, chapter: updated } : p);
          else report('A batch result was skipped because the chapter changed or was removed.');
          state = await reader.status({ ack: state.result.id });
        }
        setBatch({ running: state.running, message: state.message });
      } catch (e) { report(String(e)); } finally { polling.current = false; }
    }
    void poll();
    const timer = batch.running ? window.setInterval(poll, 3500) : undefined;
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [batch.running]);
  useEffect(() => {
    if (!pair || page || batch.running) return;
    async function sync() {
      if (syncing.current || document.hidden || working.current) return;
      syncing.current = true;
      try {
        await run('Checking PC', async () => {
          try { await synchronize(pair); setBooks(await list()); setChecked(new Date().toLocaleTimeString()); }
          catch (e) { connect(''); throw e; }
        });
      } finally { syncing.current = false; }
    }
    void sync();
    const timer = window.setInterval(sync, 60000);
    return () => clearInterval(timer);
  }, [pair, !!page, batch.running]);
  function back() {
    if (busy) return;
    report('');
    if (editing) edit(false);
    else if (page) { setDirty(false); show(undefined); window.scrollTo(0, 0); }
    else void App.minimizeApp();
  }
  useEffect(() => {
    const sub = App.addListener('backButton', back);
    return () => { void sub.then(handle => handle.remove()); };
  }, [busy, editing, page]);
  function read(entry: ShelfEntry, position = Math.max(0, entry.contents.findIndex(c => c.id === entry.lastChapterId))) {
    if (!entry.contents[position]) return;
    void run('Opening chapter', async () => {
      const next = await openChapter(entry, position);
      setBooks(prev => [next.current, ...prev.filter(b => b.id !== entry.id)]);
      show(next); edit(false); source(false); window.scrollTo(0, 0);
    });
  }
  const add = () => picker.current?.click();
  const theme = <button aria-label="Toggle night mode" onClick={() => { localStorage.night = String(!night); dark(!night); }}>{night ? <Sun/> : <Moon/>}</button>;
  return <main className={night ? 'night' : ''}>
    <fieldset disabled={!!busy}>
    {native && <div hidden={!!page}><Updates batch={batch.running}/></div>}
    {batch.message && <section>{batch.message}{batch.running && <button onClick={() => reader.status({ stop:true })}>Stop batch</button>}</section>}
    {page && current && chapter ? <>
      <header><button aria-label="Library" onClick={back}><ArrowLeft/></button><strong>{current.name}</strong>{theme}</header>
      <select aria-label="Chapter" value={index} onChange={e => read(current, Number(e.target.value))}>
        {current.contents.map((c, i) => <option value={i} key={c.id}>{i + 1}. {c.title}</option>)}
      </select>
      <div className="tools">
        <button onClick={() => source(!original)} disabled={!chapter.translatedText}>{original || !chapter.translatedText ? 'Original' : 'Translation'} <ChevronRight size={14}/></button>
        {[-2, 2].map(n => <button key={n} onClick={() => {
          const value = Math.max(15, Math.min(35, size + n)); resize(value); localStorage.readerSize = String(value);
        }}>{n < 0 ? 'A−' : 'A+'}</button>)}
        <button aria-label="Translate chapter" onClick={() => edit(!editing)}><Languages/></button>
      </div>
      <NotesEditor key={`${current.id}:${revision}`} dirty={setDirty} notes={current.notes} save={notes => run('Saving notes', async () => {
        const updated = await saveNotes(current, notes);
        setDirty(false);
        show(p => p && ({ ...p, current: { ...p.current, notes: updated.notes } })); setBooks(await list()); report('Book notes saved.');
      })}/>
      {editing && <form onSubmit={e => {
        e.preventDefault();
        if (chapter.translatedText && !confirm('Replace this chapter’s saved translation?')) return;
        void run('Translating chapter', async () => {
          rememberProvider();
          const book = await prepare(current,[chapter.originalText]);
          setBusy('Translating chapter');
          const text = await translate(provider, key.trim(), model.trim(), target.trim(), chapter.originalText, book.notes, base);
          show({ ...page, current:{...current,notes:book.notes}, chapter: await saveTranslation(chapter, text) }); source(false); edit(false);
        });
      }}>
        <h2>Translate chapter</h2>
        <select aria-label="Provider" value={provider} onChange={e => {
          const p = e.target.value as Provider; choose(p); setModel(p === 'OpenAI-compatible' ? localStorage.compatibleModel || '' : providers[p].model); setKey('');
        }}>{Object.keys(providers).map(p => <option key={p}>{p}</option>)}</select>
        {custom && <label>HTTPS base URL or Chat Completions URL<input required type="url" placeholder="https://example.com/v1" value={base} onChange={e => {
          if (compatibleEndpoint(e.target.value) !== endpoint) setKey('');
          setBase(e.target.value);
        }}/><small>{endpoint || 'Enter an HTTPS URL without credentials, query or fragment.'}</small></label>}
        <label>Model<input required value={model} onChange={e => setModel(e.target.value)}/></label>
        <label>Translate into<input required value={target} onChange={e => language(e.target.value)}/></label>
        <label>API key<input type="password" autoComplete="off" required value={key} onChange={e => setKey(e.target.value)}/></label>
        {native && <section>{['Save key','Forget key'].map((label,i) => <button type="button" key={label} disabled={!vaultId || batch.running || (!i && !key.trim())} onClick={() => run('Updating key', async () => {
          if (!i) rememberProvider();
          await reader.vault({ provider: vaultId, key: i ? '' : key.trim() }); if (i) setKey(''); report(i ? 'Key removed.' : 'Saved with Android Keystore.');
        })}>{label}</button>)}</section>}
        <label className="auto-glossary">Auto Glossary<input type="checkbox" role="switch" checked={autoGlossary} onChange={e=>setAutoGlossary(e.target.checked)}/></label>
        {autoGlossary && <>
          <p>Add new special terms appearing at least 3 times in this chapter or batch. Saved terms and character names are skipped. Keep the app open for the scan (one extra request per chapter).</p>
          <label>Scan with<select value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="same">Translation model</option><option value="separate">Separate glossary model</option>
          </select></label>
        </>}
        {separate && <>
          <label>Glossary provider<select value={gp} onChange={e=>{const p=e.target.value as Provider; setGp(p); setGm(providers[p].model); setGk('');}}>
            {Object.keys(providers).map(p=><option key={p}>{p}</option>)}
          </select></label>
          {gp === 'OpenAI-compatible' && <label>Glossary HTTPS endpoint<input required type="url" value={gb} onChange={e=>{
            if (compatibleEndpoint(e.target.value)!==glossaryUrl) setGk(''); setGb(e.target.value);
          }}/></label>}
          <label>Glossary model<input required value={gm} onChange={e=>setGm(e.target.value)}/></label>
          <label>Glossary API key<input type="password" autoComplete="off" required value={gk} onChange={e=>setGk(e.target.value)}/></label>
          {native && <section>{['Save glossary key','Forget glossary key'].map((label,i)=><button key={label} type="button" disabled={!glossaryVault || (!i && !gk.trim())} onClick={()=>run('Updating glossary key',async()=>{
            await reader.vault({provider:glossaryVault,key:i?'':gk.trim()}); if(i) setGk(''); report(i?'Glossary key removed.':'Glossary key saved with Android Keystore.');
          })}>{label}</button>)}</section>}
        </>}
        <p>Sends chapter text and matching notes to {provider}{separate && ` and ${gp === 'OpenAI-compatible' ? glossaryUrl : gp} for glossary scans`}. Provider fees may apply.</p>
        <button disabled={!vaultId || batch.running} className="primary">Translate & save</button>
        {native && <><h2>Background batch</h2><label>Untranslated chapters from here (1–20)<input type="number" min="1" max="20" value={count} onChange={e => setCount(Number(e.target.value))}/></label>
          <button type="button" disabled={!vaultId || batch.running || !Number.isInteger(count) || count < 1 || count > 20 || !model.trim() || !target.trim() || !key.trim()} onClick={() => run('Preparing batch', async () => {
            const rows = await batchRows(current, index, count);
            if (!rows.length) throw Error('No untranslated chapters left.');
            if (!confirm(`Save this key in Android Keystore and send ${rows.length} chapters to ${endpoint || provider}? Provider charges may apply.`)) return;
            rememberProvider();
            await reader.vault({ provider: vaultId, key:key.trim() });
            const book = await prepare(current,rows.map(c=>c.originalText));
            setBusy('Starting batch');
            await reader.start({ provider, endpoint, model:model.trim(), rows:rows.map(c => ({ id:c.id, projectId:c.projectId, updatedAt:c.updatedAt, prompt:promptFor(target, c.originalText, book.notes) })) });
            setBatch({ running:true, message:'Starting batch' }); edit(false);
          })}>Start background batch</button></>}
      </form>}
      <article onTouchStart={e => { swipe.current = [e.touches[0].clientX, e.touches[0].clientY]; }} onTouchEnd={e => {
        const t = e.changedTouches[0], dx = t.clientX - swipe.current[0];
        if (Math.abs(dx) > 85 && Math.abs(t.clientY - swipe.current[1]) < 40 && !window.getSelection()?.toString()) read(current, index + (dx < 0 ? 1 : -1));
      }}>
        <small>Chapter {index + 1} of {current.contents.length}</small><h1>{chapter.title}</h1>
        <div style={{ fontSize: size }}>{original ? chapter.originalText : chapter.translatedText || chapter.originalText}</div>
      </article>
      <footer><button disabled={!index} onClick={() => read(current, index - 1)}><ChevronLeft/>Previous</button>
        <button onClick={back} aria-label="Books"><Library/></button>
        <button disabled={index + 1 === current.contents.length} onClick={() => read(current, index + 1)}>Next<ChevronRight/></button></footer>
    </> : <>
      <header><BookOpen/><strong>Lingua Scripter</strong>{theme}<button className="primary" onClick={add} aria-label="Import book"><Plus/></button></header>
      <input hidden type="file" ref={picker} accept=".txt,.epub,.json,text/plain,application/epub+zip,application/json" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (file) void run('Importing book', async () => {
          const data = await readFile(file);
          if (data) { await store(data); setBooks(await list()); filter(''); }
        });
      }}/>
      <h1>My library</h1>
      <button className="hero" onClick={() => recent ? read(recent) : add()}>
        <small>{recent ? 'Continue reading' : 'Your first book'}</small>
        <b>{recent?.name ?? 'Bring a story along.'}</b>
        <span>{recent?.lastChapterTitle ?? 'Import EPUB, TXT or a PC book'} <ArrowUpRight/></span>
      </button>
      {recent && <><label className="search"><Search/><input placeholder="Search your books" value={search} onChange={e => filter(e.target.value)}/></label>
        <h2>On this device</h2></>}
      {books.filter(b => b.name.toLowerCase().includes(search.toLowerCase())).map(b => <section key={b.id}>
        <button className="book" onClick={() => read(b)}>
          <i>{b.name[0]}</i><span><strong>{b.name}</strong><br/>{b.contents.length} chapters</span>
        </button>
        <button aria-label={`Sync ${b.name}`} onClick={() => void run('Preparing file', async () => share(await snapshot(b)))}><Share2/></button>
        <button aria-label={`Delete ${b.name}`} onClick={() => {
          if (confirm(`Delete ${b.name} and its translations from this device?`)) void run('Deleting', async () => { await remove(b.id); setBooks(await list()); });
        }}><Trash2 size={18}/></button>
      </section>)}
      <aside><h2>Book sync</h2>
        {native && <><p>Enable Wi-Fi sync for one book on your PC. While this library is open, newer chapters merge every minute. Keep both clocks accurate.</p>
          {!pair && <input type="password" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} placeholder="Paste private pairing code"/>}
          <button disabled={!pair && !code.trim()} onClick={() => { connect(pair ? '' : code.trim()); setCode(''); setChecked(''); }}>{pair ? 'Disconnect' : 'Pair & sync'}</button>
          {pair && checked && <p>Last checked {checked}</p>}</>}
        <p>For manual transfer, export a PC book and tap + to import. Use the share icon to send changes back. Files contain plain text.</p>
        <button className="primary" onClick={add}><Plus size={18}/>Import file</button></aside>
    </>}
    </fieldset>
    {(message || busy) && <div role="status">{busy ? `${busy}…` : message}{scanning.current && <button onClick={()=>scanning.current?.abort()}>Stop scan</button>}{message && <button onClick={() => report('')}>Dismiss</button>}</div>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Reader/>);
