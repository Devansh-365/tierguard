import type { Icon } from '@phosphor-icons/react'
import {
  ArrowRight,
  ArrowUpRight,
  Browser,
  Cookie,
  CreditCard,
  Database,
  EnvelopeSimple,
  Eye,
  GoogleLogo,
  LockKey,
  Phone,
  Robot,
  WifiHigh,
} from '@phosphor-icons/react/dist/ssr'
import type { ReactNode } from 'react'
import { AgentSetup, CopyButton } from '../components/AgentSetup'
import { ConnectAgentButton } from '../components/ConnectAgentButton'
import { HeroArt } from '../components/HeroArt'

const DOCS = '/docs'

const SERVER = `import { betterAuth } from 'better-auth'
import { tierguard } from '@tierguard/adapter-better-auth'

export const auth = betterAuth({
  plugins: [
    tierguard({
      db,
      config: {
        hmacSecret: process.env.TIERGUARD_HMAC_SECRET!,
        appId: 'my-app',
        mode: 'shadow', // record decisions, block nothing
      },
    }),
  ],
})`

const ROUTE = `import { guard, recordSpend } from '@tierguard/credit-policy'

// Before the expensive call
const check = await guard({
  db, appId, accountId, benefitType: 'credits', cost: 1,
})
if (!check.allowed) return new Response('Out of credits', { status: 402 })

const output = await runModel(prompt)

// After it succeeds
await recordSpend({
  db, appId, accountId, benefitType: 'credits', amount: 1,
})`

type Named = { name: string; logo?: string }

const STACK: { title: string; names: Named[] }[] = [
  {
    title: 'Auth',
    names: [
      { name: 'Better Auth', logo: 'betterauth.svg' },
      { name: 'Auth.js', logo: 'authjs.png' },
      { name: 'Supabase', logo: 'supabase.svg' },
      { name: 'Clerk', logo: 'clerk.svg' },
      { name: 'Express', logo: 'express.svg' },
      { name: 'Fastify', logo: 'fastify.svg' },
    ],
  },
  {
    title: 'Card and phone checks',
    names: [
      { name: 'Stripe', logo: 'stripe.svg' },
      { name: 'Razorpay', logo: 'razorpay.svg' },
      { name: 'Twilio', logo: 'twilio.svg' },
      { name: 'MSG91', logo: 'msg91.svg' },
    ],
  },
  {
    title: 'Coding agents',
    names: [
      { name: 'Claude Code', logo: 'claudecode.svg' },
      { name: 'Codex', logo: 'codex.svg' },
      { name: 'Cursor', logo: 'cursor.svg' },
      { name: 'Gemini CLI', logo: 'geminicli.svg' },
    ],
  },
]

const STRONG = [
  { icon: GoogleLogo, name: 'Google or GitHub login', detail: 'Same OAuth account ID' },
  { icon: CreditCard, name: 'Payment card', detail: 'Same Stripe or Razorpay card fingerprint' },
  {
    icon: EnvelopeSimple,
    name: 'Email inbox',
    detail: 'Same address once dots and +tags are gone',
  },
  { icon: Phone, name: 'Phone number', detail: 'Same number after an OTP check' },
  {
    icon: Cookie,
    name: 'Browser cookie',
    detail: 'Three accounts from one browser must verify, five are held',
  },
]
const WEAK = [
  { icon: Browser, name: 'Device', detail: 'Same browser fingerprint or device model' },
  { icon: WifiHigh, name: 'Network', detail: 'Same IP or home network' },
  { icon: Robot, name: 'Behaviour', detail: 'Bursts of sign-ups, automated browsers' },
]

const FLOW = [
  {
    title: 'Every sign-up is scored',
    body: 'Inside your sign-up flow, in a few milliseconds. The score runs from 0 to 100.',
  },
  {
    title: 'Copies join a group',
    body: 'A strong clue puts the new account in the same group as the earlier ones.',
  },
  {
    title: 'The first one keeps its credits',
    body: 'The oldest account in the group keeps its free tier. The copies get theirs frozen.',
  },
  {
    title: '48 hours to appeal',
    body: 'Frozen credits that were not spent go away unless an appeal is pending. Spent credits are never charged back.',
  },
]

