import Link from 'next/link'

export default function HomePage() {
  return (
    <main
      style={{
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
        maxWidth: 760,
        margin: '0 auto',
        padding: '64px 24px',
      }}
    >
      <h1 style={{ fontSize: 40, fontWeight: 700, letterSpacing: '-0.02em', marginBottom: 16 }}>
        freemium-guard
      </h1>
      <p style={{ fontSize: 20, color: '#555', marginBottom: 32, lineHeight: 1.6 }}>
        freemium-guard classifies sign-up events by abuse risk and blocks suspicious accounts before
        they consume your free tier. It runs in your own Postgres database and ships as MIT-licensed
        source code. Adapters exist for Better Auth, Auth.js, Supabase, Clerk, Express, and any HTTP
        backend.
      </p>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' as const }}>
        <Link
          href="/docs"
          style={{
            display: 'inline-block',
            background: '#2f5d50',
            color: '#fff',
            padding: '12px 24px',
            borderRadius: 8,
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          Read the docs
        </Link>
        <Link
          href="/docs/quickstart/better-auth"
          style={{
            display: 'inline-block',
            border: '1px solid #ccc',
            color: '#333',
            padding: '12px 24px',
            borderRadius: 8,
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          Quickstart
        </Link>
      </div>
    </main>
  )
}
