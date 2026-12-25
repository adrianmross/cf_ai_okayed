# Sample approver app

A small app that pairs with your okayed and lets you allow or deny from another screen. It's here to copy from. What it
does on the wire is in [the approver standard](../../docs/approver-standard.md).

```bash
pnpm install
pnpm dev:local        # okayed, on http://localhost:8787 (see docs/running.md for the first run)
pnpm dev:approver     # this app, on http://localhost:5175
```

Copy the key it shows into okayed under Settings, Approver apps. Then paste okayed's address into the app. Your
okayed must be on `https` unless both run on the same machine.

- [`src/app.tsx`](src/app.tsx): pairing, and polling the inbox every three seconds
- [`src/request.tsx`](src/request.tsx): what you see before you sign
- [`src/store.ts`](src/store.ts): the keys

The checking and signing are in [`packages/approver`](../../packages/approver).

It's a sample, so it leaves out some of what a real app needs. Its keys sit in the browser's storage, it doesn't ask for a
fingerprint or face before signing, and it can't be woken, so it only sees requests while it's open.
