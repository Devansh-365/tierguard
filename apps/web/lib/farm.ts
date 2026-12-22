/**
 * Shared by the farm simulator page and its API route: the tricks a visitor can pick for
 * each sign-up, and the inbox each choice turns into. No Node-only imports here.
 */

export type Inbox = 'new' | 'dots' | 'plus'
export type Device = 'this' | 'fresh'
export type Network = 'home' | 'vpn'
export type Phone = 'none' | 'same' | 'new'
export type Card = 'none' | 'same' | 'new'

export type Signup = { inbox: Inbox; device: Device; network: Network; phone: Phone; card: Card }

export const MAX_SIGNUPS = 6

export const BASE_EMAIL = 'maya.okafor@gmail.com'
const NEW_INBOXES = [
  BASE_EMAIL,
  'mokafor.dev@gmail.com',
  'okafor.m.work@outlook.com',
  'maya.builds@proton.me',
  'mo.trial.acct@yahoo.com',
  'mayaok.ai@gmail.com',
]
const DOT_INBOXES = [
  BASE_EMAIL,
  'm.aya.okafor@gmail.com',
  'maya.o.kafor@gmail.com',
  'ma.ya.okafor@gmail.com',
  'm.a.y.a.okafor@gmail.com',
  'mayao.kafor@gmail.com',
]

export function emailFor(s: Signup, i: number): string {
  if (i === 0) return BASE_EMAIL
  if (s.inbox === 'dots') return DOT_INBOXES[i] ?? BASE_EMAIL
  if (s.inbox === 'plus') return `maya.okafor+free${i + 1}@gmail.com`
  return NEW_INBOXES[i] ?? `maya${i}@example.com`
}

export const OPTIONS = {
  inbox: ['new', 'dots', 'plus'],
  device: ['this', 'fresh'],
  network: ['home', 'vpn'],
  phone: ['none', 'same', 'new'],
  card: ['none', 'same', 'new'],
} as const
