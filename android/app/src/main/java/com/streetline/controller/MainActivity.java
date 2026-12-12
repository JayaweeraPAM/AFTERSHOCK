package com.streetline.controller;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.JavascriptInterface;
import android.widget.ImageView;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanner;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

/**
 * Aftershock phone controller as an app: a full-screen WebView showing the game's controller page
 * (https://<PC>:5173/controller.html), plus the phone's hardware buttons:
 *   Volume Up   -> FIRE   (held while pressed)
 *   Volume Down -> ZOOM in the tank / AIM on foot
 * While this app is in the foreground the volume keys are consumed, so the phone's volume does not
 * change. Leave the app (home / switch apps) and the buttons control the volume normally again.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "streetline";
    private WebView web;
    private LinearLayout setup;
    private EditText address;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        buildSetup();
        String saved = prefs().getString("address", "");
        if (!saved.isEmpty()) open(saved);
        else {
            setContentView(setup);
            scan(); // first launch: straight to the QR scanner
        }
    }

    /** Close the app completely (also called by the EXIT button on the controller page). */
    private void exitApp() {
        if (web != null) web.loadUrl("about:blank");
        finishAndRemoveTask();
    }

    /** window.AftershockApp.exit() from the controller page. */
    private class Bridge {
        @JavascriptInterface
        public void exit() {
            runOnUiThread(MainActivity.this::exitApp);
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    // --- address screen: "192.168.1.20:5173" (shown under the QR code in the game's PHONE menu) ---
    private void buildSetup() {
        float dp = getResources().getDisplayMetrics().density;
        setup = new LinearLayout(this);
        setup.setOrientation(LinearLayout.VERTICAL);
        setup.setGravity(Gravity.CENTER);
        setup.setBackgroundColor(Color.parseColor("#0b0d18"));
        int pad = (int) (24 * dp);
        setup.setPadding(pad, pad, pad, pad);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.logo);
        logo.setAdjustViewBounds(true);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        setup.addView(logo, new LinearLayout.LayoutParams((int) (300 * dp), LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView title = new TextView(this);
        title.setText("CONTROLLER");
        title.setTextColor(Color.parseColor("#f0b93a"));
        title.setTextSize(16);
        title.setLetterSpacing(0.4f);
        title.setGravity(Gravity.CENTER);
        setup.addView(title);

        TextView hint = new TextView(this);
        hint.setText("Scan the QR code in the game (PHONE menu), or type the PC address (e.g. 192.168.1.20:5173).\nVolume Up = FIRE · Volume Down = ZOOM / AIM on-off");
        hint.setTextColor(Color.parseColor("#c0c4d0"));
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(0, (int) (10 * dp), 0, (int) (14 * dp));
        setup.addView(hint);

        address = new EditText(this);
        address.setSingleLine(true);
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setTextColor(Color.WHITE);
        address.setHintTextColor(Color.GRAY);
        address.setHint("192.168.1.20:5173");
        address.setText(prefs().getString("address", ""));
        address.setGravity(Gravity.CENTER);
        address.setOnEditorActionListener((v, id, e) -> {
            connect();
            return true;
        });
        setup.addView(address, new LinearLayout.LayoutParams((int) (320 * dp), LinearLayout.LayoutParams.WRAP_CONTENT));

        Button go = new Button(this);
        go.setText("CONNECT");
        go.setOnClickListener(v -> connect());
        setup.addView(go);

        Button qr = new Button(this);
        qr.setText("SCAN QR CODE");
        qr.setOnClickListener(v -> scan());
        setup.addView(qr);

        Button exit = new Button(this);
        exit.setText("EXIT");
        exit.setOnClickListener(v -> exitApp());
        setup.addView(exit);
    }

    // QR code from the game's PHONE menu: https://<PC>:5173/controller.html?code=1234 -> connect at once
    private void scan() {
        GmsBarcodeScannerOptions opts = new GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                .enableAutoZoom()
                .build();
        GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(this, opts);
        scanner.startScan()
                .addOnSuccessListener(b -> {
                    String url = b.getRawValue();
                    Uri u = url == null ? null : Uri.parse(url.trim());
                    if (u == null || u.getHost() == null || !"https".equalsIgnoreCase(u.getScheme()) && !"http".equalsIgnoreCase(u.getScheme())
                            || u.getPath() == null || !u.getPath().endsWith("controller.html")) {
                        Toast.makeText(this, "That's not an Aftershock controller QR code", Toast.LENGTH_LONG).show();
                        return;
                    }
                    prefs().edit().putString("address", u.toString()).apply();
                    address.setText(u.toString());
                    open(u.toString());
                })
                .addOnFailureListener(e -> Toast.makeText(this, "Scanner unavailable: " + e.getMessage(), Toast.LENGTH_LONG).show());
    }

    private void connect() {
        String a = address.getText().toString().trim();
        if (a.isEmpty()) return;
        prefs().edit().putString("address", a).apply();
        open(a);
    }

    /** "192.168.1.20:5173" / "https://host:5173" / full controller URL -> controller page URL */
    private static String controllerUrl(String a) {
        if (!a.matches("(?i)^https?://.*")) a = "https://" + a;
        Uri u = Uri.parse(a);
        String path = u.getPath() == null ? "" : u.getPath();
        if (!path.endsWith("controller.html")) u = u.buildUpon().path("/controller.html").build();
        return u.toString();
    }

    private void open(String a) {
        if (web == null) {
            web = new WebView(this);
            web.setBackgroundColor(Color.parseColor("#0b0d18"));
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setUserAgentString(s.getUserAgentString() + " StreetlineApp/1.1");
            web.addJavascriptInterface(new Bridge(), "AftershockApp");
            web.setWebChromeClient(new WebChromeClient());
            web.setWebViewClient(new WebViewClient() {
                // The game's dev server ("npm run phone") uses a self-signed certificate. Accept it only
                // for addresses on the local network (the PC running the game); refuse everywhere else.
                @Override
                public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                    String host = Uri.parse(error.getUrl()).getHost();
                    if (isLocalHost(host)) handler.proceed();
                    else handler.cancel();
                }
            });
        }
        setContentView(web);
        immersive();
        web.loadUrl(controllerUrl(a));
    }

    static boolean isLocalHost(String h) {
        if (h == null) return false;
        if (h.equals("localhost") || h.endsWith(".local") || h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.")) return true;
        if (h.startsWith("172.")) {
            try {
                int b = Integer.parseInt(h.split("\\.")[1]);
                return b >= 16 && b <= 31;
            } catch (Exception e) {
                return false;
            }
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private void immersive() {
        if (android.os.Build.VERSION.SDK_INT < 30) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            return;
        }
        getWindow().setDecorFitsSystemWindows(false);
        WindowInsetsController c = getWindow().getInsetsController();
        if (c != null) {
            c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && web != null && web.getParent() != null) immersive();
    }

    // --- hardware buttons -> controller page; consumed so the system volume doesn't change ---
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int code = e.getKeyCode();
        if (web != null && web.getParent() != null && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
            if (down && e.getRepeatCount() > 0) return true; // key auto-repeat: still held
            String key = code == KeyEvent.KEYCODE_VOLUME_UP ? "volUp" : "volDown";
            web.evaluateJavascript("window.__padKey && window.__padKey('" + key + "', " + down + ")", null);
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    // Back: return to the address screen (change PC), back again exits
    @Override
    public void onBackPressed() {
        if (web != null && web.getParent() != null) {
            web.loadUrl("about:blank");
            address.setText(prefs().getString("address", ""));
            setContentView(setup);
            if (android.os.Build.VERSION.SDK_INT >= 30) getWindow().getInsetsController().show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        } else super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) web.evaluateJavascript("window.__padKey && (__padKey('volUp', false), __padKey('volDown', false))", null);
    }
}
