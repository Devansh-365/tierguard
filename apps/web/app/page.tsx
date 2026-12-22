import { ArrowRight, ArrowUpRight, Globe } from '@phosphor-icons/react/dist/ssr'
import type { ReactNode } from 'react'
import { AgentSetup } from '../components/AgentSetup'
import { ConnectAgentButton } from '../components/ConnectAgentButton'
import { HeroArt } from '../components/HeroArt'

const DOCS = '/docs'

const HARD = [
  ['Google or GitHub login', 'Same OAuth account ID'],
  ['Payment card', 'Same Stripe or Razorpay card fingerprint'],
  ['Email inbox', 'Same address once dots and +tags are removed'],
  ['Phone number', 'Same number after an OTP check'],
]
const SOFT = [
  ['Device', 'Same browser fingerprint or device cookie'],
  ['Network', 'Same IP or home network'],
  ['Behaviour', 'Bursts of sign-ups, automated browsers'],
]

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

type Named = { name: string; logos: string[] }

const ADAPTERS: Named[] = [
  { name: 'Better Auth', logos: ['betterauth.svg'] },
  { name: 'Auth.js', logos: ['authjs.png'] },
  { name: 'Supabase Auth', logos: ['supabase.svg'] },
  { name: 'Clerk', logos: ['clerk.svg'] },
  { name: 'Express', logos: ['express.svg'] },
  { name: 'Fastify', logos: ['fastify.svg'] },
  { name: 'Any stack over HTTP', logos: [] },
]
const CHECKS: Named[] = [
  { name: 'Stripe', logos: ['stripe.svg'] },
  { name: 'Razorpay', logos: ['razorpay.svg'] },
  { name: 'Twilio OTP', logos: ['twilio.svg'] },
  { name: 'MSG91 OTP', logos: ['msg91.svg'] },
]
const AGENTS: Named[] = [
  { name: 'Claude Code', logos: ['claudecode.svg'] },
  { name: 'Codex', logos: ['codex.svg'] },
  { name: 'Cursor', logos: ['cursor.svg'] },
  { name: 'Gemini CLI', logos: ['geminicli.svg'] },
]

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

function NameList({ title, names }: { title: string; names: Named[] }) {
  return (
    <div className="border-t pt-6" style={{ borderColor: 'var(--border)' }}>
      <h3 className="text-[17px] font-medium tracking-[-0.02em]">{title}</h3>
      <ul className="mt-4 flex flex-wrap gap-2">
        {names.map((n) => (
          <li key={n.name} className="logo-chip">
            {n.logos.length > 0 ? (
              n.logos.map((l) => (
                // biome-ignore lint/performance/noImgElement: tiny static logos
                <img key={l} src={`/logos/${l}`} alt="" width={16} height={16} />
              ))
            ) : (
              <Globe size={16} style={{ color: 'var(--muted)' }} />
            )}
            {n.name}
          </li>
        ))}
      </ul>
    </div>
  )
}

