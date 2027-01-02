import { fileURLToPath } from 'node:url';
import { defineNuxtConfig } from 'nuxt/config';

export default defineNuxtConfig({
  modules: [
    '@nuxtjs/tailwindcss',
    '@nuxt/icon',
    '@nuxt/eslint',
    '@nuxt/content'
  ],
  eslint: {
    config: {
      standalone: true,
      typescript: true
    }
  },
  tailwindcss: {
    cssPath: ['~/assets/css/main.css', { injectPosition: 'last' }],
    viewer: false,
    exposeConfig: false
  },
  css: ['@yonru/remotion/ui-fonts.css'],
  app: {
    pageTransition: { name: 'page', mode: 'out-in' },
    head: {
      title: 'Yonru',
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg?v=3' },
        {
          rel: 'alternate icon',
          type: 'image/x-icon',
          href: '/favicon.ico?v=3'
        },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }
      ]
    }
  },
  compatibilityDate: '2024-04-03',
  typescript: {
    typeCheck: false,
    strict: true,
    tsConfig: {
      compilerOptions: {
        paths: {
          '@yonru/remotion': ['../../shared/remotion/src/index.ts'],
          '@yonru/remotion/*': ['../../shared/remotion/src/*']
        }
      },
      include: ['../tests/**/*'],
      exclude: ['../shared/remotion/**/*']
    }
  },
  devtools: { enabled: false },
  telemetry: false,
  ssr: false,
  runtimeConfig: {
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE || 'http://localhost:8765'
    }
  },
  devServer: {
    host: process.env.HOST ?? '',
    port: Number(process.env.PORT) || 3765
  },
  vite: {
    plugins: [
      {
        name: 'remotion-react-jsx',
        enforce: 'pre',
        async transform(code: string, id: string) {
          const cleanId = id.split('?')[0] || '';
          if (
            cleanId.endsWith('.tsx') &&
            (cleanId.includes('shared/remotion') ||
              cleanId.includes('RemotionPlayerView'))
          ) {
            const { transform } = await import('esbuild');
            const result = await transform(code, {
              loader: 'tsx',
              jsx: 'automatic',
              jsxImportSource: 'react',
              sourcefile: cleanId,
              sourcemap: true
            });
            return {
              code: result.code,
              map: result.map
            };
          }
        }
      }
    ],
    vueJsx: {
      exclude: [/shared\/remotion/, /RemotionPlayerView/]
    },
    resolve: {
      alias: {
        '@yonru/remotion': fileURLToPath(
          new URL('../shared/remotion/src', import.meta.url)
        ),
        react: fileURLToPath(new URL('./node_modules/react', import.meta.url)),
        'react-dom': fileURLToPath(
          new URL('./node_modules/react-dom', import.meta.url)
        ),
        remotion: fileURLToPath(
          new URL('./node_modules/remotion', import.meta.url)
        ),
        '@remotion/player': fileURLToPath(
          new URL('./node_modules/@remotion/player', import.meta.url)
        )
      },
      dedupe: ['vue', 'react', 'react-dom', 'remotion', '@remotion/player']
    },
    server: {
      fs: {
        allow: ['..']
      }
    },
    optimizeDeps: {
      // Pre-bundle lazy route dependencies at dev startup so opening /editor
      // on a cold Vite cache does not trigger a mid-navigation full reload.
      include: [
        '@remotion/player',
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'remotion',
        'vue-konva'
      ]
    }
  }
});
