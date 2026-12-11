# ChairMarks

ChairMarks gives each barber its own record with named chairs, assigned managers, and printable check-in signs. Members sign in with a verified email and password or a Saudi mobile number verified by SMS. Customers enter their name on their first sign-in. Verified email addresses and mobile numbers determine chair manager access. The verified owner email opens the owner dashboard.

## Run the website locally

Install Node.js 24.12 or newer and run `npm ci` and `npm run dev`. Open the URL printed by Vite. The website uses the live Firebase project in `.env.local`. The language selector offers English, Arabic, and Bangla on phones and desktops. Arabic uses a right-to-left layout.

1. Choose **Email → Create account** and verify the address from your inbox. Use **Forgot password?** to set a password for an account created with the previous email-link sign-in.
2. In **Barbers & chairs**, add a barber, set up a chair, and assign its manager by email address or Saudi mobile number.
3. Open **Edit chair** to set how many approved visits earn a free haircut at that chair. **Loyalty settings** sets the default for new chairs.
4. Open **QR code → Print chair sign** to print the barber and chair details with the check-in code. Print from the published site or enter its HTTPS URL in the local QR dialog. Customers can use their phone camera or the **Scan QR code** button in the app.
5. Use **Awaiting payment** or **Paid** on a chair to record a payment and start a new 30-day term. **Set days** starts a new term for the number of days you enter. The button turns red when the term expires. Use **Suspend** to pause new check-ins, free haircut requests, and reservations for that chair. The chair manager sees a renewal alert. Recording a payment reactivates the same printed QR code.

## Publish the website to Firebase Hosting

Push to `main` from GitHub Desktop to build and publish the website to Firebase Hosting. Check **Deploy ChairMarks to Firebase Hosting** under the repository's **Actions** tab for the deployment result.

For a manual deploy, build against the Firebase web configuration in `.env.local` from the repository root.

```sh
npm run build
firebase deploy --only hosting --project gen-lang-client-0329226143
```

Generate chair QR codes from the published customer address at `https://chairmarks.com/`.

## Set up the Firebase backend

1. Create or select a dedicated Firebase project and link Cloud Billing on the Blaze plan. Register a Web app and copy its API key, auth domain, project ID, and app ID. Create the default **Realtime Database** in locked mode in Belgium (`europe-west1`) to match the Cloud Functions region. [Firebase phone authentication requirements](https://firebase.google.com/docs/auth/faq-and-troubleshooting) · [Realtime Database locations](https://firebase.google.com/docs/database/locations)
2. In Firebase Authentication, enable **Phone** and **Email/Password**. Under **Authentication → Settings**, require a password of at least eight characters with an uppercase letter, allow SMS to **Saudi Arabia (SA)**, and add the site’s hostname (for example, `chairmarks.com`) to **Authorized domains**. Add `127.0.0.1` for verification links and password resets started on the local site. Use hostnames without paths. [Phone authentication setup](https://firebase.google.com/docs/auth/web/phone-auth) · [Password policies](https://docs.cloud.google.com/identity-platform/docs/password-policy)
3. Set the four `VITE_FIREBASE_*` values in `.env.local` from your Web app config. Set `CHAIRMARK_OWNER_EMAIL` and `CHAIRMARK_DATABASE_URL` in `functions/.env.<project-id>`. The database URL comes from the Realtime Database panel. These configuration files stay local. From the repository root, install the function dependencies with `npm --prefix functions ci`, then deploy to the dedicated project.

   ```sh
   firebase login
   firebase deploy --project YOUR_PROJECT_ID --only database,functions
   ```

4. Under **Settings → Secrets and variables → Actions → Variables** in GitHub, set the four `VITE_FIREBASE_*` repository variables listed in `.env.example` to the values from the registered Firebase Web app. The Hosting workflow uses Workload Identity Federation restricted to the ChairMarks repository and its `main` branch. When setting up a different project or repository, configure its federation provider and deployment service account before using automatic deployments. [Google Cloud deployment pipeline authentication](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)

   If you created a new empty repository, run these commands in this folder with your repository URL:

   ```sh
   git init -b main
   git add .
   git commit -m "Build ChairMarks barber loyalty app"
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
   git push -u origin main
   ```

5. Open the published URL and sign in with your verified owner email. Add a barber, create a chair with its manager’s email or Saudi mobile number, and open its print layout. Test a customer visit and manager approval before printing. Firebase Authentication also supports fictional test numbers with configured codes for checking the sign-in flow without sending an SMS. [Firebase test phone numbers](https://firebase.google.com/docs/auth/web/phone-auth#test-with-fictional-phone-numbers)

## Visit and reward rules

- A visit counts when the assigned chair manager confirms it. A customer can have one open request at a chair at a time.
- When a customer opens a chair QR link, they can verify their mobile number and enter their name on first use. ChairMarks then opens check-in for the scanned chair. Returning customers can check in as soon as they’re signed in.
- Credits belong to the barber where they were earned. Each chair sets how many of those credits are needed for a free haircut. Existing chairs start with their previous reward target.
- A reward request uses the target in force when the customer submits it. Confirmation spends those credits once. Existing visit credits stay available when the target changes.
- Chairs without managers still have a printable QR code. Customer check-ins open once a manager is assigned. Reassigning a chair transfers its pending requests to the new manager.
- Deleting a chair permanently removes its QR code, saved-chair entries, visits, and reservations. Existing loyalty credits stay with the barber. Deleting a barber deactivates its chairs and declines pending requests.
- Customers can reserve a time from a chair QR or choose an available chair from **My visits**. The manager can accept the requested time, choose another time when accepting, or decline. Times use Saudi Arabia time. An accepted reservation appears under **Reservations** and earns a visit credit after the usual check-in and approval.
- Opening a chair QR after signing in saves that chair to **Saved chairs**, even before a check-in. Customers can open **View progress** from a saved chair or its loyalty card, and use **Book appointment** to make a reservation. ChairMarks also adds chairs it can identify from existing visit and reservation history.
- The progress card reveals one tile per confirmed visit credit. Once all tiles are revealed, the green **Free haircut** tile sends a request to the chair manager. The manager can adjust the target for an assigned chair with **Edit reward rule**.
- Managers can open **Show chair QR** for the selected assigned chair to display or reprint its check-in sign.
- **Log** shows chair status, visits, rewards, and reservations, along with customer names and verified contact information where available. The owner can see all chairs, including archived ones. Managers can see only chairs currently assigned to them.
- In the manager’s **Log**, **Confirmed visits** shows customer check-in dates and times. **Reservations** shows whether a reservation was confirmed or declined. **Free haircuts** shows completed redemptions in green.
- In the owner's **Log**, select a chair and click **Get customer numbers**. The list contains one entry per verified customer mobile number from confirmed visits at that chair. **Copy names and numbers** copies the alphabetized list with one contact per line.
- In the owner’s **Log**, **Move to Trash** removes one completed entry and **Clear log** removes completed entries for the selected chair and activity type. Open **Trash** and select the chair to restore an entry within 30 days. The scheduled Firebase cleanup permanently removes expired entries. Pending requests, upcoming appointments, and earned loyalty credits stay active.
- In **Account manager**, **Reset role** removes a manager’s chair assignments and returns the account to customer access. **Delete account** removes the login, profile, and loyalty credits, cancels upcoming bookings, and removes identifying details from past logs. The account holder can register again with the same email or phone number.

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