function SectionHead({
  kicker,
  title,
  children,
}: {
  kicker: string
  title: string
  children?: ReactNode
}) {
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-14 gap-y-5 items-start">
      <div>
        <p className="kicker">{kicker}</p>
        <h2 className="display mt-4 text-[30px] sm:text-[36px] max-w-[18ch]">{title}</h2>
      </div>
      {children && <div className="lede text-[16px] lg:pt-8">{children}</div>}
    </div>
  )
}

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="pad pt-14 sm:pt-20 pb-14 sm:pb-16">
        <div className="grid lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] gap-10 lg:gap-10 items-center">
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

      {/* How linking works */}
      <section id="how" className="sect pad py-14 sm:py-16">
        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-14">
          <div>
            <p className="kicker">How accounts get linked</p>
            <h2 className="display mt-4 text-[30px] sm:text-[36px]">
              Strong clues link. Weak clues only add points.
            </h2>
            <p className="lede mt-5 max-w-[46ch] text-[15.5px]">
              A shared card or Google login puts two accounts in the same group. A shared Wi-Fi
              network never does on its own, because whole offices and colleges share one. It only
              raises the score.
            </p>
            <p className="lede mt-4 max-w-[46ch] text-[15.5px]">
              When a card check a week later shows that five accounts are one person, the oldest
              keeps its credits. The others lose what they have not spent, after 48 hours unless
              they appeal. Credits already spent are never charged back.
            </p>
          </div>
          <div className="panel self-start">
            <div
              className="grid grid-cols-[minmax(0,1fr)_auto] cell-label px-4 py-3 border-b"
              style={{ borderColor: 'var(--border)', background: 'var(--sunken)' }}
            >
              <span>Clue</span>
              <span>Effect</span>
            </div>
            {[...HARD.map((h) => [...h, 'hard']), ...SOFT.map((s) => [...s, 'soft'])].map(
              ([name, detail, kind], i, all) => (
                <div
                  key={name}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 ${i < all.length - 1 ? 'border-b' : ''}`}
                  style={{ borderColor: 'var(--border)' }}
                >
                  <div>
                    <p className="text-[14px] font-medium">{name}</p>
                    <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
                      {detail}
                    </p>
                  </div>
                  <span className={`chip ${kind === 'hard' ? 'chip-risk' : ''}`}>
                    {kind === 'hard' ? 'Links accounts' : 'Adds points'}
                  </span>
                </div>
              ),
            )}
          </div>
        </div>
      </section>

      {/* AI agents */}
      <section id="agents" className="sect pad py-14 sm:py-16">
        <SectionHead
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

      {/* Integrate */}
      <section id="integrate" className="sect pad py-14 sm:py-16">
        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-14 items-start">
          <div>
            <p className="kicker">Add it to your app</p>
            <h2 className="display mt-4 text-[30px] sm:text-[36px]">
              One plugin at sign-up. Two calls around each paid action.
            </h2>
            <p className="lede mt-5 max-w-[46ch] text-[15.5px]">
              Start in shadow mode. Every sign-up is scored and recorded, nothing is blocked, and
              after a week you can see exactly who it would have stopped. Switch to enforce when the
              numbers look right.
            </p>
            <p className="lede mt-4 max-w-[46ch] text-[15.5px]">
              Raw emails, IPs and card numbers never reach the database. Every clue is stored as a
              keyed hash.
            </p>
            <a href={`${DOCS}/quickstart/better-auth`} className="text-link mt-6">
              Quickstart <ArrowUpRight size={13} weight="bold" />
            </a>
          </div>
          <div className="flex flex-col gap-4 min-w-0">
            <Code label="At sign-up" file="lib/auth.ts" code={SERVER} />
            <Code label="Around a paid action" file="app/api/generate/route.ts" code={ROUTE} />
          </div>
        </div>
      </section>

      {/* Works with */}
      <section className="sect pad py-14 sm:py-16">
        <p className="kicker">Works with</p>
        <h2 className="display mt-4 text-[30px] sm:text-[36px]">Fits the stack you already run</h2>
        <div className="mt-10 grid md:grid-cols-3 gap-8">
          <NameList title="Auth" names={ADAPTERS} />
          <NameList title="Card and phone checks" names={CHECKS} />
          <NameList title="AI agents" names={AGENTS} />
        </div>
      </section>

      {/* Closing */}
      <section className="sect pad py-14 sm:py-16">
        <div className="halftone">
          <div className="panel grid md:grid-cols-[minmax(0,1fr)_auto] items-center gap-6 px-6 sm:px-10 py-10">
            <div>
              <h2 className="display text-[30px] sm:text-[36px]">
                Stop paying for the same person twice
              </h2>
              <p className="lede mt-3 text-[15.5px]">
                MIT licensed. Runs inside your app, on your database.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <a href="/demo" className="btn btn-secondary">
                Try the live demo
              </a>
              <a href={DOCS} className="btn btn-primary">
                Read the docs <ArrowRight size={14} weight="bold" />
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
