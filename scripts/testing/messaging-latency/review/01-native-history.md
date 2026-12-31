# Native history and cache

The transcript store reconciles the next page with the rows visible when the request started. Its merge already checked for deletions and new ciphertext revisions. Reactions can change independently of the ciphertext revision. A delayed response containing the same revision could remove a live reaction even though its update was already rendered.

The regression test starts a read, applies a live reaction, and completes the read with its original data. The old implementation returned an empty reaction list. The fix compares the reaction field against the row at request start. It preserves the live value on that response, and an uncontested later read can replace it. Existing coverage also checks that conversation and account clears retire late send acknowledgements.
