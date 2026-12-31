# Native community stream

The native community screen passed a fixed stream URL even though each accepted event moved the cursor forward. Reconnects would request changes from the original snapshot and repeat work that the client had already processed. The shared SSE reader also called asynchronous frame handlers without awaiting them, which allowed later handlers to start before earlier callbacks settled.

The reader now resolves the endpoint at each connection, applies asynchronous frame callbacks in order, and catches errors within the frame callback. A test that expected first then second received second then first before the fix. Another test confirms that reconnect uses the renewed cookie and current cursor. The community screen delegates gaps to one catch-up flight and keeps reading the stream during that work. This allows revocation to invalidate the active generation while a change page is in flight.
