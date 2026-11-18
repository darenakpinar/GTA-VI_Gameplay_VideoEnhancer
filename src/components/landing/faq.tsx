import Link from "next/link";
import { SectionHeader } from "@/components/layout/section";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { UPLOAD_LIMITS } from "@/lib/config/limits";
import { API_BASE_URL } from "@/lib/config/site";
import { formatBytes } from "@/lib/format";

/** True when a processing backend is configured; false in demo mode. Known at build time. */
const LIVE = API_BASE_URL !== null;

const link = "font-medium text-primary underline underline-offset-4 hover:text-[#1d4ed8]";

const FAQ: { id: string; question: string; answer: React.ReactNode }[] = [
  {
    id: "formats",
    question: "Which video formats are supported?",
    answer: (
      <p>
        MP4 files, with H.264 as the preferred codec. Other containers such as MOV, MKV and WebM are
        rejected for now, and MP4 files using a different codec load with a warning. Support will
        widen once the processing backend is in place.
      </p>
    ),
  },
  {
    id: "limits",
    question: "How long and how large can a video be?",
    answer: (
      <p>
        For the first release: up to {UPLOAD_LIMITS.maxDurationSeconds} seconds, up to{" "}
        {formatBytes(UPLOAD_LIMITS.maxFileSizeBytes)}, and an input resolution of up to{" "}
        {UPLOAD_LIMITS.maxLongEdge} × {UPLOAD_LIMITS.maxShortEdge} (portrait clips of the same size
        are fine). These limits reflect the first two GPU servers and are expected to grow.
      </p>
    ),
  },
  {
    id: "processing",
    question: "How does processing work?",
    answer: (
      <>
        <p>
          The planned pipeline validates your clip, prepares its frames, runs AI restoration models
          on dedicated GPU servers, re-encodes the result and makes it available to download.
        </p>
        {LIVE ? (
          <p>
            Today the Studio runs Standard Enhancement: conventional FFmpeg processing (noise
            reduction and Lanczos 2× scaling) on our servers. It does not use an AI model, so it
            cleans and resamples the picture but cannot recover detail that is not in the source.
            AI restoration follows once the GPU workers are connected.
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
            The original and the processed result are deleted automatically after a short retention
            period (24 hours by default; each job shows the exact time), or straight away when you
            remove the job from the Dashboard. Full retention and privacy terms will be published
            before public launch.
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
        Pricing has not been set. The plan is a free trial plus subscription tiers with credits,
        where a job&apos;s cost depends on duration, resolution, enhancement complexity and GPU time.
        See the{" "}
        <Link href="/pricing" className={link}>
          pricing page
        </Link>{" "}
        for the proposed structure.
      </p>
    ),
  },
  {
    id: "token",
    question: "What is $FORGE?",
    answer: (
      <p>
        $FORGE is a planned utility token for the FORGE ecosystem. It has not been issued, it is not
        for sale, and this site has no wallet or trading features. Its proposed uses are described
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
        The interface is available now as a Phase 1 preview. Real enhancement arrives when the GPU
        backend is connected. We have not announced a date, and we would rather not guess at one.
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
        <Accordion type="single" collapsible defaultValue="formats" className="w-full">
          {FAQ.map((item) => (
            <AccordionItem key={item.id} value={item.id} className="border-border">
              <AccordionTrigger className="min-h-14 items-center py-4 text-base font-medium hover:no-underline">
                {item.question}
              </AccordionTrigger>
              <AccordionContent className="pr-8 pb-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                {item.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
