import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react/dist/ssr'
import { DemoPanel } from '../components/DemoPanel'
import { Band } from '../components/ui'

const DOCS = 'https://freemium-guard-docs.vercel.app'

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
import { freemiumGuard } from '@freemium-guard/adapter-better-auth'

export const auth = betterAuth({
  plugins: [
    freemiumGuard({
      db,
      config: {
        hmacSecret: process.env.FG_HMAC_SECRET!,
        appId: 'my-app',
        mode: 'shadow', // record decisions, block nothing
      },
    }),
  ],
})`

const ROUTE = `import { guard, recordSpend } from '@freemium-guard/credit-policy'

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

const ADAPTERS = [
  'Better Auth',
  'Auth.js',
  'Supabase Auth',
  'Clerk',
  'Express and Fastify',
  'Any stack over HTTP',
]
const CHECKS = ['Stripe', 'Razorpay', 'Twilio OTP', 'MSG91 OTP']
const AGENTS = ['Claude Code', 'Codex', 'Cursor', 'Gemini CLI']

function Code({ label, file, code }: { label: string; file: string; code: string }) {
  return (
    <div className="panel">
      <div
        className="flex items-center justify-between px-4 h-10 border-b"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="cell-label">{label}</span>
        <span className="font-mono text-[11.5px]" style={{ color: 'var(--muted)' }}>
          {file}
        </span>
      </div>
      <pre
        className="overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-[1.7]"
        style={{ background: 'var(--surface)' }}
      >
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
                  <span style={{ color: 'var(--faint)' }}>{line.slice(comment)}</span>
                </>
              )}
            </div>
          )
        })}
      </pre>
    </div>
  )
}

function NameGrid({ title, names }: { title: string; names: string[] }) {
  return (
    <div>
      <p className="cell-label mb-2.5">{title}</p>
      <div className="panel grid grid-cols-2">
        {names.map((n, i) => (
          <div
            key={n}
            className={`px-4 py-3 text-[14px] ${i % 2 === 0 ? 'border-r' : ''} ${i < names.length - 2 ? 'border-b' : ''}`}
            style={{ borderColor: 'var(--border)' }}
          >
            {n}
          </div>
        ))}
      </div>
    </div>
  )
}

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <Band cross={false}>
        <div className="px-5 sm:px-8 pt-16 sm:pt-24 pb-12 text-center">
          <p className="eyebrow rise">Open source · TypeScript · your own Postgres</p>
          <h1
            className="display rise mx-auto mt-5 max-w-[860px] text-[40px] sm:text-[56px] lg:text-[64px]"
            style={{ ['--i' as string]: 1 }}
          >
            Find the <span style={{ color: 'var(--accent)' }}>one person</span> behind your free
            accounts
          </h1>
          <p
            className="lede rise mx-auto mt-6 max-w-[600px] text-[17px]"
            style={{ ['--i' as string]: 2 }}
          >
            freemium-guard links sign-ups that share a card, a Google login, a phone or an inbox.
            The first account keeps its free credits. The copies get theirs frozen.
          </p>
          <div
            className="rise mt-9 flex flex-wrap items-center justify-center gap-3"
            style={{ ['--i' as string]: 3 }}
          >
            <a href="#demo" className="btn btn-primary">
              Try to farm it <ArrowRight size={15} weight="bold" />
            </a>
            <a href={DOCS} className="btn btn-secondary" target="_blank" rel="noreferrer">
              Read the docs <ArrowUpRight size={14} weight="bold" />
            </a>
          </div>
        </div>
      </Band>

      {/* Live demo */}
      <Band>
        <div className="px-3 sm:px-8 py-10 sm:py-14 rise" style={{ ['--i' as string]: 4 }}>
          <DemoPanel />
        </div>
      </Band>

      {/* How linking works */}
      <Band>
        <div id="how" className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] scroll-mt-20">
          <div
            className="px-5 sm:px-8 py-12 sm:py-16 border-b lg:border-b-0 lg:border-r border-dashed"
            style={{ borderColor: 'var(--guide)' }}
          >
            <p className="eyebrow">How accounts get linked</p>
            <h2 className="display mt-4 text-[30px] sm:text-[36px]">
              Strong clues link. Weak clues only add points.
            </h2>
            <p className="lede mt-5 max-w-[46ch] text-[15px]">
              A shared card or Google login puts two accounts in the same group. A shared Wi-Fi
              network never does on its own, because whole offices and colleges share one. It only
              raises the score.
            </p>
            <p className="lede mt-4 max-w-[46ch] text-[15px]">
              When a card check a week later shows that five accounts are one person, the oldest
              keeps its credits. The others lose what they have not spent, after 48 hours unless
              they appeal. Credits already spent are never charged back.
            </p>
          </div>
          <div className="px-3 sm:px-8 py-12 sm:py-16">
            <div className="panel">
              <div
                className="grid grid-cols-[minmax(0,1fr)_auto] cell-label px-4 py-3 border-b"
                style={{ borderColor: 'var(--border)' }}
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
        </div>
      </Band>

      {/* Integrate */}
      <Band>
        <div id="integrate" className="px-5 sm:px-8 py-12 sm:py-16 scroll-mt-20">
          <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 items-start">
            <div>
              <p className="eyebrow">Add it to your app</p>
              <h2 className="display mt-4 text-[30px] sm:text-[36px]">
                One plugin at sign-up. Two calls around each paid action.
              </h2>
              <p className="lede mt-5 max-w-[46ch] text-[15px]">
                Start in shadow mode. Every sign-up is scored and recorded, nothing is blocked, and
                after a week you can see exactly who it would have stopped. Switch to enforce when
                the numbers look right.
              </p>
              <p className="lede mt-4 max-w-[46ch] text-[15px]">
                Raw emails, IPs and card numbers never reach the database. Every clue is stored as a
                keyed hash.
              </p>
            </div>
            <div className="flex flex-col gap-4 min-w-0">
              <Code label="At sign-up" file="lib/auth.ts" code={SERVER} />
              <Code label="Around a paid action" file="app/api/generate/route.ts" code={ROUTE} />
            </div>
          </div>
        </div>
      </Band>

      {/* Works with */}
      <Band>
        <div className="px-5 sm:px-8 py-12 sm:py-16">
          <p className="eyebrow">Works with</p>
          <h2 className="display mt-4 text-[30px] sm:text-[36px] max-w-[22ch]">
            Fits the stack you already run
          </h2>
          <div className="mt-10 grid md:grid-cols-3 gap-6">
            <NameGrid title="Auth" names={ADAPTERS} />
            <NameGrid title="Card and phone checks" names={CHECKS} />
            <NameGrid title="AI agents (MCP and skills)" names={AGENTS} />
          </div>
        </div>
      </Band>

      {/* Closing */}
      <Band>
        <div className="grid md:grid-cols-[minmax(0,1fr)_auto] items-center gap-6 px-5 sm:px-8 py-14">
          <div>
            <h2 className="display text-[30px] sm:text-[36px]">
              Stop paying for the same person twice
            </h2>
            <p className="lede mt-3 text-[15px]">
              MIT licensed. Runs inside your app, on your database.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <a href="#demo" className="btn btn-secondary">
              Try the demo again
            </a>
            <a href={DOCS} className="btn btn-primary" target="_blank" rel="noreferrer">
              Read the docs <ArrowUpRight size={14} weight="bold" />
            </a>
          </div>
        </div>
      </Band>
    </>
  )
}
