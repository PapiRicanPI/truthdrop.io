# Make Truthdrop members-only (free)

The site moves from public GitHub Pages to **Cloudflare Pages**, with
**Cloudflare Access** in front of it. Only emails on your list can open it.
Each member types their email, gets a 6-digit code, and is in. No passwords.

Cost: $0. Cloudflare Zero Trust Free covers up to 50 users. Cloudflare Pages
Free covers this site. You don't need to own or move a domain. The address
will look like `https://truthdrop-io.pages.dev`.

It takes about 15 minutes. Do the parts in order. The public site stays up
until Part 4, so nobody loses access while you set this up.

---

## Part 0. Merge the prepared changes (1 minute)

Open the pull request Claude made for this (linked in the project thread) and click **Merge pull request**, then **Confirm merge**. It adds the security headers and makes the build work on Cloudflare.

## Part 1. Put the site on Cloudflare Pages (about 5 minutes)

**Done on 2026-12-18.** The project is `truthdrop-io`. Check one thing: in the project, click **Settings** > **Build** and make sure **Build command** is `python3 tools/build_index.py` and **Build output directory** is `site`. If not, click the pencil, fix them, and save. These were the steps:

1. Go to https://dash.cloudflare.com/sign-up and make a free account (skip this if you have one).
2. In the left menu, click **Compute (Workers)** > **Workers & Pages**. (Older layouts call it just **Workers & Pages**.)
3. Click **Create**, then the **Pages** tab, then **Import an existing Git repository** (may read **Connect to Git**).
4. Click **GitHub**, sign in, and allow Cloudflare to see **only** the `truthdrop.io` repository.
5. Pick `truthdrop.io` and click **Begin setup**.
6. Fill in:
   - **Project name:** `truthdrop-io` (this becomes `truthdrop-io.pages.dev`)
   - **Production branch:** `main`
   - **Framework preset:** `None`
   - **Build command:** `python3 tools/build_index.py`
   - **Build output directory:** `site`
7. Click **Save and Deploy**. Wait for the green **Success**.

Don't share the address yet. It is still open to anyone who finds it until Part 2 is done.

## Part 2. Turn on the members-only login (about 7 minutes)

1. Still in the `truthdrop-io` project, click **Settings**. Under **General**, find **Access policy** and click **Enable access policy**.
   This first protects preview copies only. The next steps extend it to the main address.
2. Click **Manage** next to it. This opens **Zero Trust**.
   - If Zero Trust asks you to set up first: choose any team name (for example `truthdrop`), pick the **Free** plan, and finish. Cloudflare may ask for a card for the $0 plan. You aren't charged unless you upgrade.
3. You're now on the Access application for your project. Click **Configure** (or **Edit**).
4. Under **Public hostname** (may read **Application domain**), the subdomain box shows `*`. **Delete the `*`** so the domain is just `truthdrop-io.pages.dev`.
5. Rename the application to `Truthdrop members` and click **Save**.
6. Open the **Policies** tab of that application. Edit the policy (or **Add a policy**):
   - **Policy name:** `Vetted members`
   - **Action:** `Allow`
   - **Include** > **Selector:** `Emails` > **Value:** type each vetted member's email, pressing Enter after each one. Add your own email too.
   - Click **Save**.
7. Go back to the Pages project > **Settings** > **General** and click **Enable access policy** again. This re-protects the preview copies.
   You should now see two Access applications: one for `truthdrop-io.pages.dev` and one for `*.truthdrop-io.pages.dev`. Give the second one the same `Vetted members` policy.
8. Login method: in **Zero Trust** > **Settings** > **Authentication**, make sure **One-time PIN** is listed under login methods. It's on by default.

## Part 3. Test it (2 minutes)

1. Open a private or incognito window and go to `https://truthdrop-io.pages.dev`.
2. You should see a Cloudflare sign-in page, not the search.
3. Type an email that is **not** on the list. You should not get in.
4. Type your own email, enter the code from your inbox, and the search should open.

If the search opens without a sign-in page, stop and tell Claude. Don't do Part 4 yet.

## Part 4. Close the public copy (1 minute)

Tell Claude **"done"** in the project, and Claude will check things over. Then:

1. Go to https://github.com/PapiRicanPI/truthdrop.io/settings
2. Scroll to the bottom, **Danger Zone** > **Change repository visibility** > **Change to private**, and confirm.

This makes the documents in GitHub private too, and the old
`papiricanpi.github.io/truthdrop.io` address stops working. Cloudflare keeps
building from the private repo, because you gave it access in Part 1.

---

## Adding or removing a member later

Zero Trust > **Access** (may read **Access controls**) > **Applications** > `Truthdrop members` > **Policies** > `Vetted members` >
**Edit**. Add or delete the email, and click **Save**. Do the same on the
preview application. A removed member is locked out when their session ends,
24 hours at most. To lock someone out right away, go to Zero Trust > **My Team** > **Users**, pick them, and click **Revoke session**.

## What this does and doesn't protect

- Protects: the search pages, the search index and every document file. Cloudflare checks the login before sending anything.
- Search engines can't index it (the site sends `noindex` and blocks robots).
- Doesn't add per-document levels. Every member sees everything on the site.
  So only **public-tier** documents go on it, as now. The build still refuses
  any file not marked `public` in `sources.csv`.
- Restricted and confidential material waits for the full build's server-side access tiers.
