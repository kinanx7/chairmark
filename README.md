# ChairMark

ChairMark gives each barber its own record with named chairs, assigned managers, and printable check-in signs. Members sign in with a verified email and password or a Saudi mobile number verified by SMS. Customers enter their name on their first sign-in. Verified email addresses and mobile numbers determine chair manager access. The verified owner email opens the owner dashboard.

## Run the website locally

Install Node.js 24.12 or newer and run `npm ci` and `npm run dev`. Open the URL printed by Vite. The website uses the live Firebase project in `.env.local`. The language selector offers English, Arabic, and Bangla on phones and desktops. Arabic uses a right-to-left layout.

1. Choose **Email → Create account** and verify the address from your inbox. Use **Forgot password?** to set a password for an account created with the previous email-link sign-in.
2. In **Barbers & chairs**, add a barber, set up a chair, and assign its manager by email address or Saudi mobile number.
3. Open **Edit chair** to set how many approved visits earn a free haircut at that chair. **Loyalty settings** sets the default for new chairs.
4. Open **QR code → Print chair sign** to print the barber and chair details with the check-in code. Print from the published site or enter its HTTPS URL in the local QR dialog. Customers can use their phone camera or the **Scan QR code** button in the app.
5. Use **Awaiting payment** or **Paid** on a chair to record a payment and start a new 30-day term. **Set days** starts a new term for the number of days you enter. The button turns red when the term expires. Use **Suspend** to pause new check-ins, free haircut requests, and reservations for that chair. The chair manager sees a renewal alert. Recording a payment reactivates the same printed QR code.

## Deploy to Firebase and GitHub Pages

