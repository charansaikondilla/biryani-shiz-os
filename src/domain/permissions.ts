import type { Role } from '../data/types'

// Mirrors public.role_permissions seeded in supabase/migrations/001_foundation.sql.
export type Permission =
  | 'menu.manage' | 'menu.price' | 'menu.availability' | 'tables.manage' | 'staff.manage' | 'rewards.manage'
  | 'reports.view' | 'audit.view' | 'members.view' | 'campaigns.manage'
  | 'floor.view' | 'table.open' | 'table.close' | 'order.create' | 'order.accept' | 'order.serve' | 'order.collect' | 'order.cancel_item'
  | 'kot.view' | 'kot.transition'
  | 'invoice.finalize' | 'invoice.view' | 'payment.record' | 'cash.manage' | 'refund.approve' | 'print'

const ALL: Permission[] = [
  'menu.manage', 'menu.price', 'menu.availability', 'tables.manage', 'staff.manage', 'rewards.manage', 'reports.view', 'audit.view',
  'members.view', 'campaigns.manage', 'floor.view', 'table.open', 'table.close', 'order.create', 'order.accept', 'order.serve',
  'order.collect', 'order.cancel_item', 'kot.view', 'kot.transition', 'invoice.finalize', 'invoice.view', 'payment.record',
  'cash.manage', 'refund.approve', 'print',
]

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: ALL,
  manager: ['reports.view', 'audit.view', 'members.view', 'floor.view', 'table.open', 'table.close', 'order.create', 'order.accept',
    'order.serve', 'order.collect', 'order.cancel_item', 'kot.view', 'invoice.finalize', 'invoice.view', 'refund.approve', 'print', 'menu.availability'],
  waiter: ['floor.view', 'table.open', 'table.close', 'order.create', 'order.accept', 'order.serve', 'kot.view', 'invoice.finalize'],
  order_exec: ['order.create', 'order.accept', 'order.collect', 'kot.view', 'print'],
  cashier: ['invoice.finalize', 'invoice.view', 'payment.record', 'cash.manage', 'print', 'members.view', 'floor.view'],
  kitchen: ['kot.view', 'kot.transition'],
}

export function can(role: Role | undefined | null, p: Permission): boolean {
  return !!role && ROLE_PERMISSIONS[role].includes(p)
}

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', manager: 'Manager', waiter: 'Waiter', order_exec: 'Order executive', cashier: 'Cashier', kitchen: 'Kitchen',
}

export const ROLE_HOME: Record<Role, string> = {
  owner: '/admin', manager: '/manager', waiter: '/staff/waiter', order_exec: '/staff/orders', cashier: '/staff/cashier', kitchen: '/staff/kitchen',
}
