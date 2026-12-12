import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.aurastats.bench',
  appName: 'AuraStats Bench',
  webDir: 'dist',
  ios: {
    contentInset: 'never', // the page fills the screen; CSS pads the safe areas with env(safe-area-inset-*)
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    Camera: {
      presentationStyle: 'fullscreen',
    },
  },
};

export default config;
