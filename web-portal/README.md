# ScenARy Web Portal

The React portal provides read-only content browsing for administrators, AR curation for Curators, and assigned-institution VR model uploads and review for internal ScenARy Designers. Each Curator account can manage multiple landmarks under its institution. Published AR and VR content is released as a pair. The separate **ScenARy Mobile** app consumes published content from Firebase.

## Run locally

From the website repository root, install the locked dependencies and start Vite.

```powershell
cd web-portal
npm ci
npm run dev
```

Sign in with an Admin, Curator, or Designer account. Admins create Curator accounts after reviewing collaboration proposals and email a password setup link. New Designer accounts are assigned to one or more institutions and can access only their assigned institution's workspace data. The Unity app source is not included in this repository, so mobile preview access still needs to be enforced by the mobile client and Firestore rules. The shared Firebase client configuration is in [src/lib/firebase.js](src/lib/firebase.js). Run `npm run build` from `web-portal` to build into `dist/`, or run `npm run preview` to serve that build locally.

The public **Propose a Collab** page is for new cultural-site Curators. It collects a contact name, organization/title, site name, and brief description, then opens a prefilled email; applicants attach verification documents in their email client. It does not create an account. **Start Building** is the login entry point for approved Curators.

### Password setup email handler

The Firebase-hosted `/__/auth/action` page cannot be styled by the portal. The portal includes a themed handler at `/auth/action`; deploy Hosting, then set the Password reset template's custom action URL in Firebase Authentication to `https://scenary-4f022.web.app/auth/action`. Add the deployed portal domain to Authentication's authorized domains. Password setup emails include a Login continuation URL and the handler returns users there after a successful reset.

## Export, upload, and publish an interactive tour

1. Set up the site and its Points of Interest (POIs). Link ready AR content to the site or its POIs.
2. In the **Model Creator Workspace**, select the institution and site. Upload a textured GLB, verify the preview, and place the visitor starting point.
3. Pick a ready POI and place its marker on the model. Repeat for other POIs, then review the destination and submit. A GLB without POI markers can also be submitted for review.
4. For a tour already authored in Unity, choose **Import a tour from Unity** and select the exported ZIP containing `model.glb` and `tour.json`. The workspace can export the current site's POI catalog for that Unity workflow.
5. The submission records Model Creator approval. The Curator verifies the model and publishes it with the ready AR content.

The portal stores the GLB in Firebase Storage and the object-to-POI links in Firestore. Mobile builds that support interactive tours use those links to show distance indicators and open a POI's published Information, Fun Facts, and Quiz content.

## Interactive tours checkpoint

Local checks covered Unity ZIP parsing and the approval and replacement flow with simulated Firebase data. The live Firebase check confirmed that Fort San Pedro has a published GLB and AR POIs with published content. The production ZIP upload through Android playback still needs an end-to-end test. Firestore allowed public writes at the time of the check. Restrict access before a production release.

The AI guide opens inside the AR and VR viewers in **ScenARy Mobile** and connects to the separate **ScenARy AI** backend.

## Project structure

| Path | Purpose |
|---|---|
| `src/pages/` | Landing, authentication, institution, and admin screens |
| `src/components/` | Shared components and layouts |
| `src/context/` | Authentication and session state |
| `src/lib/` | Firebase access and shared content helpers |
| `src/styles/` | Global design tokens and base styles. Components also use CSS Modules. |
| `public/` | Static assets, including the transparent ScenARy mark |

## AR plaque images for POIs

POIs can optionally store an AR image target and its measured real-world width:

- `markerImageUrl` (string): Firebase Storage download URL for a tightly cropped, straight-on plaque photo.
- `markerWidthMeters` (number): plaque width in metres, such as `0.30` for 30 cm.
- `markerStoragePath` (string): Storage object path used by the portal when replacing or removing the image.

Admins can manage them from **POI Management**; institutions can use **POIs**. Uploading a plaque image and entering its width saves both fields to the POI document. Plaque images are stored under `markers/{institutionId}/`. The separate POI location image remains unchanged.