1. Create or select a dedicated Firebase project and link Cloud Billing on the Blaze plan. Register a Web app and copy its API key, auth domain, project ID, and app ID. Create the default **Realtime Database** in locked mode in Belgium (`europe-west1`) to match the Cloud Functions region. [Firebase phone authentication requirements](https://firebase.google.com/docs/auth/faq-and-troubleshooting) · [Realtime Database locations](https://firebase.google.com/docs/database/locations)
2. In Firebase Authentication, enable **Phone** and **Email/Password**. Under **Authentication → Settings**, require a password of at least eight characters with an uppercase letter, allow SMS to **Saudi Arabia (SA)**, and add the site’s hostname (for example, `your-account.github.io`) to **Authorized domains**. Add `127.0.0.1` for verification links and password resets started on the local site. Use hostnames without paths. [Phone authentication setup](https://firebase.google.com/docs/auth/web/phone-auth) · [Password policies](https://docs.cloud.google.com/identity-platform/docs/password-policy)
3. Set the four `VITE_FIREBASE_*` values in `.env.local` from your Web app config. Set `CHAIRMARK_OWNER_EMAIL` and `CHAIRMARK_DATABASE_URL` in `functions/.env.<project-id>`. The database URL comes from the Realtime Database panel. These configuration files stay local. From the repository root, install the function dependencies with `npm --prefix functions ci`, then deploy to the dedicated project.

   ```sh
   firebase login
   firebase deploy --project YOUR_PROJECT_ID --only database,functions
   ```

4. Push the source to the `main` branch of your GitHub repository. Under **Settings → Secrets and variables → Actions → Variables**, set the four `VITE_FIREBASE_*` repository variables listed in `.env.example` to the values from the registered Firebase Web app. Under **Settings → Pages**, select **GitHub Actions** as the source. Run **Deploy ChairMark to GitHub Pages** under **Actions**. [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-for-github-pages)

   If you created a new empty repository, run these commands in this folder with your repository URL:

   ```sh
   git init -b main
   git add .
   git commit -m "Build ChairMark barber loyalty app"
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
   git push -u origin main
   ```

5. Open the published URL and sign in with your verified owner email. Add a barber, create a chair with its manager’s email or Saudi mobile number, and open its print layout. Test a customer visit and manager approval before printing. Firebase Authentication also supports fictional test numbers with configured codes for checking the sign-in flow without sending an SMS. [Firebase test phone numbers](https://firebase.google.com/docs/auth/web/phone-auth#test-with-fictional-phone-numbers)

## Visit and reward rules

- A visit counts when the assigned chair manager confirms it. A customer can have one open request at a chair at a time.
- When a customer opens a chair QR link, they can verify their mobile number and enter their name on first use. ChairMark then opens check-in for the scanned chair. Returning customers can check in as soon as they’re signed in.
- Credits belong to the barber where they were earned. Each chair sets how many of those credits are needed for a free haircut. Existing chairs start with their previous reward target.
- A reward request uses the target in force when the customer submits it. Confirmation spends those credits once. Existing visit credits stay available when the target changes.
- Chairs without managers still have a printable QR code. Customer check-ins open once a manager is assigned. Reassigning a chair transfers its pending requests to the new manager.
- Deleting a chair or barber deactivates its QR codes and declines pending requests. Completed visits remain in customer history.
- Customers can reserve a time from a chair QR or choose an available chair from **My visits**. The manager can accept the requested time, choose another time when accepting, or decline. Times use Saudi Arabia time. An accepted reservation appears under **Reservations** and earns a visit credit after the usual check-in and approval.
- Opening a chair QR after signing in saves that chair to **Saved chairs**, even before a check-in. Customers can tap a saved chair to book. ChairMark also adds chairs it can identify from existing visit and reservation history.
- Managers can open **Show chair QR** for the selected assigned chair to display or reprint its check-in sign.
- **Log** shows chair status, visits, rewards, and reservations, along with customer names and verified contact information where available. The owner can see all chairs, including archived ones. Managers can see only chairs currently assigned to them.

## Wallet passes

In **Loyalty settings → Wallet reminders**, set the default message. Use **Edit chair** for a chair-specific message and **Wallet location** under the barber to set shop coordinates. The owner can enter coordinates or use their phone's location while at the shop.

To enable **Add to Apple Wallet** on the chair QR screen, register an Apple Pass Type ID and obtain the matching Pass Type ID signing certificate and Apple Worldwide Developer Relations (WWDR) intermediate certificate. Set the four optional `CHAIRMARK_APPLE_*` variables in `functions/.env.<project-id>`. Store a JSON secret in Google Secret Manager with `wwdr`, `signerCert`, and `signerKey` as PEM strings, the optional `signerKeyPassphrase`, and `ticketKey` as a random 32-byte value encoded in base64. Grant Secret Manager Secret Accessor on that secret to the Firebase Functions runtime service account and deploy the functions. Keep the same ticket key when renewing the certificate so downloads keep the same pass serial. [Apple identifiers and certificates](https://developer.apple.com/help/account/capabilities/create-wallet-identifiers-and-certificates) · [Grant secret access](https://cloud.google.com/secret-manager/docs/manage-access-to-secrets)

The pass shows the balance, reward target and reminder message at download time. Customers can add the pass again from the same chair to refresh those details. Apple Wallet decides when to surface the saved pass near the shop based on device settings. Samsung Wallet provisioning requires an approved partner account and a configured Wallet card. [Apple Wallet location relevance](https://developer.apple.com/documentation/walletpasses/showing-a-pass-on-the-lock-screen) · [Samsung partner setup](https://developer.samsung.com/wallet/GetStarted/IntegrationAtAGlance.html)

## Security rules

`database.rules.json` denies direct database access from browsers. The browser uses Firebase callable functions for app data. Those functions check the owner’s verified email and compare managers’ verified email addresses or Saudi mobile numbers to each chair assignment. Customers can read their own activity. A chair QR link reveals the barber and chair labels, the reward target, and whether the chair is open for check-in. Realtime Database transactions keep the request status, visit count, and reward balance consistent. [Firebase callable authentication](https://firebase.google.com/docs/functions/callable)

## Firebase Emulator Suite

Use a recent Firebase CLI and Java 21. In `functions/.env.local`, set `CHAIRMARK_OWNER_EMAIL` to your owner email and `CHAIRMARK_DATABASE_URL` to `https://demo-chairmark-default-rtdb.firebaseio.com`. Start the backend in one terminal and the website in another.

```sh
firebase emulators:start --project demo-chairmark --only 'auth,database,functions'
```

```sh
npm run local
```

The emulator terminal prints the test SMS codes and owner sign-in links. The local app uses an isolated database and test accounts. The Emulator Suite UI at `http://127.0.0.1:4000` lets you inspect the data and accounts. If the Windows emulator has trouble with a directory name containing non-ASCII characters, start it from a copy in a path containing only ASCII characters. [Connect to the Realtime Database emulator](https://firebase.google.com/docs/emulator-suite/connect_rtdb)
