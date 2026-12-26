# Getting started with Tendo Cloud

Tendo Cloud lets you pick up your timetable, attendance history and planner on another computer. You choose where to store them. Supabase is the online service that holds your copy.

- **I already use Cloud on another computer.** [Restore my profiles](#restore-on-another-computer)
- **I have my records on this computer.** [Start with this computer](#start-with-this-computer)
- **Someone gave me a Project URL and a publishable key.** [Connect to their project](#connect-tendo-to-the-project)
- **I only need Tendo on this computer.** Log in with your TARUMT student ID and password. You can set up Cloud later.

The screenshots use a fictional student and sample values. Use your own details.

## Start with this computer

If you’re new to Tendo, sign in with your **TARUMT student ID and password** first. Check that you can see your classes. If you already see them, start here.

1. Click the **gear** at the top right, just beside the cloud icon. This opens **General settings**. The cloud icon itself pauses or resumes syncing.

![Tendo dashboard with the gear beside the cloud in the top right](assets/header.png)

2. Scroll down to **Cloud settings → Tendo Cloud**. Your first time here, you’ll only see the project fields. This picture shows where you’ll come back to check your profile later.

![Full settings window scrolled to Tendo Cloud with a sample account connected](assets/settings.png)

3. If someone you trust has already set up a project for you, [connect to it](#connect-tendo-to-the-project). Otherwise, follow the steps below.

## Set up your own storage

You only do this once. Use a computer with a browser and keep Tendo open.

1. Open [Create a Supabase project](https://supabase.com/dashboard/new). Sign in or create a Supabase account with an email you can check. This account lets you manage your storage.
2. Choose your organization. If asked to create one, give it a name you’ll recognize, such as **My projects**.
3. Name the project **Tendo**. Save the database password in your password manager. Choose a nearby region, such as Singapore if available.
4. Click **Create new project** and wait for it to finish. Keep this page open.

Use a new, empty project just for Tendo. You’ll use this same project on every computer.

## Connect Tendo to the project

**Before you sign in**, check that you trust whoever manages the project. They can access synced records. Your first successful Cloud login ties this installation to that project and account. Switching accounts later requires clearing the data on this computer.

If you’re on the welcome screen, click **Continue with Tendo Cloud**. If you’re already in General settings, stay there.

![Welcome screen with Continue with Tendo Cloud above the student login](assets/welcome.png)

If you received both values from the project owner, enter them directly. If you created the project, open it in [Supabase](https://supabase.com/dashboard/projects) and click **Connect** at the top. Look under **App Frameworks** if you see a database connection string.

| In Tendo | What to copy from Supabase |
| --- | --- |
| **Project URL** | The web address starting with `https://` and usually ending in `.supabase.co`. You can also find it under **Settings → Data API**. |
| **Publishable key** | The long value starting with `sb_publishable_`. You can also find it under **Settings → API Keys**. |

Keep the database password and any **secret** or **service_role** key private. Tendo only needs the two values above.

Click **Connect project**. Look for **Verified** beside the project, then check **Database setup**.

![Tendo Cloud project window with both example fields and Connect project](assets/connect.png)

- **Supabase PostgreSQL Database ready** means you can [sign in](#sign-in-to-tendo-cloud).
- **Database setup required** on your own brand-new project means you have one more step below.
- **Database update required**, or a setup message on a project someone already prepared? Stop here. Check the Project URL with the owner before making any changes.

## Prepare a new, empty project

Only do this if you just created the empty project yourself. Tendo gives you the instructions to paste into Supabase. You don’t need to write any code.

![Full Cloud window showing Verified and the Database setup buttons](assets/sql.png)

1. In Tendo, click **Copy setup SQL**. This copies the instructions.
2. Click **Open SQL Editor**. In your browser, check that the project name matches the one you just created.
3. Click inside the blank editor. Paste with **⌘ + V** on Mac or **Ctrl + V** on Windows.
4. Click **Run** once. If Supabase shows a warning, check that you’re in the new, empty Tendo project before confirming. If you see an error, stop and save the error message.
5. Go back to Tendo. Click **Verify** beside **Database setup**. Wait for **Supabase PostgreSQL Database ready**.

## Sign in to Tendo Cloud

Your **Tendo Cloud password** is for syncing. You’ll still use your **TARUMT password** to open your student profile. The Supabase website login is only for managing the project.

**First time?** Select **Create account**. Enter an email you can check and a new password of at least eight characters. Use a different password from your TARUMT one. Click the orange **Create account** button.

![Create account selected with the email and Tendo Cloud password fields](assets/create.png)

If Tendo asks you to confirm your email, open the message and click the confirmation link. Return to Tendo and select **Log in**. If you already see your account in Tendo, [check your first sync](#check-your-first-sync).

**Already have a Tendo Cloud account?** Choose **Log in** and use the same Cloud email and password you used before. If you’re setting up another computer, [continue with your saved profile](#restore-on-another-computer).

![Log in selected with the orange Log in button below the password field](assets/login.png)

## Check your first sync

Open **General settings → Tendo Cloud**. If you see **Connect profile** next to your student ID, click it. If you already see **Sync now**, your profile is connected.

Click **Sync now**. Look for **Workspace data is up to date.** Check that your name and student ID appear under **Profiles stored in Cloud**.

![Sync now, the up-to-date message and one saved student profile](assets/success.png)

If the list is empty on a brand-new account, sign in to Tendo with your TARUMT details, then come back to these settings. If you expected existing records, check your project and Cloud email first.

## Restore on another computer

On your original computer, [check that your profile is in Cloud](#check-your-first-sync) before you start.

1. On the new computer, click **Continue with Tendo Cloud** before signing in with your student ID.
2. Use the **same Project URL and publishable key** from your first computer’s General settings. Click **Connect project**. The database should already be ready.
3. Choose **Log in** with the **same Tendo Cloud email and password**. Wait for your saved profile to appear. If you see **Choose the source of truth**, [read this first](#choose-the-source-of-truth).

![Welcome back screen showing Alex’s saved profile and Enter password](assets/saved.png)

4. Click your name next to **Enter password**. A locked profile is normal. Type your **TARUMT password** and click **Unlock Profile**.

![Unlock screen with the student ID already filled in and Unlock Profile below](assets/unlock.png)

5. Open **Planner** and look for an item you recognize from your first computer. If you attached a file, copy the file separately. Tendo syncs the reference to it, while the file stays on the original computer.

## Choose the source of truth

> **Pause here if you see this screen.** Both copies have records. Tendo keeps one copy and replaces the other. It cannot combine them. Save anything you need from both computers before choosing.

![Two choices for which copy of your records to keep](assets/decision.png)

- **Use Cloud on this device** deletes the records on this computer and downloads the Cloud copy. Choose this only if Cloud has everything you want to keep.
- **Replace Cloud with this device** overwrites the shared copy with the records on this computer. Other connected computers may have to reset and download again.

If you’re unsure, close the window and check the records on your original computer first.

## Help if you get stuck

**I didn’t get a confirmation email.** Check spam and the spelling of your email. If you created the project, try the email you used for Supabase. By default, [Supabase only sends email to project team members](https://supabase.com/docs/guides/auth/auth-smtp). If someone else manages the project, ask them to check email delivery and signup settings.

**The project won’t connect.** Check your internet connection. Copy both values again from the same project. The address in your browser’s dashboard bar and a connection string starting with `postgres://` are both different from the Project URL. [Find the publishable key in Supabase](https://supabase.com/docs/guides/getting-started/api-keys).

**My changes aren’t appearing.** On both computers, check the project and Cloud email. Click **Resume sync** if paused. Click **Sync now** on the computer with the latest changes first, then on the other computer.

**I want to stop syncing.** Click **Pause sync** to keep working locally. **Reset this device** clears this computer’s data and account connection. **Erase Cloud workspace** deletes the shared online copy and resets every connected installation when it reconnects. You can pause without using either button.