The separate ScenARy Mobile Unity project uses these fields in its AR plaque scanner. After editing a test POI, use an ARCore-capable Android phone to check the site QR, stop selection, and plaque scan.

## Institution content limits

Curators create AR Information, Quiz, and Fun Fact content and assign it to landmarks or POIs. Internal Designers can preview drafts and upload a VR model for an assigned landmark after complete AR content is available there. Designer submission and Curator verification are both recorded; Curator approval atomically publishes the landmark's ready AR drafts with its VR model. A quiz can contain multiple true/false or multiple-choice questions and save shuffle settings. VR models belong to landmarks. Existing legacy model type names are normalized to **VR Model** in the portal.

## Curator landmark setup and floor plans

The Curator sidebar's **Active landmark** selector is shared across Curator pages and remembered per user and institution. New or incomplete landmarks are guided through a required, data-verified setup sequence; navigation stays locked to the current step until saved data satisfies it. An Admin may create the landmark and set its details and map pin before onboarding begins, so a Curator can correctly start at the next incomplete step. Curator-facing labels use **site**, **visitor stop**, and **visitor information** for the underlying landmark, POI, and content concepts. Setup covers site details, published whole-site information, a visitor stop with a location photo and plaque/sign photo plus its measured width, published stop information, a site map with a stop marker, Designer-submitted and Curator-approved 3D content, and site publishing. During the visitor-stop step, Visitor Information remains available so the Curator can create and publish Information, Fun Fact, and Quiz items before returning to Visitor Stops. The stop cannot be published until both photos, the plaque/sign width, and all three published information types are present. Stop information already assigned to a visitor stop cannot be assigned to another stop. Logout and administrator-help guidance remain available while locked.

New floor plans are stored at `landmarkFloorPlans/{landmarkId}` with both `institutionId` and `landmarkId`. POI pin positions identify their plan through `floorPlanLandmarkId`; legacy positions without that field are shown only with the legacy `floorPlans/{institutionId}` image. If no landmark-specific plan exists, the portal continues to display that institution-level plan as a fallback. The public `/institution-map/{institutionId}` view lets visitors switch between the institution's landmarks. Generated tours retain the legacy `floorPlan` URL while also exposing `floorPlansByLandmark`. Deploy Firestore rules that authorize reads and writes to the new collection for the correct institution; client-side filtering is not an authorization boundary.

## Testing temporary site access

Site-access passes can be granted for a one-minute test or 24 hours. One-minute test passes do not add revenue.

Each institution can store its 24-hour pass price as `dayPassPriceCentavos` on `institutions/{institutionId}`. The value is an integer number of PHP centavos (for example, ₱50.00 is `5000`). A day pass cannot be granted until a price is configured.

Admin-granted day passes add a record to `siteAccess/{institutionId}/transactions/{transactionId}` with `amountCentavos`, `currency`, `durationMs`, `type`, `source`, `userId`, and creation metadata. User Management shows the selected site's revenue. These entries represent admin-granted pass value; they are not verified payment receipts. Phone purchases are not included until a trusted payment integration writes verified transactions using the same ledger.

The institution dashboard and analytics page read the transaction subcollection for the signed-in user's `institutionId`. Deployed Firestore rules must independently restrict each institution to its own transaction subcollection; filtering the path in the client is not an authorization boundary.

### Persisting expired status

The scheduled `expireSiteAccessPasses` Cloud Function checks paid passes every minute and changes expired records at `siteAccess/{institutionId}/users/{userId}` to `status: "expired"`. The admin page listens to Firestore updates and shows the persisted status. The function is in `functions/` and needs Cloud Scheduler enabled and the Firebase project on the Blaze plan.

Deploy the composite index first and wait for it to finish building, then deploy the function:

```powershell
firebase deploy --only firestore:indexes
firebase deploy --only functions:expireSiteAccessPasses
```

