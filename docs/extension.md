# The Chrome extension

It is not in the Chrome Web Store, so it is loaded by hand. The Chrome Extension page in the app has a download button and the steps, which is all a friend needs:

1. Download `resumefit-extension.zip` from that page and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the unzipped `resumefit-extension` folder.
3. Back on the Chrome Extension page, press **Connect extension**. Paste the code it shows into the extension's side panel.

If you change the extension, run `pnpm build:extension` and commit `apps/web/public/resumefit-extension.zip`, which is the file that button downloads. Only the live app's own address is allowed to hand the extension a connection, and a pasted code only works for that address too. Either way the side panel shows which account it is before anything is saved. If you host your own copy, put its address in `externally_connectable` in `apps/extension/public/manifest.json` and rebuild. The manifest only lists the live app, so the zip people download trusts nothing on your own machine. To work on the extension against `http://localhost:3000`, build with `EXTENSION_DEV=1 pnpm build:extension`, which adds that address (and access to localhost pages) to the built copy only, and do not commit that zip. A pasted code only works for an address the built manifest lists.

Since 0.7.1 the manifest carries a `key`, so the extension has the same id on every machine (`nhdphcemdobhiagipodpmpmgpdpcfkij`) and the app can reach it without anyone typing the id in. Set `NEXT_PUBLIC_EXTENSION_ID` to that id and the extension's endpoints only answer that one extension, instead of any extension that holds a valid connection key. If you host your own copy and want your own id, replace the `key` with your own public key.

What it will and will not do is spelled out on the Chrome Extension page in the app. The short version: it reads job postings so you can scan and save them, and fills in an application form when you press the button. While filling, every click it makes goes through one guard in `apps/extension/src/lib/press.ts`, which refuses Submit, Next and anything else that sends a form or moves it along. Submit is pressed in one other place only, `apps/extension/src/lib/submit.ts`, and only for a person who switched sending on in their application profile. It works on one application at a time, and it stays off LinkedIn and Indeed. An admin can switch Auto Apply off for everyone on the admin page.
