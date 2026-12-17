import type { Metadata } from 'next';
import type { ReactElement } from 'react';
import { buildLegalMetadata } from '../../lib/legal-meta';

/**
 * Phase 5.9 — privacy policy template.
 *
 * **DRAFT — needs lawyer review before App Store submission.**
 *
 * Fills the App Privacy disclosures with BiteWorthy's actual data
 * flows (Phases 1–8). The boilerplate sections (retention, privacy
 * rights, children, contact) are written for what we DO collect; if a
 * lawyer adds collection paths we don't yet have, they update both
 * this page AND the App Store privacy questionnaire to match.
 *
 * Legal-remediation Phase 1 (see docs/plans/legal-remediation.md):
 * corrected hosting facts (Hetzner + Neon, not Fly.io), added
 * retention + CCPA-rights + public-information sections, disclosed the
 * waitlist and shareable-filter-link data flows, and made the
 * analytics and deletion wording match what the code actually does.
 *
 * The email subprocessor was corrected to Resend (PR #403 switched
 * production SMTP; this page still named Postmark). Naming the wrong
 * processor is the one drift here with legal weight, so the
 * LAST_UPDATED date moves with it.
 *
 * 2026-10-05: the Anthropic entry used to say the profile is never
 * sent. The chat has sent it with every turn since M4, and now sends
 * the user's saved chat notes too, so the entry says so. It also said
 * reviews are never sent; the chat's review tools read and write them,
 * for any user's chat, not only the author's.
 *
 * 2026-10-06: diner dish-photo submissions — stored without EXIF/GPS,
 * unpublished until a moderator approves them, then optionally credited
 * on the dish page.
 *
 * 2026-10-08: the Meta Pixel (#827) is disclosed. Its limits are enforced
 * in lib/meta-pixel-policy.ts (allowlisted public pages, no query string,
 * no automatic tracking) and pinned by its tests; keep this text and that
 * rule in step. "We do not sell or share" became "do not sell", plus the
 * sharing opt-out, because ad pixels count as sharing under the CCPA.
 *
 * 2026-10-14: WBW-173 — share tokens and other sensitive query/hash
 * params are stripped from the outbound pixel request and event
 * params (`lib/sanitize-url.ts`), not from the address bar (a reload
 * and the login `next=` bounce still need `?p=` / `?profile=`). The
 * opt-out still covers PostHog and Meta.
 *
 * Resolves the Phase 5.5 marketing landing footer's `/privacy`
 * placeholder href.
 */

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://bite-worthy.com';

export const metadata: Metadata = buildLegalMetadata({
  pageTitle: 'Privacy Policy',
  description:
    'How BiteWorthy handles user data: your likes and dislikes, review photos, restaurant visits, and the small list of third-party services we use.',
  path: '/privacy',
  siteUrl: SITE_URL,
});

const LAST_UPDATED = '2026-12-15';

