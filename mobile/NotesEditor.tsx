import { useState } from 'react';
import type { Notes } from '../utils/bookSync';

export function NotesEditor({ notes, save, dirty,active }: {active:string; notes?: Notes; save: (notes: Notes) => void; dirty: (value:boolean)=>void }) {
  const [q,search]=useState(''),[offset,page]=useState(0);
  const [draft, change] = useState<Notes>(notes ?? { glossary: [], characters: [] });
  const matches=(s:string)=>s.toLowerCase().includes(q.toLowerCase());
  const terms=draft.glossary.map((term,i)=>({term,i})).filter(({term})=>matches(term.original+' '+term.translation));
  const people=draft.characters.filter(c=>matches(c.name+' '+c.translatedName));
  const activeIn=(s:string)=>s&&active.toLowerCase().includes(s.toLowerCase())?'matched':'';
  return <details><summary>Glossary & characters</summary>
    <input type="search" placeholder="Search terms and characters" value={q} onChange={e=>{search(e.target.value);page(0);}}/>
    <section><button disabled={!offset} onClick={()=>page(offset-10)}>Previous</button>Page {offset/10+1}<button disabled={offset+10>=Math.max(terms.length,people.length)} onClick={()=>page(offset+10)}>Next</button></section>
    <form onChange={() => dirty(true)} onSubmit={e => { e.preventDefault();if(draft.glossary.some(t=>!t.original.trim()||!t.translation.trim())||draft.characters.some(c=>!c.name.trim()))return alert('Complete all terms and names before saving.'); save(draft); }}>
      <h2>Glossary</h2>
      {terms.slice(offset,offset+10).map(({term,i}) => <div key={i} className={activeIn(term.original)}>
        {(['original','translation'] as const).map(field => <input key={field} required placeholder={field} value={term[field]}
          onChange={e => change({ ...draft, glossary: draft.glossary.map((t,j) => i === j ? { ...t, [field]: e.target.value } : t) })}/>)}
        <button type="button" onClick={() => {dirty(true); change({ ...draft, glossary: draft.glossary.filter((_,j) => j !== i) });}}>Remove term</button>
      </div>)}
      <button type="button" onClick={() => {search('');page(10*Math.floor(draft.glossary.length/10));dirty(true); change({ ...draft, glossary: [...draft.glossary, { original: '', translation: '' }] });}}>+ Add term</button>
      <h2>Characters</h2>
      {people.slice(offset,offset+10).map(c => <div key={c.id} className={activeIn(c.name)}>
        {(['name','translatedName','gender','pronouns'] as const).map(field => <input key={field} required={field === 'name'} placeholder={field} value={c[field]}
          onChange={e => change({ ...draft, characters: draft.characters.map(t => c.id === t.id ? { ...t, [field]: e.target.value } : t) })}/>)}
        <button type="button" onClick={() => {dirty(true); change({ ...draft, characters: draft.characters.filter(t => t.id !== c.id) });}}>Remove character</button>
      </div>)}
      <button type="button" onClick={() => {search('');page(10*Math.floor(draft.characters.length/10));dirty(true); change({ ...draft, characters: [...draft.characters, { id: crypto.randomUUID(), name:'', translatedName:'', gender:'', pronouns:'' }] });}}>+ Add character</button>
      <button className="primary">Save for this book</button>
    </form></details>;
}
