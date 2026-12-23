# Split discussion panel

**live** The local Edge run on a temporary board finished with the following output. The host created a note, opened Discuss, posted a message and replied. Cancelling deletion kept both messages. The same draft returned after collapsing the list, switching to Board and back, and opening and closing the mobile list. Board had no Delete discussion button.

```text
npm run verify:board -- .scratch/discussion.mjs
SCREENSHOT discussion.png
SCREENSHOT mobile.png
PASS
```

The desktop and mobile screenshots are not kept in the repository; commit `53cbbca` has them.

**tested** The Chromium suite covered collaborators, archive and restore, confirmed deletion, replies, reactions, mentions, width changes, both themes and switching between chats.

**not verified** This local Edge run did not use an external Share link. Join through Share in another browser to check that path.