export default function PrivacyPage(): ReactElement {
  return (
    <main className="mx-auto max-w-3xl px-bw-6 pt-bw-12 pb-bw-16">
      <p className="text-bite text-bw-sm font-bold uppercase tracking-[0.2em]">Legal</p>
      <h1 className="mt-bw-3 text-bw-3xl font-bold text-zinc-900 md:text-bw-4xl">Privacy Policy</h1>
      <p className="mt-bw-2 text-bw-sm text-zinc-500">Last updated: {LAST_UPDATED}</p>

      <article className="prose prose-zinc mt-bw-8 max-w-none text-zinc-800">
        <Section title="The short version">
          <p>
            BiteWorthy keeps the data we need to rank menus for you and not much more. We
            don’t sell your personal information. What you like, what you don’t, anything you
            asked never to see, and your reviews are never sent to advertisers. On a few public pages of our website,
            the Meta Pixel tells Meta that a page was viewed or a sign-up happened, so we can
            measure our ads; you can switch that off (see “Your rights and controls”). The list of
            third-party services we use is short and named below. You must be at least 13
            years old to use BiteWorthy.
          </p>
        </Section>

        <Section title="What we collect">
          <ul>
            <li>
              <strong>Account:</strong> email address, hashed password, OAuth identifier (if you
              sign in with Apple or Google), display handle. Optional photo.
            </li>
            <li>
              <strong>Your taste:</strong> the ingredients and tags you like or dislike, any you
              asked never to be shown, and any notes you save for the chat assistant. An account
              set up before December 2026 may also hold a dietary preset (e.g. <em>Celiac</em>) and
              a strictness setting from the earlier version of the app. Stored against your
              account so it follows you across devices.
            </li>
            <li>
              <strong>People you order for:</strong> if you add family members or friends, the name
              you give each one, the ingredients and tags they avoid, and their strictness setting.
              You enter this about them, or bring it in from a filter link they sent you, so only
              add people who are happy for you to, or children
              you are the parent or guardian of. A first name or nickname is enough. It is stored
              against your account only: it is never public, never searchable, and never linked to
              anyone else&apos;s account. The website no longer offers this (since December
              2026); anything saved earlier stays on your account until you delete it.
            </li>
            <li>
              <strong>Scanning a menu without an account:</strong> if you choose &ldquo;continue
              without an account&rdquo;, we create a guest account with no email address or name
              and keep its sign-in token in a first-party cookie for one day. It records that you
              confirmed you are 13 or older and agreed to the Terms, and it owns the restaurant
              you add and the menu photos, PDFs or text you scan, which become part of the shared
              menu graph. Your IP address is used to limit how many guest accounts one connection
              can make in a day.
            </li>
            <li>
              <strong>Likes and dislikes without an account:</strong> if you tell us what you like
              and don&apos;t before signing up, your browser keeps those picks in a first-party
              cookie (the internal ids of the ingredients and tags, nothing else) for up to 180
              days. They are sent to our servers with a menu request so the menu can be ranked, and
              are not saved to any account or profile. The cookie is removed when you save your picks to an account.
              The names of the ingredients you picked are kept in your browser&apos;s local storage
              so the screen can show them; they are never sent anywhere.
            </li>
            <li>
              <strong>Reviews:</strong> the rating, body, and optional photo you submit on a dish.
              Reviews are public — see “What’s public” below. Location and other camera metadata
              (EXIF/GPS) is stripped from the photo before it is saved.
            </li>
            <li>
              <strong>Dish photos:</strong> if you submit a photo of a dish (from the dish page, or
              by offering a review photo), we store the image and whether you confirmed you took it.
              Location metadata is stripped the same way as review photos. A moderator reviews every
              submission before it can appear as the dish photo.
            </li>
            <li>
              <strong>Restaurant visits:</strong> when you open a filtered restaurant page while
              signed in, we record one row per (user, restaurant, day) so you can find it again in{' '}
              <em>My filtered menus</em>. Anonymous browsing creates no such row.
            </li>
            <li>
              <strong>Suggested edits:</strong> if you submit a fix to a dish (e.g. “this actually
              contains dairy”), we keep the suggestion + its decision history for the moderation
              queue.
            </li>
            <li>
              <strong>Waitlist:</strong> if you join the launch waitlist, we store your email
              address so we can tell you when BiteWorthy is available.
            </li>
          </ul>
        </Section>

        <Section title="What we do NOT collect">
          <ul>
            <li>Real name (unless you put it in your display handle).</li>
            <li>Phone number.</li>
            <li>Address or GPS coordinates (we strip location metadata from photos you upload).</li>
            <li>Device fingerprints, advertising IDs, or cross-app tracking signals.</li>
          </ul>
        </Section>

        <Section title="What's public">
          <p>
            Your reviews — the rating, text, and any photo — appear publicly next to your display
            handle on the dish page and on your profile at <em>/u/your-handle</em>. If a moderator
            approves a dish photo you submitted, it can appear as that dish&apos;s photo with a
            small &ldquo;Photo by &lt;your display name&gt;&rdquo; credit. Your{' '}
            <strong>dietary profile is never shown publicly</strong>: what you avoid, your presets,
            your strictness, your taste signals, and the people you order for stay private to your
            account. Be aware that a
            pattern of public reviews can let someone infer your preferences.
          </p>
          <p>
            If you share a filtered menu link, the link itself encodes your avoid-lists and
            strictness so the recipient sees the same filter. It does not include your identity,
            email, or taste signals — but treat a shared link like any private link, since anyone
            who has it can read those filter settings.
          </p>
        </Section>

        <Section title="Where data lives">
          <ul>
            <li>
              <strong>Neon Postgres</strong> (AWS, US East): your account, profile, review text,
              suggestions, and visit history.
            </li>
            <li>
              <strong>Hetzner</strong> (Ashburn, USA): the servers that run the API.
            </li>
            <li>
              <strong>Cloudflare R2</strong>: review photos and diner-submitted dish photos
              (metadata stripped; dish submissions unpublished until a moderator approves them), and
              the cropped per-dish photos that the ingestion pipeline extracts from menu images.
            </li>
            <li>
              <strong>Anthropic</strong>: when a menu is being ingested, the menu image is sent to
              Anthropic Claude for OCR + structuring. The image leaves our servers but is not used
              to train the model. When you use the chat, your messages, your dietary profile, any
              notes you saved for the assistant, and your own reviews when you ask about them
              (including any hidden by moderation) are sent to Anthropic so it can answer. Reviews
              are public, so when anyone asks the chat about a dish, the reviews on it (with the
              reviewer&apos;s username and display name) can be sent to Anthropic too.
            </li>
            <li>
              <strong>Resend</strong>: outbound email (claim verification, password reset). The
              recipient address and message body pass through Resend; we don’t store the message
              itself.
            </li>
            <li>
              <strong>PostHog</strong>: product analytics, and error reports and logs from our own
              servers — the latter two never from your browser or phone, with the request body and
              your IP address removed before they are sent. See “Your rights and controls” for
              exactly what we send from your device and how to opt out.
            </li>
            <li>
              <strong>Meta (Facebook / Meta Platforms, Inc.)</strong>: the Meta Pixel on our website
              measures whether our ads on Facebook and Instagram bring people to BiteWorthy. We
              don’t load Meta’s own script; each pixel event is one request we build ourselves. It
              runs only on public pages (the home page, sign-up, our story, press, updates, and
              restaurant, dish, and city pages), and never on people’s profiles, your
              history, chat, settings, onboarding, or sign-in. It tells Meta that a page was viewed
              and, when you create an account, that a sign-up happened. Each request carries the
              page’s path but never anything after a “?” or “#”, so Meta is never sent which diet
              you filtered by or a shared-filter token. Share tokens, diet presets, keys, emails,
              and similar query or hash parameters are stripped from that pixel request and its
              extra parameters; we do not rewrite the address bar, so a shared filter still applies
              after a reload or after signing in. It also carries the site you came from (only its
              domain, or one of the public pages above), your IP address and browser details, and
              two cookies we set for Meta: a random browser id, and the ad-click id when you arrived
              from a Meta ad. Meta may link that to your Facebook or Instagram account under{' '}
              <a href="https://www.facebook.com/privacy/policy/">Meta’s privacy policy</a>. The
              Pixel respects the same opt-out as PostHog (see below). The mobile app does not use
              the Meta Pixel.
            </li>
          </ul>
        </Section>

        <Section title="How long we keep it">
          <ul>
            <li>
              <strong>Account, your taste & people you order for:</strong> kept for as long
              as your account is open; removed when you delete it (see below). To remove one
              person you saved earlier, email{' '}
              <a href="mailto:privacy@bite-worthy.com">privacy@bite-worthy.com</a> and we will
              delete what you saved about them.
            </li>
            <li>
              <strong>Reviews & suggested edits:</strong> kept as part of the shared menu graph; if
              you delete your account we delete or anonymize them.
            </li>
            <li>
              <strong>Dish photo submissions:</strong> pending, rejected, withdrawn, and
              accepted-but-not-used-as-the-dish-photo submissions are deleted with your account
              (including the stored image). An approved photo that is still the dish photo stays on
              the menu; the byline is anonymized to “a diner”.
            </li>
            <li>
              <strong>Restaurant-visit history:</strong> kept for as long as your account is open.
              After you delete your account it’s removed from active systems within 30 days and
              fully purged within 12 months.
            </li>
          </ul>
        </Section>

        <Section title="Your rights and controls">
          <ul>
            <li>
              <strong>Access / export your data:</strong> email{' '}
              <a href="mailto:privacy@bite-worthy.com">privacy@bite-worthy.com</a> and we’ll send a
              JSON archive within 30 days.
            </li>
            <li>
              <strong>Delete your account:</strong> same email, same window. We remove your personal
              data within 30 days and delete or anonymize your reviews. Some records may be retained
              where the law requires it.
            </li>
            <li>
              <strong>Correct your data:</strong> update your dietary profile any time in the app;
              for anything else, email us and we’ll fix it.
            </li>
            <li>
              <strong>Opt out of analytics:</strong> on web, analytics (PostHog and Meta Pixel) are
              on by default — turn them off with the toggle in <em>/profile/settings</em>, and we
              honor your browser’s Do-Not-Track signal automatically. Either one also turns off the
              Meta Pixel. On mobile, analytics are off by default and only fire if you enable them
              in <em>Settings → Analytics</em>. Funnel events are tied to a random analytics ID,{' '}
              <strong>not to your account</strong> — signing in does not connect them to your
              identity. What they carry is deliberately narrow: <em>menu_filtered</em> sends the
              restaurant, how many items were visible or hidden, and which <em>kind</em> of filter
              was applied — not the filter itself. Toggling strictness on a menu sends the before
              and after value. Saving your dietary profile sends only that it happened, never the
              preset, the strictness, or how much you avoid — that association is the one we most
              want to avoid making. We never send review text, your email, or your specific
              avoid-lists. Page views send the page’s address with the part after the “?” removed,
              and without which diet page you opened or whose profile you viewed. Like every event,
              they also carry that random analytics ID and basic browser and device details
              (browser, OS, screen size, approximate location from your IP), and the domain of the
              site that sent you. We don’t record what you click or type, and we don’t record your
              session.
            </li>
            <li>
              <strong>We do not sell</strong> your personal information. The Meta Pixel described
              above sends Meta limited website activity for advertising, which California law counts
              as “sharing”. To opt out of that sharing, turn off analytics in{' '}
              <em>/profile/settings</em>, or use a browser that sends Global Privacy Control or
              Do-Not-Track: we honor each of them, and any one switches the pixel off. We will not
              discriminate against you for exercising any of these rights.
            </li>
          </ul>
          <p>
            BiteWorthy is available in the United States at launch. If you’re in the EU or UK,
            additional rights may apply — contact us and we’ll honor them.
          </p>
        </Section>

        <Section title="Children">
          <p>
            BiteWorthy is for diners choosing what to order. You must be
            at least 13 to create an account. If we learn we’ve collected personal data from a child
            under 13, we delete it. BiteWorthy is not directed at children under 13. A parent or
            guardian may save what their own child avoids under “People you order for”; that
            information sits in the adult&apos;s account, the child has no account, and the adult
            can delete it at any time.
          </p>
        </Section>

        <Section title="Changes">
          <p>
            We’ll update the date at the top when this page changes. Material changes get a
            highlighted note on the homepage and an email to active accounts.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Email <a href="mailto:privacy@bite-worthy.com">privacy@bite-worthy.com</a> for anything
            in this policy, including data access, deletion, or correction requests. For copyright
            takedowns, see <a href="/terms#copyright">Terms § Copyright & DMCA</a>.
          </p>
        </Section>
      </article>
    </main>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: ReactElement | ReactElement[];
}): ReactElement {
  return (
    <section className="mt-bw-8">
      <h2 className="text-bw-xl font-bold text-zinc-900">{title}</h2>
      <div className="mt-bw-3">{children}</div>
    </section>
  );
}
