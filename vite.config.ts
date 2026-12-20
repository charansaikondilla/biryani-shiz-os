import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// Content-Security-Policy injected at build time, allowing only this site, the configured Supabase project and Firebase.
// GitHub Pages cannot send headers, so the policy ships as a <meta> tag; Cloudflare Pages also gets public/_headers.
function csp(supabaseUrl: string): Plugin {
  let sb = ''
  try { if (supabaseUrl) sb = new URL(supabaseUrl).host } catch { sb = '' }
  const connect = ["'self'", sb && `https://${sb}`, sb && `wss://${sb}`, 'https://*.googleapis.com', 'https://fcmregistrations.googleapis.com', 'https://firebaseinstallations.googleapis.com'].filter(Boolean).join(' ')
  const policy = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
    `connect-src ${connect}`, "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; ')
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${policy}" />`),
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: './', // same build runs on GitHub Pages (/repo/), Cloudflare Pages and as a hosted preview
    plugins: [react(), csp(env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? '')],
    build: {
      chunkSizeWarningLimit: 600,
      sourcemap: false,
    },
  }
})
