'use client'

import { ArrowUpRight, Check, CopySimple, TerminalWindow, Wrench } from '@phosphor-icons/react'
import { type ReactNode, useState } from 'react'

type Tab = { id: string; label: string; logo?: string; file: string; code: string }

const SKILLS: Tab[] = [
  {
    id: 'any',
    label: 'Any agent',
    file: 'Terminal',
    code: 'npx skills add Devansh-365/tierguard',
  },
  {
    id: 'plugin',
    label: 'Claude Code plugin',
    logo: 'claudecode.svg',
    file: 'Terminal',
    code: 'claude plugin marketplace add Devansh-365/tierguard\nclaude plugin install tierguard@tierguard',
  },
]

const MCP: Tab[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    logo: 'claudecode.svg',
    file: 'Terminal',
    code: 'claude mcp add tierguard \\\n  -e DATABASE_URL=$DATABASE_URL \\\n  -e TIERGUARD_MCP_SCOPES=read \\\n  -- npx @tierguard/mcp',
  },
  {
    id: 'codex',
    label: 'Codex',
    logo: 'codex.svg',
    file: 'Terminal',
    code: 'codex mcp add tierguard \\\n  --env DATABASE_URL=$DATABASE_URL \\\n  --env TIERGUARD_MCP_SCOPES=read \\\n  -- npx @tierguard/mcp',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    logo: 'cursor.svg',
    file: '.cursor/mcp.json',
    code: `{
  "mcpServers": {
    "tierguard": {
      "command": "npx",
      "args": ["@tierguard/mcp"],
      "env": {
        "DATABASE_URL": "postgres://...",
        "TIERGUARD_MCP_SCOPES": "read"
      }
    }
  }
}`,
  },
]

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className="copy-btn"
      onClick={() => {
        navigator.clipboard?.writeText(text.replace(/\\\n\s*/g, '')).then(
          () => {
            setDone(true)
            setTimeout(() => setDone(false), 1400)
          },
          () => {},
        )
      }}
      aria-label="Copy to clipboard"
    >
      {done ? <Check size={13} weight="bold" /> : <CopySimple size={13} />}
      {done ? 'Copied' : 'Copy'}
    </button>
  )
}

function Highlight({ code }: { code: string }) {
  return (
    <>
      {code.split('\n').map((line, i) => {
        const m = line.match(/^(\s*)(npx|claude|codex)(\s.*)?$/)
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static code lines
          <div key={i}>
            {m ? (
              <>
                {m[1]}
                <span className="tok-cmd">{m[2]}</span>
                {m[3]}
              </>
            ) : (
              line || ' '
            )}
          </div>
        )
      })}
    </>
  )
}

function Tabbed({ tabs, label }: { tabs: Tab[]; label: string }) {
  const [active, setActive] = useState(tabs[0]?.id)
  const tab = tabs.find((t) => t.id === active) ?? (tabs[0] as Tab)
  return (
    <div className="mt-4">
      <div className="seg" role="tablist" aria-label={label}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === tab.id}
            onClick={() => setActive(t.id)}
          >
            {t.logo ? (
              // biome-ignore lint/performance/noImgElement: tiny static logos
              <img src={`/logos/${t.logo}`} alt="" width={14} height={14} />
            ) : (
              <TerminalWindow size={14} />
            )}
            {t.label}
          </button>
        ))}
      </div>
      <div className="term mt-3" role="tabpanel">
        <div className="term-head">
          <span className="font-mono text-[11px]" style={{ color: 'var(--muted)' }}>
            {tab.file}
          </span>
          <CopyButton text={tab.code} />
        </div>
        <pre>
          <Highlight code={tab.code} />
        </pre>
      </div>
    </div>
  )
}

function Step({
  n,
  title,
  body,
  last = false,
  children,
}: {
  n: number
  title: string
  body: string
  last?: boolean
  children: ReactNode
}) {
  return (
    <li className="relative grid grid-cols-[26px_minmax(0,1fr)] gap-x-4">
      {!last && (
        <span
          aria-hidden="true"
          className="absolute left-[12.5px] top-8 bottom-0 w-px"
          style={{ background: 'var(--border)' }}
        />
      )}
      <span className="step-num">{n}</span>
      <div className={last ? '' : 'pb-10'}>
        <h3 className="text-[17px] font-medium tracking-[-0.02em] leading-[26px]">{title}</h3>
        <p className="mt-1.5 text-[14.5px] lede max-w-[52ch]">{body}</p>
        {children}
      </div>
    </li>
  )
}

