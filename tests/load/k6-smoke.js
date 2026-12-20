// k6 load test for the public, highest-traffic paths. Run against STAGING only (never production):
//   k6 run -e SUPABASE_URL=https://<staging>.supabase.co -e ANON_KEY=<publishable key> tests/load/k6-smoke.js
// Target from the PRD: test at twice the measured peak. Defaults: ramp to 50 virtual users for 3 minutes.
import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [{ duration: '30s', target: 10 }, { duration: '2m', target: 50 }, { duration: '30s', target: 0 }],
  thresholds: {
    http_req_failed: ['rate<0.01'],            // < 1% errors
    'http_req_duration{name:menu}': ['p(95)<400'],
    'http_req_duration{name:board}': ['p(95)<300'],
  },
}

const base = `${__ENV.SUPABASE_URL}/rest/v1/rpc`
const headers = { apikey: __ENV.ANON_KEY, Authorization: `Bearer ${__ENV.ANON_KEY}`, 'Content-Type': 'application/json' }

export default function () {
  const menu = http.post(`${base}/api_public_menu`, '{}', { headers, tags: { name: 'menu' } })
  check(menu, { 'menu 200': (r) => r.status === 200 && r.json('items').length > 0 })
  const board = http.post(`${base}/api_token_board`, '{}', { headers, tags: { name: 'board' } })
  check(board, { 'board 200': (r) => r.status === 200 })
  sleep(1 + Math.random() * 2) // a customer browsing, a TV polling every few seconds
}
