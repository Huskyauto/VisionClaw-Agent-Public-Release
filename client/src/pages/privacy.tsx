import { useLocation } from "wouter";
import { SeoHead } from "@/components/seo-head";
import { Button } from "@/components/ui/button";
import { Cpu, ArrowLeft } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { useSiteConfig } from "@/hooks/use-site-config";

export default function PrivacyPage() {
  const [, navigate] = useLocation();
  const { config } = useSiteConfig();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SeoHead
        title={`Privacy Policy — ${config.platformName}`}
        description={`${config.platformName} privacy policy. Learn how we collect, use, and protect your data. Essential cookies only, no tracking or advertising.`}
        canonical=""
      />
      <nav className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="max-w-4xl mx-auto px-6 flex items-center justify-between gap-4 h-14">
          <button
            onClick={() => navigate("/landing")}
            className="flex items-center gap-2 hover:opacity-80 transition-opacity"
            data-testid="button-privacy-back"
          >
            <ArrowLeft className="w-4 h-4" />
            <Cpu className="w-5 h-5 text-primary" />
            <span className="font-bold text-lg">{config.platformName}</span>
          </button>
          <ThemeToggle />
        </div>
      </nav>

      <div className="max-w-4xl mx-auto px-6 py-12">
        <h1 className="text-3xl font-bold mb-2" data-testid="text-privacy-title">Privacy Policy</h1>
        <p className="text-sm text-muted-foreground mb-8">Last updated: December 19, 2026</p>

        <div className="prose prose-sm dark:prose-invert max-w-none space-y-6">
          <section>
            <h2 className="text-xl font-semibold mb-3">1. Introduction</h2>
            <p className="text-muted-foreground leading-relaxed">
              {config.companyLegal} ("we," "us," or "our") operates {config.platformName} ("the Service"). This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our Service. Please read this policy carefully.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">2. Information We Collect</h2>
            <h3 className="text-lg font-medium mt-4 mb-2">Account Information</h3>
            <p className="text-muted-foreground leading-relaxed">
              When you create an account, we collect your name, email address, and authentication credentials. If you sign in through a third-party provider (Google, Apple, GitHub via Replit), we receive your name, email, and profile information from that provider.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Usage Data</h3>
            <p className="text-muted-foreground leading-relaxed">
              We collect information about how you interact with the Service, including conversation content, tool usage, feature usage patterns, and session duration. This data is used to provide and improve the Service.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">AI Interaction Data</h3>
            <p className="text-muted-foreground leading-relaxed">
              Messages you send to and receive from AI agents are stored to maintain conversation history, enable memory features, and improve the Service. This includes text, voice transcriptions, and any files you upload.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Payment Information</h3>
            <p className="text-muted-foreground leading-relaxed">
              Payment processing is handled by third-party processors. Card and subscription payments are processed by Stripe; cryptocurrency payments are processed by Coinbase Commerce. We do not store your complete credit card details or wallet private keys. These processors may collect and store your payment details in accordance with their own privacy policies. We retain transaction records (amounts, dates, and processor transaction identifiers) for billing, accounting, and legal compliance.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Connected Account Data (Integrations)</h3>
            <p className="text-muted-foreground leading-relaxed">
              If you choose to connect third-party accounts — such as Google (Gmail, Google Drive, Google Calendar, Google Sheets) or Microsoft (Outlook, OneDrive) — we access the data those integrations require to perform the actions you request, such as reading and sending email, managing calendar events, and reading or writing files. Access is granted through OAuth; we store the authorization tokens securely and never see your account password. We access connected-account data only to perform the tasks you direct the Service to perform, and you may revoke access at any time from your Google or Microsoft account settings or from within the Service.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Messaging Channels and Email</h3>
            <p className="text-muted-foreground leading-relaxed">
              If you interact with the Service through external messaging channels — Telegram, Discord, WhatsApp, or X (Twitter) — the messages you exchange over those channels are processed by the respective platform under its own privacy policy, and message content is stored by us as part of your conversation history. Inbound and outbound email handled by the Service is processed through AgentMail, our email delivery provider. Use of these channels is optional; if you do not connect or message us through them, no data flows through those providers.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Uploaded Files</h3>
            <p className="text-muted-foreground leading-relaxed">
              Files you upload to the Service (documents, images, audio, video, and other content) are stored so the Service can process them, generate deliverables, and make them available to you. Uploaded files are subject to the same tenant isolation, retention, and deletion rules as your other data.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Voice Data</h3>
            <p className="text-muted-foreground leading-relaxed">
              If you use voice features, your audio may be transcribed and processed to generate responses, and text may be converted to speech using third-party voice synthesis providers (including ElevenLabs). Voice transcriptions are stored as part of your conversation history.
            </p>
            <h3 className="text-lg font-medium mt-4 mb-2">Meta AI Glasses Companion App (Camera, Audio &amp; Display)</h3>
            <p className="text-muted-foreground leading-relaxed">
              If you use the VisionClaw Android companion app with Meta AI glasses, live camera frames (at approximately 1 frame per second) and microphone audio are captured only while you explicitly start an active AI session and never in the background or while idle. Live frames and audio are streamed directly from your phone over encrypted TLS to your configured Google Gemini Live API session for real-time visual and spoken assistance and are not recorded, archived, or stored on VisionClaw servers. VisionClaw does not perform biometric identification or facial recognition on camera frames. Only the structured tool requests you initiate during a session (such as web search, calendar, inbox, or memory lookup) are sent over authenticated HTTPS to your VisionClaw workspace, and brief text status or result cards may be displayed on supported glasses lenses. You may stop capture at any time using the in-app Stop AI or Disconnect buttons, and you may revoke glasses permissions or unregister the app at any time inside the Meta AI app.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">3. How We Use Your Information</h2>
            <ul className="list-disc pl-6 text-muted-foreground space-y-1 mt-2">
              <li>To provide, maintain, and improve the Service</li>
              <li>To process your transactions and manage your subscription</li>
              <li>To maintain conversation history and AI memory features</li>
              <li>To send you service-related communications</li>
              <li>To monitor usage patterns and enforce usage limits</li>
              <li>To detect and prevent fraud, abuse, and security issues</li>
              <li>To comply with legal obligations</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">4. AI Processing and Third-Party Providers</h2>
            <p className="text-muted-foreground leading-relaxed mb-3">
              The optional owner-only Claude Fable 5.2 escalation uses Anthropic's direct API.
              This model requires 30-day provider retention and is not a zero-data-retention
              option. It is not an automatic customer route; selecting it does not authorize
              forwarding sensitive customer material.
            </p>
            <p className="text-muted-foreground leading-relaxed">
              To provide AI capabilities, your messages, uploaded files, and other content you submit may be processed by third-party AI providers including OpenAI, Anthropic, Google (Gemini), xAI, and additional models accessed through OpenRouter. Voice synthesis is provided by ElevenLabs. These providers process your data according to their respective privacy policies and data processing agreements. We select providers that offer appropriate data protection standards. Your conversation data is sent to these providers for processing and is not used to train their models outside of what their standard policies allow. If you connect your own AI provider API keys (BYOK), your requests are sent directly to your chosen provider under your own agreement with that provider.
            </p>
            <p className="text-muted-foreground leading-relaxed mt-3">
              A summary of our third-party processors: <strong>Stripe</strong> and <strong>Coinbase Commerce</strong> (payments); <strong>OpenAI, Anthropic, Google, xAI, OpenRouter</strong> (AI processing); <strong>ElevenLabs</strong> (voice synthesis); <strong>Google and Microsoft</strong> (optional account integrations you connect); <strong>AgentMail</strong> (email delivery); <strong>Telegram, Discord, WhatsApp, and X (Twitter)</strong> (optional messaging channels you use to reach the Service); <strong>Replit</strong> (hosting and infrastructure).
            </p>
            <p className="text-muted-foreground leading-relaxed mt-3">
              Optional owner-enabled AI connections include <strong>GitHub Copilot</strong>, <strong>Standard Compute</strong>,
              <strong> Profundo</strong> and <strong>Openference</strong>. Requests sent through these connections
              are processed under the provider's account terms and privacy policy. Copilot receives only the explicit
              owner-authored question, without repository tools or automatically attached customer context.
              Owner jury recovery may send the relevant requested research prompt to the configured subscription provider;
              it is not enabled for ordinary customer traffic. Do not include credentials or customer-private information
              in an owner-approved external request.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">5. Data Storage and Security</h2>
            <p className="text-muted-foreground leading-relaxed">
              Your data is stored in secure PostgreSQL databases hosted on Replit's infrastructure. We implement industry-standard security measures including encrypted connections, secure authentication (PBKDF2-SHA512 password hashing), and access controls. However, no method of transmission over the Internet is 100% secure, and we cannot guarantee absolute security.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">6. Multi-Tenant Isolation</h2>
            <p className="text-muted-foreground leading-relaxed">
              The Service operates as a multi-tenant platform. Your data is logically isolated from other users' data through tenant-based access controls. Each user can only access their own conversations, memories, and settings.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">7. Data Retention</h2>
            <p className="text-muted-foreground leading-relaxed">
              We retain your data for as long as your account is active or as needed to provide the Service. Conversation history, memories, and other user-generated content are retained until you delete them or close your account. Upon account deletion, we will delete your personal data within 30 days, except where we are required to retain it for legal or legitimate business purposes.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">8. Your Rights</h2>
            <p className="text-muted-foreground leading-relaxed">Depending on your location, you may have the following rights:</p>
            <ul className="list-disc pl-6 text-muted-foreground space-y-1 mt-2">
              <li><strong>Access:</strong> Request a copy of your personal data</li>
              <li><strong>Correction:</strong> Request correction of inaccurate data</li>
              <li><strong>Deletion:</strong> Request deletion of your personal data</li>
              <li><strong>Export:</strong> Request a machine-readable copy of your data</li>
              <li><strong>Opt-out:</strong> Opt out of certain data processing activities</li>
            </ul>
            <p className="text-muted-foreground leading-relaxed mt-2">
              To exercise any of these rights, contact us through the <button onClick={() => navigate("/contact")} className="text-primary hover:underline">contact page</button>.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">9. Cookies and Tracking</h2>
            <p className="text-muted-foreground leading-relaxed">
              We use session cookies to maintain your authentication state. We do not use third-party tracking cookies or advertising trackers. Essential cookies are required for the Service to function properly.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">10. Children's Privacy</h2>
            <p className="text-muted-foreground leading-relaxed">
              The Service is not intended for children under 13 years of age. We do not knowingly collect personal information from children under 13. If we learn that we have collected information from a child under 13, we will delete that information promptly.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">11. Changes to This Policy</h2>
            <p className="text-muted-foreground leading-relaxed">
              We may update this Privacy Policy from time to time. We will notify you of material changes by posting the updated policy on this page with a revised date. Your continued use of the Service after changes are posted constitutes your acceptance of the revised policy.
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-3">12. Contact Us</h2>
            <p className="text-muted-foreground leading-relaxed">
              If you have questions about this Privacy Policy or our data practices, please contact us at:
            </p>
            <div className="mt-2 text-muted-foreground">
              <p>Visit our <button onClick={() => navigate("/contact")} className="text-primary hover:underline">contact page</button> to reach us.</p>
            </div>
          </section>
        </div>

        <div className="mt-12 pt-8 border-t border-border">
          <Button variant="outline" onClick={() => navigate("/landing")} data-testid="button-privacy-back-bottom">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Home
          </Button>
        </div>
      </div>
    </div>
  );
}