const INSTALL = 'pnpm add @tierguard/adapter-better-auth @tierguard/credit-policy'

function Code({ label, file, code }: { label: string; file: string; code: string }) {
  return (
    <div className="term">
      <div className="term-head">
        <span className="text-[12.5px] font-medium" style={{ color: 'var(--strong)' }}>
          {label}
        </span>
        <span className="font-mono text-[11.5px] pr-1.5" style={{ color: 'var(--muted)' }}>
          {file}
        </span>
      </div>
      <pre>
        {code.split('\n').map((line, i) => {
          const comment = line.indexOf('//')
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: static code lines
            <div key={i}>
              {comment === -1 ? (
                line || ' '
              ) : (
                <>
                  {line.slice(0, comment)}
                  <span className="tok-dim">{line.slice(comment)}</span>
                </>
              )}
            </div>
          )
        })}
      </pre>
    </div>
  )
}

function SectionHead({
  num,
  kicker,
  title,
  children,
}: {
  num: string
  kicker: string
  title: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-14 gap-y-5 items-end">
      <div>
        <p className="kicker">
          <span className="kicker-num">{num}</span>
          {kicker}
        </p>
        <h2 className="display mt-5 text-[32px] sm:text-[40px] max-w-[17ch]">{title}</h2>
      </div>
      {children && <div className="lede text-[16px] max-w-[52ch] lg:pb-1.5">{children}</div>}
    </div>
  )
}

