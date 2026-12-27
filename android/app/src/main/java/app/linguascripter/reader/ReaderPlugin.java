package app.linguascripter.reader;

import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.security.KeyStore;
import java.nio.charset.StandardCharsets;
import org.json.*;

@CapacitorPlugin(name="Reader")
public class ReaderPlugin extends Plugin {
    private volatile javax.net.ssl.HttpsURLConnection active;
    private volatile boolean stopped;
    @PluginMethod public void stop(PluginCall call) {
        stopped=true;
        var conn=active;
        if(conn!=null) new Thread(conn::disconnect).start();
        call.resolve();
    }
    @PluginMethod public void generate(PluginCall call) {
        stopped=false;
        new Thread(()->{
            try {
                boolean gemini=call.getBoolean("gemini",false);
                var conn=(javax.net.ssl.HttpsURLConnection)new java.net.URL(call.getString("url")).openConnection();
                active=conn;
                conn.setConnectTimeout(15000); conn.setReadTimeout(180000); conn.setInstanceFollowRedirects(false);
                conn.setDoOutput(true); conn.setRequestProperty("Content-Type","application/json");
                String key=call.getString("key");
                conn.setRequestProperty(gemini?"x-goog-api-key":"Authorization",gemini?key:"Bearer "+key);
                if(stopped) throw new java.io.IOException();
                try(var out=conn.getOutputStream()){out.write(call.getObject("body").toString().getBytes(StandardCharsets.UTF_8));}
                StringBuilder text=new StringBuilder();
                boolean stream=call.getBoolean("stream",false), finished=false;
                try(var input=new java.io.BufferedReader(new java.io.InputStreamReader(conn.getInputStream(),StandardCharsets.UTF_8))){
                    String line;
                    while(!stopped && (line=input.readLine())!=null){
                        if(!stream){text.append(line);continue;}
                        if(!line.startsWith("data:")) continue;
                        String data=line.substring(5).trim();
                        if(data.equals("[DONE]")) break;
                        if(data.isEmpty()) continue;
                        var choices=new JSONObject(data).optJSONArray(gemini?"candidates":"choices");
                        if(choices==null || choices.length()==0) continue;
                        var choice=choices.getJSONObject(0);
                        String part=extract(choice,gemini,true);
                        if(!part.isEmpty()){
                            text.append(part);
                            JSObject chunk=new JSObject();chunk.put("text",part);notifyListeners("delta",chunk);
                        }
                        if(done(choice,gemini)){finished=true;break;}
                    }
                }
                if(!stream){
                    var choice=new JSONObject(text.toString()).getJSONArray(gemini?"candidates":"choices").getJSONObject(0);
                    finished=done(choice,gemini);text=new StringBuilder(extract(choice,gemini,false));
                }
                if(stopped || !finished || text.toString().trim().isEmpty()) throw new java.io.IOException();
                JSObject result=new JSObject();result.put("text",text.toString());call.resolve(result);
            } catch(Exception e){call.reject(stopped?"Stopped.":"Incomplete response. Check connection, model, key, settings and quota.");}
            finally {var c=active;active=null;if(c!=null)c.disconnect();}
        }).start();
    }
    private static boolean done(JSONObject c,boolean gemini){return gemini?"STOP".equals(c.optString("finishReason")):"stop".equals(c.optString("finish_reason"));}
    private static String extract(JSONObject c,boolean gemini,boolean stream)throws Exception{
        if(!gemini){var msg=c.optJSONObject(stream?"delta":"message");return msg==null||msg.isNull("content")?"":msg.getString("content");}
        var content=c.optJSONObject("content");var parts=content==null?null:content.optJSONArray("parts");
        StringBuilder text=new StringBuilder();
        if(parts!=null) for(int i=0;i<parts.length();i++){var p=parts.getJSONObject(i);if(!p.optBoolean("thought"))text.append(p.optString("text",""));}
        return text.toString();
    }
    private android.webkit.WebView printView;
    @PluginMethod public void print(PluginCall call){
        getActivity().runOnUiThread(()->{
            if(printView!=null)printView.destroy();
            printView=new android.webkit.WebView(getActivity());
            printView.getSettings().setBlockNetworkLoads(true);
            printView.getSettings().setAllowFileAccess(false);
            printView.setWebViewClient(new android.webkit.WebViewClient(){
                @Override public void onPageFinished(android.webkit.WebView view,String url){
                    String title=call.getString("title");
                    getActivity().getSystemService(android.print.PrintManager.class).print(title,view.createPrintDocumentAdapter(title),new android.print.PrintAttributes.Builder().build());
                    call.resolve();
                }
            });
            printView.loadDataWithBaseURL(null,call.getString("html"),"text/html","UTF-8",null);
        });
    }
    private static final String ALIAS = "lingua.provider.v1";
    private static synchronized SecretKey master() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS, null);
        KeyGenerator gen = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return gen.generateKey();
    }
    static String loadKey(Context ctx, String provider) throws Exception {
        String value = ctx.getSharedPreferences("vault", 0).getString(provider, null);
        if (value == null) return "";
        String[] pair = value.split(":");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, master(), new GCMParameterSpec(128, Base64.decode(pair[0], 2)));
        cipher.updateAAD(provider.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(Base64.decode(pair[1], 2)), StandardCharsets.UTF_8);
    }
    @PluginMethod public void vault(PluginCall call) {
        try {
            String provider = call.getString("provider");
            String key = call.getString("key");
            if (key != null) {
                SharedPreferences.Editor edit = getContext().getSharedPreferences("vault", 0).edit();
                if (key.isEmpty()) edit.remove(provider);
                else {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.ENCRYPT_MODE, master());
                    cipher.updateAAD(provider.getBytes(StandardCharsets.UTF_8));
                    edit.putString(provider, Base64.encodeToString(cipher.getIV(), 2) + ":" +
                        Base64.encodeToString(cipher.doFinal(key.getBytes(StandardCharsets.UTF_8)), 2));
                }
                if (!edit.commit()) throw new Exception();
            }
            JSObject out = new JSObject();
            out.put("key", loadKey(getContext(), provider));
            call.resolve(out);
        } catch(Exception e) { call.reject("Key unavailable. Forget and save it again."); }
    }
    @PluginMethod public void start(PluginCall call) {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0)
                getActivity().requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 652);
            BatchService.start(getContext(), call.getData());
            call.resolve();
        } catch(Exception e) { call.reject("Unable to start batch. Check saved key and pending results."); }
    }
    @PluginMethod public void status(PluginCall call) {
        try { call.resolve(BatchService.status(getContext(), call.getString("ack"), call.getBoolean("stop", false))); }
        catch(Exception e) { call.reject("Cannot read batch results."); }
    }
    @PluginMethod public void exchange(PluginCall call) {
        new Thread(() -> {
            try { call.resolve(Wireless.exchange(call.getData())); }
            catch(java.net.HttpRetryException e) { call.reject(e.responseCode()==403 ? "Pairing expired. Forget PC and scan the new QR code." : "PC rejected sync ("+e.responseCode()+"). Keep both libraries open without editing and retry."); }
            catch(javax.net.ssl.SSLException e) { call.reject("Could not verify the PC connection. Check device clocks and pair again."); }
            catch(java.net.SocketTimeoutException e) { call.reject("PC timed out. Keep both devices awake on the same Wi-Fi and retry."); }
            catch(java.net.SocketException e) { call.reject("PC connection failed. Check sharing, Wi-Fi and Windows Firewall."); }
            catch(Exception e) { call.reject("Sync failed. Check pairing, network and book versions."); }
        }).start();
    }
}
