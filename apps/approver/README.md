# Sample approver app

A small app that pairs with your okayed and lets you allow or deny from another screen. It's here to copy from. What it
does on the wire is in [the approver standard](../../docs/approver-standard.md).

```bash
pnpm install
pnpm dev:local        # okayed, on http://localhost:8787 (see docs/running.md for the first run)
pnpm dev:approver     # this app, on http://localhost:5175
```

In okayed, open Settings, then Approver apps. Choose **Pair a phone**, then **Copy**, and paste the link into the app. Your
okayed must be on `https` unless both run on the same machine. So must the app, to use a passkey.

If the device can, the app offers to ask for your face, fingerprint or passcode each time you allow something. It pairs a
passkey for that, and okayed then takes no allow without it. On Android the passkey stays in the phone's secure hardware,
and okayed checks that it does. On an iPhone it's copied to your other Apple devices.

- [`src/app.tsx`](src/app.tsx): pairing, and polling the inbox every three seconds
- [`src/request.tsx`](src/request.tsx): what you see before you sign
- [`src/store.ts`](src/store.ts): the keys

The checking and signing are in [`packages/approver`](../../packages/approver).

It's a sample, so it leaves out some of what a real app needs. Its own keys sit in the browser's storage, and it can't be
woken, so it only sees requests while it's open.
