# Messaging and communities branch review

Reviewed the branch against its merge base, `dedcdc4f5`. The review followed the changed request paths through native and web authentication, history loading, live updates, media and delivery. The fixes address three confirmed problems in those paths.

- **Native direct-message history.** A history request could overwrite a reaction received after the request started. The merge now preserves the live reaction and lets later reads reconcile it. [Native history finding](01-native-history.md)
- **Native community recovery.** Stream retries reused their first cursor and the reader did not await asynchronous handlers. Reconnects now request the latest applied cursor. Durable recovery is deduplicated and can be cancelled as soon as the stream reports revocation. [Stream finding](02-community-stream.md)
- **Community sends.** A live receipt could arrive before a POST timeout and leave a false failure on the composer. Web also had separate text and sticker state, and its Retry button could not reuse a failed sticker. Both clients now recognize the sender's own live receipt. Web uses one submission state for both payloads. [Submission finding](03-community-submission.md)

All findings above have been fixed. The review kept the existing authorization checks and stable retry IDs. Targeted regressions cover stale reads, stream recovery, cancellation, and both live receipt orders. The phone benchmark measured the installed signed-in release. The local web comparison ran before the review changes and isolated server prefetch on the same fixture.
