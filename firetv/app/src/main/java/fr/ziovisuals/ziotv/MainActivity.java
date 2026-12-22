package fr.ziovisuals.ziotv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Zio TV pour Fire TV : l'interface est la page web (transparente pendant la lecture),
 * la vidéo est lue derrière par ExoPlayer. Voir js/firetv.js pour l'autre moitié.
 */
@OptIn(markerClass = UnstableApi.class)
public class MainActivity extends Activity {
  private static final String UA = "Mozilla/5.0 (Linux; Android) ZioTV/1.0";
  private final Handler ui = new Handler(Looper.getMainLooper());
  private FrameLayout root;
  private WebView web;
  private PlayerView view;
  private ExoPlayer player;
  private int gen = 0;
  private boolean live, okLong, okDown;
  private volatile boolean typing, started;
  private long lastRepeat;
  private final List<Tracks.Group> audio = new ArrayList<>(), subs = new ArrayList<>();
  private final List<Integer> audioIdx = new ArrayList<>(), subIdx = new ArrayList<>();

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);
    view = new PlayerView(this);
    view.setUseController(false);
    view.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER);
    view.setFocusable(false);
    view.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
    root.addView(view, full());
    setContentView(root);
    if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
    openWeb();
    ui.post(ticker);
  }

  private static FrameLayout.LayoutParams full() { return new FrameLayout.LayoutParams(-1, -1); }

  // ---------- Interface ----------
  @SuppressLint("SetJavaScriptEnabled")
  private void openWeb() {
    web = new WebView(this);
    web.setBackgroundColor(Color.TRANSPARENT);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setUseWideViewPort(true);        // la page est dessinée en 1920 de large, comme sur la Samsung
    s.setLoadWithOverviewMode(true);
    s.setTextZoom(100);
    // La page est dans l'app et doit pouvoir interroger le serveur de l'abonnement, sans la barrière des navigateurs.
    s.setAllowFileAccess(true);
    s.setAllowFileAccessFromFileURLs(true);
    s.setAllowUniversalAccessFromFileURLs(true);
    web.addJavascriptInterface(new Bridge(), "ZioNative");
    web.setWebViewClient(new WebViewClient() {
      // Jamais de navigation ailleurs : le pont vers le lecteur reste réservé à Zio TV.
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith("file:///android_asset/www/"); }
      // Mémoire pleine : Android peut tuer la page. On la rouvre au lieu de planter.
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
        stopPlayer(); root.removeView(v); v.destroy(); typing = false; openWeb(); return true;
      }
    });
    root.addView(web, full());
    web.requestFocus();
    web.loadUrl("file:///android_asset/www/index.html");
  }

  private void js(String code) { if (web != null) web.evaluateJavascript(code, null); }
  private void send(String ev, JSONObject o) { js("window.FireTV&&FireTV.fromPlayer&&FireTV.fromPlayer(" + gen + ",'" + ev + "'," + (o == null ? "{}" : o) + ")"); }
  private static JSONObject obj(Object... kv) {
    JSONObject o = new JSONObject();
    try { for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (JSONException ignored) {}
    return o;
  }

  // ---------- Télécommande ----------
  private static String action(int k) {
    switch (k) {
      case KeyEvent.KEYCODE_DPAD_UP: return "up";
      case KeyEvent.KEYCODE_DPAD_DOWN: return "down";
      case KeyEvent.KEYCODE_DPAD_LEFT: return "left";
      case KeyEvent.KEYCODE_DPAD_RIGHT: return "right";
      case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER: case KeyEvent.KEYCODE_BUTTON_A: return "ok";
      case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_ESCAPE: case KeyEvent.KEYCODE_BUTTON_B: return "back";
      case KeyEvent.KEYCODE_MENU: return "menu";
      case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return "playpause";
      case KeyEvent.KEYCODE_MEDIA_PLAY: return "play";
      case KeyEvent.KEYCODE_MEDIA_PAUSE: return "pause";
      case KeyEvent.KEYCODE_MEDIA_STOP: return "stop";
      case KeyEvent.KEYCODE_MEDIA_REWIND: return "rw";
      case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return "ff";
      case KeyEvent.KEYCODE_CHANNEL_UP: return "chup";
      case KeyEvent.KEYCODE_CHANNEL_DOWN: return "chdown";
      case KeyEvent.KEYCODE_INFO: return "info";
      default: return k >= KeyEvent.KEYCODE_0 && k <= KeyEvent.KEYCODE_9 ? "n" + (k - KeyEvent.KEYCODE_0) : null;
    }
  }

  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    String a = action(e.getKeyCode());
    if (a == null) return super.dispatchKeyEvent(e);
    boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
    // Pendant la saisie d'un texte, les touches vont au champ ; seul Retour en sort.
    if (typing && !a.equals("back")) return super.dispatchKeyEvent(e);
    if (a.equals("ok")) {               // court = valider, maintenu = menu d'actions
      if (down) {
        if (e.getRepeatCount() == 0) { okLong = false; okDown = true; }
        else if (okDown && !okLong && (e.isLongPress() || e.getEventTime() - e.getDownTime() > 550)) { okLong = true; key("menu"); }
      } else { if (okDown && !okLong) key("ok"); okDown = false; }   // relâcher un OK appuyé ailleurs (menu Fire TV, clavier) ne valide rien
      return true;
    }
    if (down) {
      boolean arrow = a.equals("up") || a.equals("down") || a.equals("left") || a.equals("right");
      if (e.getRepeatCount() > 0 && (!arrow || e.getEventTime() - lastRepeat < 90)) return true;
      lastRepeat = e.getEventTime();
      key(a);
    }
    return true;
  }
  private void key(String a) {
    web.evaluateJavascript("window.FireTV&&FireTV.key?(FireTV.key('" + a + "'),1):0", r -> { if (a.equals("back") && !"1".equals(r)) finish(); });
  }

  // ---------- Lecteur ----------
  private void openPlayer(String ua, String ref) {
    DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
      .setUserAgent(ua.isEmpty() ? UA : ua).setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(12000).setReadTimeoutMs(12000);
    if (!ref.isEmpty()) { Map<String, String> h = new HashMap<>(); h.put("Referer", ref); http.setDefaultRequestProperties(h); }
    // Surtout pas FLAG_DETECT_ACCESS_UNITS : il fait échouer le décodeur toutes les 5 s sur les .ts qui marquent déjà leurs images.
    DefaultExtractorsFactory ex = new DefaultExtractorsFactory()
      .setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES);
    player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setEnableDecoderFallback(true))
      .setMediaSourceFactory(new DefaultMediaSourceFactory(http, ex).setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy() {
        // Lien refusé ou absent dès le départ : inutile d'insister, la page passe au lien de secours.
        @Override public long getRetryDelayMsFor(LoadErrorInfo e) {
          boolean refused = e.exception instanceof HttpDataSource.InvalidResponseCodeException && ((HttpDataSource.InvalidResponseCodeException) e.exception).responseCode / 100 == 4;
          return refused && !started ? C.TIME_UNSET : super.getRetryDelayMsFor(e);
        }
      }))
      .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(15000, 40000, 1200, 3000).setPrioritizeTimeOverSizeThresholds(false).build())
      .build();
    player.setAudioAttributes(new androidx.media3.common.AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
    player.addListener(new Player.Listener() {
      @Override public void onPlaybackStateChanged(int s) {
        if (player == null) return;
        if (s == Player.STATE_READY) started = true;
        if (s == Player.STATE_READY) send("ready", obj("d", dur()));
        if (s == Player.STATE_BUFFERING) send("waiting", null);
        if (s == Player.STATE_ENDED) send("ended", null);
      }
      @Override public void onIsPlayingChanged(boolean p) { if (p) send("playing", null); }
      @Override public void onVideoSizeChanged(VideoSize v) { if (v.width > 0) send("size", obj("w", v.width, "h", v.height)); }
      @Override public void onTracksChanged(Tracks t) { sendTracks(t); }
      @Override public void onPlayerError(PlaybackException e) {
        if (player == null) return;
        if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) { player.seekToDefaultPosition(); player.prepare(); return; }
        // 4 = format que l'appareil ne sait pas lire, 2 = réseau (mêmes numéros qu'un navigateur)
        boolean format = e.errorCode >= 3000 && e.errorCode < 5000;
        send("error", obj("code", format ? 4 : 2, "message", e.getErrorCodeName()));
      }
    });
    view.setPlayer(player);
  }

  private void stopPlayer() {
    if (player == null) return;
    view.setPlayer(null); player.release(); player = null; audio.clear(); subs.clear(); audioIdx.clear(); subIdx.clear();
  }
  private double dur() { long d = player == null ? C.TIME_UNSET : player.getDuration(); return d == C.TIME_UNSET || live ? 0 : d / 1000.0; }

  private void sendTracks(Tracks t) {
    audio.clear(); subs.clear(); audioIdx.clear(); subIdx.clear();
    JSONArray a = new JSONArray(), s = new JSONArray();
    String mute = "";                  // format du son, si l'appareil ne sait en lire aucun
    for (Tracks.Group g : t.getGroups()) {
      boolean au = g.getType() == C.TRACK_TYPE_AUDIO;
      if (!au && g.getType() != C.TRACK_TYPE_TEXT) continue;
      for (int i = 0; i < g.length; i++) {
        Format f = g.getTrackFormat(i);
        if (!g.isTrackSupported(i)) { if (au && f.sampleMimeType != null) mute = f.sampleMimeType; continue; }
        // Sous-titres « fantômes » que certains flux annoncent sans langue ni nom.
        if (!au && f.language == null && f.label == null && MimeTypes.APPLICATION_CEA608.equals(f.sampleMimeType)) continue;
        (au ? a : s).put(obj("lang", f.language == null ? "" : f.language, "label", f.label == null ? "" : f.label, "on", g.isTrackSelected(i)));
        (au ? audio : subs).add(g); (au ? audioIdx : subIdx).add(i);
      }
    }
    send("tracks", obj("audio", a, "subs", s, "mute", a.length() == 0 ? mute : ""));
  }
  private void choose(int type, List<Tracks.Group> groups, List<Integer> idx, int i) {
    if (player == null) return;
    androidx.media3.common.TrackSelectionParameters.Builder p = player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type, i < 0);
    if (i >= 0 && i < groups.size()) p.setOverrideForType(new TrackSelectionOverride(groups.get(i).getMediaTrackGroup(), idx.get(i)));
    player.setTrackSelectionParameters(p.build());
  }

  private final Runnable ticker = new Runnable() {
    @Override public void run() {
      if (player != null && player.getPlaybackState() != Player.STATE_IDLE && player.getPlaybackState() != Player.STATE_ENDED) {
        DecoderCounters c = player.getVideoDecoderCounters();
        send("state", obj("t", player.getCurrentPosition() / 1000.0, "d", dur(), "b", player.getBufferedPosition() / 1000.0, "playing", player.isPlaying(),
          "drop", c == null ? 0 : c.droppedBufferCount, "total", c == null ? 0 : c.renderedOutputBufferCount + c.droppedBufferCount));
      }
      ui.postDelayed(this, 1000);
    }
  };

  // ---------- Ce que la page peut demander ----------
  private class Bridge {
    @JavascriptInterface public void load(int g, String url, String ua, String ref, boolean isLive) {
      ui.post(() -> {
        stopPlayer(); gen = g; live = isLive; started = false;
        if (!url.startsWith("http://") && !url.startsWith("https://")) { send("error", obj("code", 4, "message", "ERROR_CODE_LIEN_INVALIDE")); return; }
        openPlayer(ua, ref);
        MediaItem.Builder m = new MediaItem.Builder().setUri(url);
        if (url.toLowerCase().contains(".m3u8")) m.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(m.build());
        player.prepare();
      });
    }
    @JavascriptInterface public void play() { ui.post(() -> { if (player != null) { if (live && wasPaused()) player.seekToDefaultPosition(); player.play(); } }); }
    @JavascriptInterface public void pause() { ui.post(() -> { if (player != null) player.pause(); }); }
    @JavascriptInterface public void seek(double s) { ui.post(() -> { if (player != null) player.seekTo((long) (s * 1000)); }); }
    @JavascriptInterface public void stop() { ui.post(MainActivity.this::stopPlayer); }
    @JavascriptInterface public void setAudio(int i) { ui.post(() -> choose(C.TRACK_TYPE_AUDIO, audio, audioIdx, i)); }
    @JavascriptInterface public void setSub(int i) { ui.post(() -> choose(C.TRACK_TYPE_TEXT, subs, subIdx, i)); }
    @JavascriptInterface public void setFit(String f) {
      ui.post(() -> view.setResizeMode("cover".equals(f) ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM : "fill".equals(f) ? AspectRatioFrameLayout.RESIZE_MODE_FILL : AspectRatioFrameLayout.RESIZE_MODE_FIT));
    }
    @JavascriptInterface public void setPlaying(boolean on) {
      ui.post(() -> { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); });
    }
    @JavascriptInterface public void typing(boolean on) {
      typing = on;
      ui.post(() -> {
        InputMethodManager im = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (on) { web.requestFocus(); im.showSoftInput(web, 0); } else im.hideSoftInputFromWindow(web.getWindowToken(), 0);
      });
    }
    @JavascriptInterface public void exit() { ui.post(MainActivity.this::finish); }
  }
  private boolean wasPaused() { return player.getPlaybackState() == Player.STATE_READY && !player.getPlayWhenReady() && player.getCurrentPosition() > 0; }

  // Touche Accueil ou mise en veille : la lecture s'arrête, la position est gardée par la page.
  @Override protected void onStop() { super.onStop(); if (player != null) player.pause(); js("window.FireTV&&FireTV.background&&FireTV.background()"); }
  @Override protected void onDestroy() { ui.removeCallbacksAndMessages(null); stopPlayer(); if (web != null) { root.removeView(web); web.destroy(); web = null; } super.onDestroy(); }
}
