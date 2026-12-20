import type { Api } from './api'
import { DemoApi } from './demo'
import { createSupabaseApi } from './supabase'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

/** Supabase when configured; otherwise the clearly-labelled browser-local Demo mode. */
export const api: Api = url && key ? createSupabaseApi(url, key) : new DemoApi()
export const demo: DemoApi | null = api instanceof DemoApi ? api : null
export { requestId } from './api'