function ClueList({
  tone,
  title,
  note,
  items,
}: {
  tone: 'strong' | 'weak'
  title: string
  note: string
  items: { icon: Icon; name: string; detail: string }[]
}) {
  return (
    <div className={`clue-card clue-${tone}`}>
      <div className="clue-head">
        <p className="text-[15px] font-medium tracking-[-0.01em]">{title}</p>
        <span className={`chip ${tone === 'strong' ? 'chip-risk' : ''}`}>{note}</span>
      </div>
      <ul>
        {items.map(({ icon: I, name, detail }) => (
          <li key={name} className="clue-row">
            <span className="clue-icon" aria-hidden="true">
              <I size={17} weight="duotone" />
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-medium">{name}</span>
              <span className="block text-[13px]" style={{ color: 'var(--muted)' }}>
                {detail}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="pad pt-12 sm:pt-16 pb-12">
        <div className="grid lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] gap-10 items-center">
          <div>
            <p className="kicker rise">Open source · TypeScript · your own Postgres</p>
            <h1 className="font-pixel hero-title rise mt-6" style={{ ['--i' as string]: 1 }}>
              Find the <span className="mark">one person</span> behind your free accounts.
            </h1>
            <p className="lede rise mt-7 max-w-[54ch] text-[17px]" style={{ ['--i' as string]: 2 }}>
              tierguard links sign-ups that share a card, a Google login, a phone or an inbox. The
              first account keeps its free credits. The copies get theirs frozen.
            </p>
            <div
              className="rise mt-4 flex flex-wrap items-end gap-3"
              style={{ ['--i' as string]: 3 }}
            >
              <a href="/demo" className="btn btn-primary">
                Try to farm it <ArrowRight size={15} weight="bold" />
              </a>
              <ConnectAgentButton />
            </div>
          </div>
          <div className="mx-auto w-full max-w-[500px]">
            <HeroArt />
          </div>
        </div>
      </section>

      {/* Stack strip */}
      <section aria-label="Works with" className="stack-strip">
        {STACK.map((group) => (
          <div key={group.title} className="stack-group">
            <p className="stack-label">{group.title}</p>
            <ul className="stack-logos">
              {group.names.map((n) => (
                <li key={n.name}>
                  {/* biome-ignore lint/performance/noImgElement: tiny static logos */}
                  <img src={`/logos/${n.logo}`} alt="" width={18} height={18} />
                  {n.name}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {/* 01 How linking works */}
      <section id="how" className="sect pad py-16 sm:py-20">
        <SectionHead
          num="01"
          kicker="How accounts get linked"
          title="Strong clues link. Weak clues only add points."
        >
          A shared card or Google login puts two accounts in the same group. A shared Wi-Fi network
          never does on its own, because whole offices and colleges share one.
        </SectionHead>

        <div className="mt-12 grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-4 items-start">
          <ClueList tone="strong" title="Strong clues" note="Links accounts" items={STRONG} />
          <ClueList tone="weak" title="Weak clues" note="Adds points" items={WEAK} />
        </div>

        <div className="mt-14">
          <p className="text-[15px] font-medium tracking-[-0.01em]">
            What happens to the free credits
          </p>
          <ol className="flow mt-6">
            {FLOW.map((f, i) => (
              <li key={f.title} className="flow-step">
                <span className="flow-num font-pixel">{String(i + 1).padStart(2, '0')}</span>
                <p className="mt-4 text-[15px] font-medium tracking-[-0.01em]">{f.title}</p>
                <p className="mt-1.5 text-[14px] leading-[1.55]" style={{ color: 'var(--text)' }}>
                  {f.body}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 02 AI agents */}
      <section id="agents" className="sect pad py-16 sm:py-20">
        <SectionHead
          num="02"
          kicker="MCP server and skills"
          title="Ask your coding agent who is farming you"
        >
          Your agent can set tierguard up, read a decision and tell you why an account was frozen,
          in plain words. Connect it from Claude Code, Codex or Cursor in two steps.
        </SectionHead>
        <div className="mt-12">
          <AgentSetup />
        </div>
      </section>

      {/* 03 Integrate */}
      <section id="integrate" className="sect pad py-16 sm:py-20">
        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-14 items-start">
          <div className="min-w-0 lg:sticky lg:top-[96px]">
            <p className="kicker">
              <span className="kicker-num">03</span>
              Add it to your app
            </p>
            <h2 className="display mt-5 text-[32px] sm:text-[40px]">
              One plugin at sign-up. Two calls around each paid action.
            </h2>

            <div className="term mt-7">
              <div className="flex items-center gap-3 pl-4 pr-1.5 py-1.5">
                <code className="flex-1 min-w-0 truncate font-mono text-[13px]">
                  <span className="tok-cmd">pnpm</span> add @tierguard/adapter-better-auth
                  @tierguard/credit-policy
                </code>
                <CopyButton text={INSTALL} />
              </div>
            </div>

            <ul className="mt-7 space-y-4">
              {[
                {
                  icon: Eye,
                  title: 'Starts in shadow mode',
                  body: 'Every sign-up is scored and nothing is blocked. After a week you see who it would have stopped.',
                },
                {
                  icon: LockKey,
                  title: 'Hashes, not raw data',
                  body: 'Emails, IPs and card numbers are stored as keyed hashes, never in plain text.',
                },
                {
                  icon: Database,
                  title: 'Your Postgres',
                  body: 'It runs inside your app. No third-party service sees your users.',
                },
              ].map(({ icon: I, title, body }) => (
                <li key={title} className="flex gap-3.5">
                  <span className="clue-icon shrink-0" aria-hidden="true">
                    <I size={17} weight="duotone" />
                  </span>
                  <span>
                    <span className="block text-[14.5px] font-medium">{title}</span>
                    <span
                      className="block text-[14px] leading-[1.55]"
                      style={{ color: 'var(--text)' }}
                    >
                      {body}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            <a href={`${DOCS}/quickstart/better-auth`} className="text-link mt-7">
              Read the quickstart <ArrowUpRight size={13} weight="bold" />
            </a>
          </div>
          <div className="flex flex-col gap-4 min-w-0">
            <Code label="At sign-up" file="lib/auth.ts" code={SERVER} />
            <Code label="Around a paid action" file="app/api/generate/route.ts" code={ROUTE} />
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="sect pad py-16 sm:py-20">
        <div className="halftone halftone-wide">
          <div className="panel grid lg:grid-cols-[minmax(0,1fr)_auto] items-center gap-8 px-6 sm:px-10 py-10 sm:py-12">
            <div>
              <h2 className="font-pixel closing-title">
                Stop paying for the <span className="mark">same person</span> twice.
              </h2>
              <p className="lede mt-4 text-[16px] max-w-[48ch]">
                Try to farm the demo yourself, then add it to your app in shadow mode. MIT licensed.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <a href="/demo" className="btn btn-primary">
                Try the demo <ArrowRight size={14} weight="bold" />
              </a>
              <a href={DOCS} className="btn btn-secondary">
                Read the docs
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
