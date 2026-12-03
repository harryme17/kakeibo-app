# Kakeibo — get the APK onto your phone

This folder is the complete app. GitHub's free build servers turn it into an APK. It takes about 15 minutes, once. Use a laptop or desktop browser for steps 1–4.

## 1. Create the private repository
1. Sign in (or sign up free) at **github.com**.
2. Click **+** (top right) → **New repository**.
3. Name it `kakeibo-app`, choose **Private**, and leave all the "Add README/.gitignore/license" boxes **unticked**.
4. Click **Create repository**.

## 2. Upload the files
1. On the new empty repository page, click the link **"uploading an existing file"**.
2. Open the unzipped `kakeibo-app` folder on your computer, select **everything inside it**, and drag it into the browser. Drag the contents, not the folder itself.
   - The `.github` folder **must** be included. On a Mac, Finder hides it: press **Cmd + Shift + .** to show hidden files first. Windows shows it normally.
3. Wait for all files to list, then click **Commit changes**.

## 3. Let GitHub build the APK
1. Open the **Actions** tab of the repository. A run called **Build Kakeibo APK** starts automatically.
2. Wait about 5–8 minutes for the green tick ✅.
   - **No run appears?** The `.github` folder was not uploaded. Click **Add file → Create new file**, type the name `.github/workflows/build.yml`, paste in the contents of the same file from this folder, and click **Commit changes**.
   - **Red ❌?** Click the run, open the red step, and send the error text to Claude.

## 4. Download the APK
1. Click the finished run. Scroll to **Artifacts** and click **Kakeibo-APK-…**. A small zip downloads.
2. Unzip it. Inside is `Kakeibo-1.0.N.apk`.

## 5. Install it on the phone (Android 10 or newer)
1. Move the APK to the phone. Google Drive or a USB cable works best, because WhatsApp sometimes renames files.
2. Tap the APK on the phone. Android will ask you to allow **Install unknown apps** for the app you opened it from (Drive, Files, etc.). Allow it.
3. Tap **Install**. If Play Protect says "unrecognised app", tap **More details → Install anyway**. This is normal for personal apps that aren't on the Play Store.

## Updating the app later
Upload the changed files to the same repository. A new APK builds automatically with a higher version number. Install it over the old one: **your data stays**.

## Keep these safe
- **`keystore/kakeibo-release.jks`** is the app's signing key, and its password is inside `app/build.gradle`. Every future update must be signed with this same key. If it's lost, you'd have to uninstall the app, which deletes its data, before installing a new build. Keep this zip somewhere safe, for example in Google Drive.
- Keep the repository **Private**. It only contains app code, never your transactions.

## Where your data lives
- Inside the app's private storage on your phone. No other app can read it, and the app has **no internet permission at all**.
- The app keeps the previous save plus an hourly trail of 4 older versions. If a save is ever damaged, it restores the last good one automatically.
- Android's automatic backup copies the app's data to your Google account. A reinstall on the same account can bring it back.
- **Settings → Export to Excel** creates a real `.xlsx` file in Downloads/Kakeibo. The app reminds you weekly. **Import Excel** restores from it.

## Using the app
- **Dashboard**: type in the box, e.g. `250 groceries household`, `600 date navya`, `saved 500 for our couple fund` or `150 on myself yesterday`, and tap Add. The app shows a preview first and asks if the category isn't clear. Favourite chips add with one tap.
- **Entry**: the full form. The category list follows the type you pick, so invalid combinations can't be saved. Tick "Also save as a favourite" to create a chip.
- **Records**: search, filters, Edit, Delete (with confirmation), and **Add missed transaction** for older dates. Undo appears for 5 seconds after any change.
- **Reports**: Day, Week, Month or Range. **Monthly PDF report** opens Android's print screen: choose **Save as PDF**.
- **‹ Month ›** at the top switches months. Tap the month name to jump back to the current month. Each month has its own ledger and budget.
- **Settings (gear)**: dark mode, PIN lock, this month's income and allocations (changes need your confirmation), favourites, Excel export/import, and copy backup as text.
- If you forget your PIN, clear the app's storage in Android Settings and import your last Excel backup.