Check [Firebase pricing](https://firebase.google.com/pricing) before deploying the scheduler. The function updates the stored status on its next run. The mobile app also checks the pass's `expiresAt` when granting access. Pass purchases currently use the demo flow.

## User analytics data contract

The analytics screens read two Firestore collections. They are intentionally read-only until the phone app or a trusted backend begins writing data:

- `userAnalytics/{userId}`: `userId`, `institutionId`, `displayName` or `email`, `interactionCount`, `ratingCount`, `ratingTotal`, `commentCount`, and `lastInteractionAt`. Quiz metrics may use `quizTotalScore` (total correct answers) with `quizTotalQuestions`, or legacy `quizScoreTotal` (percentage points) with `quizAttempts`. Other optional metrics are `clickCount`, `sessionCount`, and `totalSessionDurationSeconds`.
- `userAnalytics/{userId}/buttonClicks/{landmarkId}`: `institutionId`, `landmarkId`, `arClicks`, `vrClicks`, `quizClicks`, and `lastClickAt`.
- `userAnalytics/{userId}/quizStats/{landmarkId}`: `institutionId`, `landmarkId`, `quizzesTaken`, `totalQuestions`, `totalScore` (correct answers across attempts), `score`, `attemptedAt`, and `lastAttemptAt`.
- `userAnalytics/{userId}/landmarkSessions/{landmarkId}`: `institutionId`, `landmarkId`, `sessionCount`, `totalSessionSeconds`, `lastSessionDurationSeconds`, and `lastSessionAt`.

The phone app writes one `buttonClicks`, `quizStats`, and `landmarkSessions` row per visitor per landmark, so the institution Analytics page splits visitor activity by the Active Site. Rows written before December 2026 are keyed by `{institutionId}` and have no `landmarkId`; they, and the `userAnalytics/{userId}` summary (sessions may be stored as `totalSessionSeconds`), count only toward institution-wide totals.
- `feedback/{feedbackId}`: `userId`, `institutionId`, optional `landmarkId` or `contentId`, `rating` from 1 to 5, optional `comment`, and `createdAt`.

The summary document is the cached reporting layer. A later phone integration can batch events locally and update this summary periodically, while submitting feedback as individual records. For stronger trust, move those writes behind a Firebase Cloud Function before treating the values as audit data.

The portal combines the optional click and quiz subcollections with the cached summary, while keeping `interactionCount` distinct from the AR, VR, and quiz button-click totals. It derives per-user rating average, quiz accuracy from score/question totals when available, legacy quiz average from percentage points per attempt, clicks per session, and average session duration. Session summaries may use `totalSessionDurationSeconds` or `totalSessionSeconds`, and `lastSessionAt` is used as the latest activity time when present. Existing summary documents remain valid when the detailed metrics are absent.

## Audit actions

Audit records are stored in `auditLogs` with `actorId`, `actorRole`, `action`, `entityType`, `entityId`, `metadata`, `source`, and `createdAt`. The portal records:

- `auth.login`, `auth.logout`
- `user.created`, `user.updated`, `user.banned`, `user.unbanned`
- `institution.created`, `institution.updated`, `institution.deleted`
- `content.created`, `content.updated`, `content.model-uploaded`, `content.developer-approved`, `content.curator-approved`
- `collaboration.message.created`
- `feedback.deleted`
- `analytics.viewed`

The portal also records Designer model uploads and approvals, Curator verification, and landmark discussion messages with attachment names. A complete audit trail still requires every write path, including mobile clients and trusted backend jobs, to write corresponding records.

## Collaboration and access control

Each landmark has a Designer / Curator discussion thread for coordination and attachments. Designers can open floor plans and site/POI images already uploaded by Curators from the selected institution and landmark. Chat attachments are stored under `collaboration-files/{institutionId}/{landmarkId}/`. The project has a Storage rules file, but no checked-in Firestore rules file; configure and deploy Firestore rules in Firebase before production so users can only read or write records for their assigned institution. Client-side route checks are not an authorization boundary.
