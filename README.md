# Souq Al-Asli

A prototype marketplace for used automotive parts. Buyers browse listings and
request orders; sellers maintain inventory and respond to orders. Firebase
Authentication and Firestore hold account, listing, and order data.

## Run locally

Use Node.js 20 or newer. Install dependencies with `bun install --frozen-lockfile`
if Bun is available (the repository tracks `bun.lock`), or `npm install`. Then:

```sh
npm run dev
```

Open http://localhost:3000. Set `PORT` to use another port. The app talks to
the Firebase project configured in [`firebase-client.js`](./firebase-client.js);
running locally does **not** create an isolated database. Avoid testing writes
against real user data; use a separate Firebase project for development.

The project serves static HTML with Express. The clean routes in
[`server.js`](./server.js) serve each directory's `code.html`; similarly named
`index.html` files are legacy copies and can differ. The browser loads shared
JavaScript and the Firebase SDK directly; no bundler currently builds the app.

Sellers land on Orders at `/seller_dashboard` (also available at
`/seller_orders`). `/seller_dashboard?view=products` contains inventory and
product entry links (also available at `/seller_products`). The Orders page
displays 10 orders per page; counts and notifications still cover the complete
subscribed order list. The dashboard reads the seller and store names and
address from the seller's account profile; if no profile exists, it uses the
authentication display name for the greeting and links to store details.

Buyer search offers vehicle choices from approved, available inventory and
an Arabic/English parts hierarchy. Existing listings do not have structured
categories, so category filters match common Arabic and English terms in the
listing's part name; unrecognized names remain visible in unfiltered searches.
This is not a fitment guarantee. Vehicle years match the listing's recorded
year exactly.

## Checks

```sh
npm run lint   # syntax-check JavaScript and inline scripts; not a style linter
npm test       # CSV, order display helpers, and HTTP routes, without Firebase writes
npm run build  # runs both checks; produces no build artifacts
```

These checks do **not** test Firebase Authentication, Firestore rules,
transactions, or authenticated browser flows. Test those separately against a
dedicated test project or emulator before release. Do not treat a passing build
as proof that the app is production-ready.

## Firebase and deployment

- [`firebase-client.js`](./firebase-client.js) contains the browser's Firebase
  project configuration. Browser Firebase configuration is public; access is
  controlled by Authentication and Firestore rules, not by hiding the config.
- [`firestore.rules`](./firestore.rules) defines database access. Review and
  test rule changes before deploying them to the intended Firebase project.
  [`firebase.json`](./firebase.json) currently configures rules, not Hosting.
- Enable the required Authentication providers and authorize the host domain
  in Firebase before deploying. Phone numbers are mapped to email/password
  accounts; no SMS verification or normal email-based password recovery is
  provided by this flow.
- The Express server serves static files from the repository directory. Deploy
  only public assets and never place credentials, private data, or sensitive
  files there. Review server and Firestore access controls before inviting real
  users.
- Some storefront content, contact information, and product detail sections are
  demonstration placeholders. Verify them before an actual pilot. Seller PWA
  notifications work while the dashboard is open; background push is not
  implemented.

## CSV import

[`sample_spare_parts_import.csv`](./sample_spare_parts_import.csv) demonstrates
the expected columns and includes one intentionally invalid row. `partName`,
`make`, `model`, and a positive numeric `price` are required; `quantity`, when
provided, must be a positive whole number. Quote fields containing commas,
quotes, or newlines; escape a quote inside a quoted field by doubling it.
Valid rows are imported as pending seller listings.