/** Example of what an agent does with the MCP tools. Not a recording. */
function ChatExample() {
  return (
    <div className="halftone">
      <div className="panel p-4 sm:p-5">
        <div className="flex justify-end">
          <p
            className="max-w-[88%] rounded-[14px] rounded-br-[4px] px-4 py-3 text-[14px] leading-[1.55] text-white"
            style={{ background: 'var(--accent)' }}
          >
            Why are the free credits on maya.free3@outlook.com frozen?
          </p>
        </div>

        <div className="mt-5 flex items-center gap-2 text-[13px]" style={{ color: 'var(--muted)' }}>
          <Wrench size={14} />
          <span>
            Called{' '}
            <span className="font-mono text-[12.5px]" style={{ color: 'var(--ink)' }}>
              search_accounts
            </span>{' '}
            and{' '}
            <span className="font-mono text-[12.5px]" style={{ color: 'var(--ink)' }}>
              explain_decision
            </span>
          </span>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="chip chip-risk">score 84</span>
          <span className="chip chip-risk">hold</span>
          <span className="chip">cluster of 5</span>
          <span className="chip">mode: enforce</span>
        </div>

        <div
          className="mt-3 rounded-[10px] border px-3.5 py-3"
          style={{ borderColor: 'var(--border)', background: 'var(--sunken)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13.5px] font-medium">Same card as 2 other accounts</p>
            <span className="font-mono text-[11.5px]" style={{ color: 'var(--accent-ink)' }}>
              strong link
            </span>
          </div>
          <p className="mt-0.5 font-mono text-[12px]" style={{ color: 'var(--muted)' }}>
            card fingerprint · hash 9f2c…e41a
          </p>
        </div>

        <p className="mt-4 text-[14px] leading-[1.7]" style={{ color: 'var(--strong)' }}>
          It shares a card with two accounts in a cluster of five. The oldest one,{' '}
          <span className="font-mono text-[12.5px]">acct_2b91</span>, keeps its credits. A shared
          card is a strong link, so this account&apos;s unspent credits are frozen and go away in 48
          hours unless an appeal is approved. If they appeal and it turns out to be a family card, I
          can approve it with <span className="font-mono text-[12.5px]">approve_appeal</span>. That
          tool asks you first.
        </p>
      </div>
      <p className="mt-3 px-1 text-[12px] text-center" style={{ color: 'var(--muted)' }}>
        Example conversation. The fields come from the explain_decision tool.
      </p>
    </div>
  )
}

export function AgentSetup() {
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-12 lg:gap-14 items-start">
      <div>
        <ol>
          <Step
            n={1}
            title="Add the skills"
            body="Four skills teach your agent to set tierguard up, tune the policy, look into an account and explain a decision in plain words."
          >
            <Tabbed tabs={SKILLS} label="Install the skills" />
          </Step>
          <Step
            n={2}
            title="Connect the MCP server"
            body="It reads your tierguard tables with a read-only scope. Tools that change things, like banning a cluster or approving an appeal, need a second scope and ask you before they run."
            last
          >
            <Tabbed tabs={MCP} label="Connect your agent" />
            <p
              className="mt-3 flex items-center gap-2 text-[13px]"
              style={{ color: 'var(--muted)' }}
            >
              <Check size={14} weight="bold" style={{ color: 'var(--safe)' }} />
              <span>
                Run <span className="chip !text-[11.5px] !py-0">/mcp</span> in Claude Code.
                tierguard should show as connected.
              </span>
            </p>
            <a href="/docs/mcp-setup" className="text-link mt-6">
              All tools and scopes <ArrowUpRight size={13} weight="bold" />
            </a>
          </Step>
        </ol>
      </div>
      <div className="lg:sticky lg:top-24">
        <ChatExample />
      </div>
    </div>
  )
}
