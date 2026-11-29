import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  accountId: '181523080c69e2a36555594e6bf0bdbc',
  worker: {
    name: 'agile-planning-tool',
    entrypoint: './worker.js',
    compatibilityDate: '2026-11-29',
    domains: ['planform.makelifeeasy.co.in'],
    env: {
      DB: bindings.d1({ name: 'agile-planning-tool-db', id: 'a5795d6f-bc2c-4413-b127-26bb6ec0a371' }),
      ASSETS: bindings.assets()
    },
    assets: {
      runWorkerFirst: ['/api/*'],
      notFoundHandling: '404-page'
    },
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 }
    }
  }
});
