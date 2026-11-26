import Link from "next/link";
import { SectionHeader } from "@/components/layout/section";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { FREE_CLIP_SECONDS, UPLOAD_LIMITS } from "@/lib/config/limits";
import { API_BASE_URL } from "@/lib/config/site";
import { formatBytes } from "@/lib/format";

/** True when a processing backend is configured; false in demo mode. Known at build time. */
const LIVE = API_BASE_URL !== null;

const link = "font-medium text-primary underline underline-offset-4 hover:text-primary-hover";

const FAQ: { id: string; question: string; answer: React.ReactNode }[] = [
  {
    id: "formats",
    question: "Which video formats are supported?",
    answer: (
      <p>
        Choose an MP4 file with H.264 video. For capture settings and resolution limits by mode, see{" "}
        <Link href="/supported-formats" className={link}>Supported formats</Link>.
      </p>
    ),
  },
  {
    id: "limits",
    question: "How long and how large can a video be?",
    answer: (
      <p>
        Clips can be up to {UPLOAD_LIMITS.maxDurationSeconds} seconds and {formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)}.
        The standard input limit is {UPLOAD_LIMITS.maxLongEdge} × {UPLOAD_LIMITS.maxShortEdge}, including
        the portrait equivalent. Gameplay Studio lists additional sizes supported by its workers.
      </p>
    ),
  },
  {
    id: "processing",
    question: "How does processing work?",
    answer: (
      <>
        <p>
          Gameplay Studio uses AI frame interpolation to produce smoother motion when a qualified GPU
          worker is online. Standard Enhancer uses FFmpeg to reduce noise and upscale the picture.
        </p>
        {LIVE ? (
          <p>
            Choose an available mode, submit your clip, then open the Dashboard to follow the job and download
            the finished file. The <Link href="/technology" className={link}>Technology guide</Link> explains both modes.
          </p>
        ) : (
          <p>
            Today the Studio runs in demo mode. It walks through those same stages on a timer, but no
            AI enhancement is performed and no enhanced file is produced.
          </p>
        )}
      </>
    ),
  },
  {
    id: "privacy",
    question: "What happens to my videos?",
    answer: (
      LIVE ? (
        <>
          <p>
            To process a video, the Studio uploads it to the FORGE server. It is stored privately
            and can only be reached from the browser session that uploaded it. There are no accounts
            yet, so that access is tied to a cookie in your browser.
          </p>
          <p>
            Media expires after a configurable period, 24 hours by default. See{" "}
            <Link href="/privacy" className={link}>Privacy</Link> for session access, retention, and removal.
          </p>
        </>
      ) : (
      <>
        <p>
          In this preview your video never leaves your device. It is read by your browser to show a
          preview and its metadata, and nothing is uploaded or stored on a server. Only a short
          record of each demo run (file name, size, dimensions, settings) is kept in your
          browser&apos;s local storage, and you can clear it from the Dashboard.
        </p>
        <p>
          When real processing launches, videos will need to be uploaded to FORGE servers. We will
          publish retention and privacy terms before that happens.
        </p>
      </>
      )
    ),
  },
  {
    id: "pricing",
    question: "How much will it cost?",
    answer: (
      <p>
        Each clip up to and including {FREE_CLIP_SECONDS} seconds is free. For longer exports, connect a wallet
        that meets the FORGE balance requirement. Check <Link href="/pricing" className={link}>Pricing</Link> for holder access availability.
      </p>
    ),
  },
  {
    id: "token",
    question: "What is $FORGE?",
    answer: (
      <p>
        FORGE is the token used to qualify for longer clip exports. Its planned uses are described
        on the{" "}
        <Link href="/ecosystem" className={link}>
          ecosystem page
        </Link>
        . Nothing there is financial advice or a promise of future value.
      </p>
    ),
  },
  {
    id: "availability",
    question: "When will ClipRescue be available?",
    answer: (
      <p>
        You can open the Studio now. {LIVE
          ? "The Studio shows which export modes its connected workers can run for your clip."
          : "This installation runs the browser demo, where you can try the workflow with a local clip."}
      </p>
    ),
  },
];

export function Faq() {
  return (
    <section id="faq" className="scroll-mt-20 border-t border-border-tint bg-card">
      <div className="container-page grid gap-10 py-20 sm:py-28 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <SectionHeader
          eyebrow="FAQ"
          title="Questions, answered plainly"
          description="What works today, what is planned, and what we have not decided yet."
        />
        <FaqQuestions />
      </div>
    </section>
  );
}

export function FaqQuestions() {
  return (
    <Accordion type="single" collapsible defaultValue="formats" className="w-full">
      {FAQ.map((item) => (
        <AccordionItem data-agent-ledge key={item.id} value={item.id} className="border-border">
          <AccordionTrigger className="min-h-14 items-center py-4 text-base font-medium hover:no-underline">
            {item.question}
          </AccordionTrigger>
          <AccordionContent className="pr-8 pb-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
            {item.answer}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
