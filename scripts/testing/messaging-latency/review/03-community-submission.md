# Community composer submission

A POST acknowledgement and a live message can arrive in either order. The web and native composers hid the sending preview when its confirmed row appeared, while the POST error handler could still mark that same send failed. A failed web sticker used separate state so the shared Retry control could only handle text.

The web timeline now delegates sending, receipt matching, retry and cancellation to one submission controller. In both clients a message from the current viewer with the current client ID retires the pending attempt. An unrelated sender's identifier cannot clear it. The failed-send path can use the original ID without overwriting the next draft. Native also guards a jump-to-latest response against a changed room generation.

Tests cover immediate text clearing, a live receipt before a timeout, a receipt arriving after the request failed, preserving a sticker's identifier and reply target on retry, and rejecting a late acknowledgement after the room closes.
