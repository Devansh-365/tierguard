import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react/dist/ssr'
import { FarmLab } from '../../components/farm/FarmLab'

export const metadata = {
  title: 'Live demo · tierguard',
  description:
    'Play someone farming free credits. Sign up twice from the same laptop, add the same card, and watch tierguard link the accounts and freeze the copy.',
}

export default function DemoPage() {
  return (
    <>
      <section className="pad pt-14 sm:pt-16 pb-10">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-14 gap-y-6 items-end">
          <div>
            <p className="kicker rise">Live demo</p>
            <h1 className="font-pixel hero-title rise mt-5" style={{ ['--i' as string]: 1 }}>
              Farm the <span className="mark">free credits</span>. If you can.
            </h1>
          </div>
          <p className="lede rise text-[16px] max-w-[52ch]" style={{ ['--i' as string]: 2 }}>
            You are Maya, and you want more free credits. Make a first account, then keep coming
            back with new ones and pick how you hide each one. The real engine scores every sign-up,
            links the copies to you and freezes their credits.
          </p>
        </div>
      </section>

      <section className="pad pb-14 sm:pb-16">
        <div className="halftone halftone-wide rise" style={{ ['--i' as string]: 3 }}>
          <FarmLab />
        </div>
      </section>

      <section className="sect pad py-12">
        <div className="grid md:grid-cols-[minmax(0,1fr)_auto] items-center gap-6">
          <div>
            <h2 className="display text-[26px] sm:text-[30px]">Want to know why it linked them?</h2>
            <p className="lede mt-2 text-[15.5px]">
              A shared card, phone or inbox links accounts. A shared laptop or network only adds
              points.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <a href="/#how" className="btn btn-secondary">
              How accounts get linked
            </a>
            <a href="/docs/quickstart/better-auth" className="btn btn-primary">
              Add it to your app <ArrowRight size={14} weight="bold" />
            </a>
          </div>
        </div>
        <a href="/#agents" className="text-link mt-6">
          Or ask your coding agent to set it up <ArrowUpRight size={13} weight="bold" />
        </a>
      </section>
    </>
  )
}
