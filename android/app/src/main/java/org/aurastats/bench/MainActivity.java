package org.aurastats.bench;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Plugins that live in this app must be registered before the bridge starts
        registerPlugin(SecureStorePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
