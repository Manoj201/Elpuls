# Elpuls: record of processing (GDPR Art. 30)

Last reviewed: 2026-11-30. Review again when a new data type, provider or AI use is added.
Public version: elpuls.ravenbees.com/privacy (website/src/i18n/locales/*.json → `privacy`).

**Controller:** Manoj Gamachchige (sole developer, App Store trader), manoj.gam201@gmail.com.
No DPO required (no large-scale special-category data, no systematic monitoring).

## Processing activities

| # | Activity | Data | Data subjects | Legal basis | Recipients (processors) | Where | Retention |
|---|---|---|---|---|---|---|---|
| 1 | Run the app, personal prices/plans/tips | Account ID, email (optional), price area, heating, EV/solar, appliances, bill values (fees, markup, company names, kWh), language, timestamps | App users (18+) | Art. 6.1 b (contract) | Google (Firebase Auth, Firestore, Cloud Functions) | Firestore EU (eur3); Functions US (us-central1) | While used; auto-deleted after 12 months unused / 30 days if setup never finished (`cleanupInactiveAccounts`); at once on "Ta bort konto" |
| 2 | Bill / appliance scan | Image or PDF (may show name, address, customer no.; only prices/fees/wattage are requested) | Users who scan | Art. 6.1 b (user's request) | Anthropic Ireland Ltd (Claude API), Google Cloud Functions | Stored in US; Anthropic inference may run in US, Europe, Asia or Australia | Not stored by Elpuls; Anthropic ≤ 30 days, no training (flagged as Usage Policy misuse: up to 2 years, classification scores 7 years; longer if law requires) |
| 3 | Push notifications | Push token, notification settings, language | Users who allow notifications | Art. 6.1 a (consent: iOS permission + per-type switches) | Expo, Apple (APNs), Google | US | Until account deleted or device unregistered (`removeUnregisteredTokens`) |
| 4 | Offers and news by push | As 3 | Users who turned on "Erbjudanden och nyheter" | Art. 6.1 a (opt-in, off by default) | As 3 | US | As 3 |
| 5 | Pro subscription, trials, free periods | Account ID, entitlement, purchase history, campaign marker | Pro users / campaign users | Art. 6.1 b | RevenueCat, Apple (payment, own controller) | US | While account exists; RevenueCat customer deleted with the account |
| 6 | Security, error logs, abuse prevention | Account ID, IP, request metadata; daily scan count (`scanUsage/{uid}`: date + count, max 10 scans/day) | All users | Art. 6.1 f (legitimate interest) | Google Cloud Logging, Firestore | US/EU | Logs 30 days (`_Default` log bucket); scan count overwritten daily, deleted with the account |
| 7 | 18+ confirmation | Timestamp | All users | Art. 6.1 f | Google | EU | With the account |
| 8 | Support email | Name, email, message | People who email us | Art. 6.1 f / b | Google (Gmail) | — | ≤ 12 months after the matter closes |
| 10 | "Bjud in en vän" (referral) | Invite code (`referralCodes/{code}`, `users/{uid}.referralCode`); who invited whom, when, and what each got (`referrals/{friendUid}`: referrer uid, code, time, rewarded flags) | Users who open the invite page or enter a code | Art. 6.1 b (the offer's terms, user's request) | Google (Firestore), RevenueCat (promotional grant) | EU / US | Until either account is deleted (both the friend's and the sharer's records go with each account). The sharer is told only "en vän", never who. Misuse guard: `referralDevices/{sha256(IDFV)}` (no uid, only `usedAt`), Art. 6.1 f (legitimate interest: stop one phone claiming many free months), kept 12 months even after account deletion, removed weekly by `cleanupInactiveAccounts`. `referralStats/{uid}` (reward times for the 6/year cap) and `referralAttempts/{uid}` (10 tries/day) deleted with the account |
| 9 | Backups | Copies of 1, 3, 5, 7 | All users | As the source data | Google (Firestore PITR + daily backup) | EU | PITR 7 days, daily backup 14 days |

No automated decisions with legal or similar effect (Art. 22). No special-category data requested.
Website: no cookies, no analytics, fonts self-hosted, no third-party requests. Hosted on Vercel (IP addresses in server logs). Support email in Gmail.

## AI (EU AI Act)

- Role: deployer of a general-purpose AI model (Claude, Anthropic) via API. No prohibited practice (Art. 5), no high-risk use (Annex III).
- Uses: zone-level price texts (explainer, Din plan summary, outlook summary), reading bill/appliance images on request.
- Transparency (Art. 50): AI text labelled "AI" in the app (`AiNote`) and in the morning push ("AI-sammanfattning:"). Scan results always confirmed by the user before saving.
- AI literacy (Art. 4): the operator knows the limits (errors, no personal data in prompts beyond the scanned image, no training on API data) and reviews AI output in tests (bill scan test set, push/plan test harness).
- The 2–7 day price forecast is a least-squares model on public prices and weather (no personal data).

## Processor agreements (DPA) and transfer safeguards

| Provider | DPA | Transfer safeguard | Status |
|---|---|---|---|
| Google Cloud / Firebase | Cloud Data Processing Addendum, part of the Google Cloud terms | EU-US DPF + SCCs | ✅ 2026-11-30, copy saved |
| Anthropic (Anthropic Ireland Ltd for EEA customers) | DPA (effective 2025-02-24), incorporated into the Commercial Terms | SCCs | ✅ 2026-11-30, copy saved |
| RevenueCat | DPA (effective Nov 2026), "by accepting the Agreement, Customer agrees to this DPA, no separate signature" | SCCs | ✅ 2026-11-30, copy saved |
| Expo | No public DPA found (expo.dev/dpa is 404) | EU-US DPF (check) | ☐ Asked Expo support for their DPA |
| Vercel (website hosting) | DPA covers **Pro and Enterprise plans only**; Hobby is also non-commercial only | EU-US DPF + SCCs | ☐ Upgrade to Pro or move the website (e.g. Firebase Hosting, already under Google's CDPA) |

Copies of the DPAs (PDF, dated 2026-11-30) are kept outside the repo, in the developer's ~/Documents/DSP folder.
| Apple | Own controller for App Store payments; APNs under Apple Developer Agreement | — | ✅ Developer agreement signed |

## Data subject requests

- Deletion: in the app (`deleteMyAccount` → `deleteUserData`). Check logs for `GDPR: RevenueCat customer … NOT deleted` and remove by hand if it appears.
- Access / portability: export `users/{uid}` (+ `appliances`, `pushSubscriptions/{uid}`) and the RevenueCat customer as JSON, send within one month.
- Breach: notify IMY within 72 hours if personal data leaks (imy.se → Anmäl personuppgiftsincident).
