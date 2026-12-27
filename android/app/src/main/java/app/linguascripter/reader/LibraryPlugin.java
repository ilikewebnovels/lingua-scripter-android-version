package app.linguascripter.reader;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;
import java.io.File;

@CapacitorPlugin(name="Library")
public class LibraryPlugin extends Plugin {
    private SQLiteOpenHelper helper;
    @Override public void load() {
        helper = new SQLiteOpenHelper(getContext(), "lingua.sqlite3", null, 1) {
            public void onCreate(SQLiteDatabase db) {
                db.execSQL("CREATE TABLE projects(id TEXT PRIMARY KEY, payload TEXT NOT NULL)");
                db.execSQL("CREATE TABLE chapters(project TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL, PRIMARY KEY(project,id))");
                db.execSQL("CREATE TABLE migration(version INTEGER PRIMARY KEY)");
            }
            public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
                throw new IllegalStateException("Unknown schema");
            }
            public void onOpen(SQLiteDatabase db){
                db.execSQL("CREATE TABLE IF NOT EXISTS trash(project TEXT,id TEXT,deleted INTEGER,payload TEXT,PRIMARY KEY(project,id))");
                db.execSQL("CREATE TABLE IF NOT EXISTS removed_rows(project TEXT,id TEXT,payload TEXT,PRIMARY KEY(project,id))");
            }
        };
    }
    @Override protected void handleOnDestroy() { helper.close(); }

    // Read large text as fragments so a single chapter cannot exceed Android's CursorWindow.
    private String payload(SQLiteDatabase db, String table, String where, String[] args) {
        StringBuilder text = new StringBuilder();
        for (int start=1; ; start+=65536) {
            try (Cursor c=db.rawQuery("SELECT substr(payload,"+start+",65536) FROM "+table+" WHERE "+where,args)) {
                if (!c.moveToFirst()) return null;
                String part=c.getString(0);
                text.append(part);
                if (part.codePointCount(0,part.length())<65536) return text.toString();
            }
        }
    }
    private void discard(SQLiteDatabase db,String project,String id,long time){
        String[] args={project,id};
        try(Cursor c=db.rawQuery("SELECT deleted FROM trash WHERE project=? AND id=?",args)){if(c.moveToFirst()&&c.getLong(0)>=time)return;}
        if(id.isEmpty()){
            db.execSQL("INSERT OR REPLACE INTO removed_rows SELECT * FROM chapters WHERE project=?",new Object[]{project});
            db.execSQL("INSERT OR REPLACE INTO trash VALUES(?,'',?,(SELECT payload FROM projects WHERE id=?))",new Object[]{project,time,project});
            db.delete("chapters","project=?",new String[]{project});db.delete("projects","id=?",new String[]{project});
        }else{
            db.execSQL("INSERT OR REPLACE INTO trash VALUES(?,?,?,(SELECT payload FROM chapters WHERE project=? AND id=?))",new Object[]{project,id,time,project,id});
            db.delete("chapters","project=? AND id=?",args);
        }
    }
    private JSObject execute(SQLiteDatabase db, JSObject args) throws Exception {
        JSObject out = new JSObject();
        String project=args.optString("project"), id=args.optString("id");
        switch (args.getString("action")) {
            case "trash":
                long cutoff=System.currentTimeMillis()-2592000000L;
                db.execSQL("DELETE FROM removed_rows WHERE project IN (SELECT project FROM trash WHERE id='' AND deleted<?)",new Object[]{cutoff});
                db.execSQL("UPDATE trash SET payload=NULL WHERE deleted<? AND payload IS NOT NULL",new Object[]{cutoff});
                JSONArray deleted=new JSONArray();
                try(Cursor c=db.rawQuery("SELECT project,id,deleted FROM trash",null)){
                    while(c.moveToNext()){
                        String p=c.getString(0),k=c.getString(1);
                        JSONObject item=new JSONObject().put("project",p).put("id",k).put("time",c.getLong(2));
                        String text=payload(db,"trash","project=? AND id=? AND payload IS NOT NULL",new String[]{p,k});
                        if(text!=null)item.put("title",new JSONObject(text).getString(k.isEmpty()?"name":"title"));
                        deleted.put(item);
                    }
                }
                out.put("trash",deleted);break;
            case "undelete": {
                String[] key={project,id};
                String text=payload(db,"trash","project=? AND id=? AND payload IS NOT NULL AND deleted>="+(System.currentTimeMillis()-2592000000L),key);
                JSONObject restored=new JSONObject(text).put("updatedAt",System.currentTimeMillis());
                if(id.isEmpty()){
                    db.execSQL("INSERT INTO projects VALUES(?,?)",new Object[]{project,restored.toString()});
                    db.execSQL("INSERT INTO chapters SELECT * FROM removed_rows WHERE project=?",new Object[]{project});
                    db.delete("removed_rows","project=?",new String[]{project});
                }else{
                    JSONObject parent=new JSONObject(payload(db,"projects","id=?",new String[]{project}));
                    parent.getJSONArray("contents").put(new JSONObject().put("id",id).put("title",restored.getString("title")));
                    db.execSQL("UPDATE projects SET payload=? WHERE id=?",new Object[]{parent.toString(),project});
                    db.execSQL("INSERT INTO chapters VALUES(?,?,?)",new Object[]{project,id,restored.toString()});
                }
                db.delete("trash","project=? AND id=?",key);break;
            }
            case "ready":
                try (Cursor c=db.rawQuery("SELECT version FROM migration WHERE version=1",null)) { out.put("ready",c.moveToFirst()); }
                break;
            case "finish": db.execSQL("INSERT OR IGNORE INTO migration VALUES(1)"); break;
            case "list":
                JSONArray entries=new JSONArray();
                try (Cursor c=db.rawQuery("SELECT id FROM projects",null)) {
                    while (c.moveToNext()) entries.put(new JSONObject(payload(db,"projects","id=?",new String[]{c.getString(0)})));
                }
                out.put("entries",entries); break;
            case "chapter":
                String row=payload(db,"chapters","project=? AND id=?",new String[]{project,id});
                if(row!=null) out.put("row",new JSONObject(row));
                break;
            case "page":
                JSONArray page=new JSONArray();
                int size=0;
                try(Cursor c=db.rawQuery("SELECT id FROM chapters WHERE project=? ORDER BY id LIMIT 50 OFFSET ?",new String[]{project,Integer.toString(args.getInt("offset"))})) {
                    while(c.moveToNext() && size<400000){
                        String value=payload(db,"chapters","project=? AND id=?",new String[]{project,c.getString(0)});
                        size+=value.length(); page.put(new JSONObject(value));
                    }
                }
                out.put("rows",page); break;
            case "stageStart":
                db.execSQL("DROP TABLE IF EXISTS staged_books");
                db.execSQL("DROP TABLE IF EXISTS staged_rows");
                db.execSQL("CREATE TABLE staged_books(id TEXT PRIMARY KEY,payload TEXT NOT NULL)");
                db.execSQL("CREATE TABLE staged_rows(project TEXT,id TEXT,payload TEXT NOT NULL,PRIMARY KEY(project,id))");
                break;
            case "commit":
                JSONArray removals=args.optJSONArray("trash");
                if(removals!=null)for(int i=0;i<removals.length();i++){
                    JSONObject t=removals.getJSONObject(i);discard(db,t.getString("project"),t.getString("id"),t.getLong("time"));
                }
                if(args.optBoolean("replace")) {
                    db.execSQL("DELETE FROM chapters WHERE project IN (SELECT id FROM staged_books)");
                    db.execSQL("DELETE FROM projects WHERE id IN (SELECT id FROM staged_books)");
                }
                db.execSQL("INSERT INTO projects SELECT * FROM staged_books");
                db.execSQL("INSERT INTO chapters SELECT * FROM staged_rows");
                db.execSQL("DROP TABLE staged_rows");db.execSQL("DROP TABLE staged_books");break;
            case "stage":
            case "save":
                boolean stage=args.getString("action").equals("stage");
                if(args.has("id") && !args.isNull("id")) discard(db,project,id,System.currentTimeMillis());
                JSONObject entry=args.optJSONObject("entry");
                if(entry!=null) {
                    if(!project.equals(entry.getString("id"))) throw new JSONException("Wrong book");
                    db.execSQL(stage?"INSERT INTO staged_books VALUES(?,?)":"INSERT OR REPLACE INTO projects VALUES(?,?)",new Object[]{project,entry.toString()});
                }
                JSONArray chapters=args.optJSONArray("rows");
                if(chapters!=null) for(int i=0;i<chapters.length();i++) {
                    JSONObject ch=chapters.getJSONObject(i);
                    if(!project.equals(ch.getString("projectId"))) throw new JSONException("Wrong chapter");
                    db.execSQL(stage?"INSERT INTO staged_rows VALUES(?,?,?)":"INSERT OR REPLACE INTO chapters VALUES(?,?,?)",new Object[]{project,ch.getString("id"),ch.toString()});
                }
                break;
            case "remove":
                discard(db,project,"",System.currentTimeMillis());break;
            default: throw new JSONException("Unknown action");
        }
        return out;
    }
    private File directory(){File dir=new File(getContext().getNoBackupFilesDir(),"recovery");dir.mkdirs();return dir;}
    private void copy(SQLiteDatabase db,String source) throws Exception {
        boolean restore=source!=null;
        String name=restore?source:System.currentTimeMillis()+".sqlite3";
        File file=new File(directory(),name);
        if(!name.matches("[0-9]+\\.sqlite3")||restore!=file.isFile())throw new IllegalArgumentException();
        db.execSQL("ATTACH DATABASE ? AS recovery",new Object[]{file.getPath()});
        boolean ok=false;
        try {
            db.beginTransaction();
            try {
                for(String table:new String[]{"projects","chapters","trash","removed_rows"}){
                    if(restore){
                        db.execSQL("DELETE FROM main."+table);
                        db.execSQL("INSERT INTO main."+table+" SELECT * FROM recovery."+table);
                    }else db.execSQL("CREATE TABLE recovery."+table+" AS SELECT * FROM main."+table);
                }
                try(Cursor c=db.rawQuery("PRAGMA recovery.integrity_check",null)){
                    if(!c.moveToFirst()||!"ok".equals(c.getString(0)))throw new IllegalStateException();
                }
                db.setTransactionSuccessful();
            } finally {db.endTransaction();}
            ok=true;
        } finally {db.execSQL("DETACH DATABASE recovery");if(!ok&&!restore)file.delete();}
    }
    @PluginMethod public synchronized void access(PluginCall call) {
        try {
            SQLiteDatabase db=helper.getWritableDatabase();
            String action=call.getString("action");
            if("snapshots".equals(action)){
                JSObject files=new JSObject();files.put("files",new JSONArray(directory().list((d,n)->n.matches("[0-9]+\\.sqlite3"))));call.resolve(files);return;
            }
            if("backup".equals(action)||"recover".equals(action)||"commit".equals(action)){
                copy(db,null);
                if("recover".equals(action))copy(db,call.getString("id"));
                if(!"commit".equals(action)){call.resolve(new JSObject());return;}
            }
            JSObject result;
            db.beginTransaction();
            try { result=execute(db,call.getData()); db.setTransactionSuccessful(); }
            finally { db.endTransaction(); }
            call.resolve(result);
        } catch(Exception e) { call.reject("SQLite operation failed. Check free space and reopen the app."); }
    }
}
