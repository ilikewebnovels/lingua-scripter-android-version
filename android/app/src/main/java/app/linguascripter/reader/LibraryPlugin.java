package app.linguascripter.reader;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;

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
    private JSObject execute(SQLiteDatabase db, JSObject args) throws Exception {
        JSObject out = new JSObject();
        String project=args.optString("project"), id=args.optString("id");
        switch (args.getString("action")) {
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
            case "save":
                if(args.has("id") && !args.isNull("id")) db.delete("chapters","project=? AND id=?",new String[]{project,args.getString("id")});
                JSONObject entry=args.optJSONObject("entry");
                if(entry!=null) {
                    if(!project.equals(entry.getString("id"))) throw new JSONException("Wrong book");
                    db.execSQL("INSERT OR REPLACE INTO projects VALUES(?,?)",new Object[]{project,entry.toString()});
                }
                JSONArray chapters=args.optJSONArray("rows");
                if(chapters!=null) for(int i=0;i<chapters.length();i++) {
                    JSONObject ch=chapters.getJSONObject(i);
                    if(!project.equals(ch.getString("projectId"))) throw new JSONException("Wrong chapter");
                    db.execSQL("INSERT OR REPLACE INTO chapters VALUES(?,?,?)",new Object[]{project,ch.getString("id"),ch.toString()});
                }
                break;
            case "remove":
                db.delete("chapters","project=?",new String[]{project});
                db.delete("projects","id=?",new String[]{project}); break;
            default: throw new JSONException("Unknown action");
        }
        return out;
    }
    @PluginMethod public void access(PluginCall call) {
        try {
            SQLiteDatabase db=helper.getWritableDatabase();
            JSObject result;
            db.beginTransaction();
            try { result=execute(db,call.getData()); db.setTransactionSuccessful(); }
            finally { db.endTransaction(); }
            call.resolve(result);
        } catch(Exception e) { call.reject("SQLite operation failed. Check free space and reopen the app."); }
    }
}
