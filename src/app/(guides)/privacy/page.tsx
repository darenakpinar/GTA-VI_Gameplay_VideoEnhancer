import type { Metadata } from "next";
import { GuideSection, ProductGuide } from "@/components/layout/product-guide";
import { API_BASE_URL, CF_WEB_ANALYTICS_TOKEN } from "@/lib/config/site";

// Matches the backend default, FORGE_WALLET_EVENT_RETENTION_DAYS.
const WALLET_RECORD_DAYS = 365;
// Matches the backend default, FORGE_ACCESS_LOG_RETENTION_DAYS.
const ACCESS_LOG_DAYS = 14;

export const metadata: Metadata = { title: "Privacy", description: "How ClipRescue handles previews, uploads, job history, and file removal." };

export default function PrivacyPage() {
  return (
    <ProductGuide title="Privacy" section="Help"
      intro="Where your video goes, how you can access it, and what happens when you remove a job."
      links={[{ href: "/dashboard", label: "Manage your jobs" }, { href: "/how-it-works", label: "How it works" }, { href: "/faq", label: "FAQ" }]}>
      <GuideSection title="Selecting a file">
        <p>The Studio reads the selected clip on your device to display a preview and check its format, size, duration, and dimensions.</p>
      </GuideSection>
      {API_BASE_URL ? <>
        <GuideSection title="Uploads and session access">
          <p>Starting a processing job sends the original video and your export settings to the configured FORGE backend. It stores the input, the job record, and the completed output.</p>
          <p>A guest-session cookie gives your browser access to its jobs. Return with the same browser profile to view progress or download a result. Clearing the cookie loses that access.</p>
        </GuideSection>
        <GuideSection title="Wallet verification for longer clips">
          <p>When you choose holder access, the API uses your public wallet address and a signed message to verify ownership. It checks the FORGE balance through the configured blockchain provider and links the verified address to your browser session for up to 15 minutes. Free clips do not require a wallet.</p>
          <p>To count holders over time, FORGE records your public wallet address, the network, and the time when you connect a wallet and again when verification succeeds. These records do not include your IP address, browser details, or a link to your session or videos, and they are deleted after {WALLET_RECORD_DAYS} days.</p>
        </GuideSection>
        <GuideSection title="Request logs">
          <p>Each request your browser makes to the FORGE API is logged with your IP address, the time, the address requested, and the result. FORGE uses these logs to keep the service secure, stop abuse such as excessive requests, and count visitors. The logs are kept separately from your session, videos, and wallet records, and are deleted after {ACCESS_LOG_DAYS} days.</p>
        </GuideSection>
        <GuideSection title="Retention and removal">
          <p>The default media retention period is 24 hours. Your deployment can use a different period, so check the expiry shown for your result. Job history can remain after the video expires.</p>
          <p>Remove a finished job from the Dashboard to clear it from your history and schedule its files for removal. A source shared by another job can remain while that job needs it.</p>
        </GuideSection>
      </> : <>
        <GuideSection title="Browser demo">
          <p>Demo runs stay on your device. The browser simulates progress and saves a local history entry with the file name, clip details, and settings.</p>
        </GuideSection>
        <GuideSection title="Clearing demo history">
          <p>Open the Dashboard and remove a finished run, or choose Clear finished to remove completed entries together. Your original file stays on your device.</p>
        </GuideSection>
      </>}
      {CF_WEB_ANALYTICS_TOKEN && (
        <GuideSection title="Visitor statistics">
          <p>FORGE counts page views with Cloudflare Web Analytics. It sets no cookies and does not track you across sites. Cloudflare reports aggregate figures such as pages viewed, referring sites, country, and browser type.</p>
        </GuideSection>
      )}
    </ProductGuide>
  );
}
