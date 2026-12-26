import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type WxtViteConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: (): WxtViteConfig => ({
    plugins: [tailwindcss() as unknown as NonNullable<WxtViteConfig['plugins']>[number]],
  }),
  manifest: ({ browser }) => {
    const permissions = ['activeTab', 'tabs', 'cookies', 'storage'];
    if (browser === 'chrome' || browser === 'edge') {
      permissions.push('sidePanel');
    }
    return {
      name: 'ReBug — Deterministic Bug Recorder',
      description:
        'Capture interactions, network timing order, and environment snapshots with local-first PII sanitization.',
      permissions,
      host_permissions: ['<all_urls>'],
      ...(browser === 'firefox'
        ? {
            browser_specific_settings: {
              gecko: {
                id: 'rebug@rebug.dev',
                data_collection_permissions: { required: ['none'] },
              },
            },
          }
        : {}),
    };
  },
});
