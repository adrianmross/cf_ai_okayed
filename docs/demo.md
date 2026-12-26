# The demo

You chat with an assistant that can merge pull requests, deploy sites, comment and buy things. The actions are fake.
The permissions are real, and every tool call goes through okayed.

If your rules allow a call, it runs with a one-time permission and shows as one line with a receipt. If they block it,
the assistant says so. Otherwise you get a card with the question, the agent's reason and a Details link.

| Swipe to allow, with a passkey | Hold Always, pick how long, swipe |
|---|---|
| ![An approval card for a deploy](img/demo-approval.png) | ![Always held, showing 1d, 30d and ∞](img/demo-hold.png) |

Swipe right to allow once, or tap Deny and swipe left. Holding Always adds a rule for that
request and allows it. Holding Deny adds one that blocks it. You can switch from swipes to buttons in Settings,
and choose how requests look in the chat.

Purchases get their own card, with the amount and what it's for:

![A card for $12.00 with Swipe to pay and Not now](img/demo-money.png)

You can talk instead of typing when the server has a speech model (Whisper on Workers AI). The words go in the message
box for you to check before you send them.

Each chat has the messages, the receipts and a transcript with the raw tool calls and grants. **Activity** lists what's
waiting, the permissions agents hold now, which you can revoke, and past receipts. **Rules** is where you edit rules:

| Make a rule from a request | Your rules on a phone |
|---|---|
| ![The rule editor for a production deploy](img/demo-always-allow.png) | ![Rule tiles](img/demo-rules-mobile.png) |

The app says "permission" and "rule" where the API says "grant" and "policy". [rules.md](rules.md#words) has the list.
