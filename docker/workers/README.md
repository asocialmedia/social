# Optional read and inference capacity

Each Dokploy host is a separate Swarm manager. Alpha's ASM Worker Gateway uses the HAProxy configuration in [gateway.cfg](gateway.cfg). It accepts the existing TLS connections on 13414 and 14443. The temporary host has no database, Redis, session, telemetry or Jetstream credentials. It handles public reads, image inference and promotion checks on redacted public text. Durable hydration jobs remain on the permanent hosts.

The gateway environment supplies PRIMARY_CLASSIFIER, SECONDARY_CLASSIFIER and PRIMARY_READER as internal host and port pairs. RELAY is the internal name of Alpha's ASM Optional Relay. CLASSIFIER_TOKEN and READER_TOKEN match the permanent services. TEMP_CLASSIFIER_TOKEN and TEMP_READER_TOKEN are unique to this attachment. Store these values in Dokploy only. The loopback listeners verify the incoming bearer token before substituting the temporary one. Keep the permanent certificate mount and validate the config with haproxy -c before deploying.

The asm-detachable project on the temporary server runs ASM Optional Protocols in read-worker mode, ASM Optional Classifier and ASM Optional Link. The link accepts pinned Chisel connections through a Traefik host rule on port 80. Alpha dials the address directly with a Host override. No public DNS record is needed. The link auth file allows exactly the two internal worker destinations on 3012 and 3014. Reverse forwarding is disabled. Alpha forwards 15312 and 15314 on its internal network.

## Drain and remove

1. Stop ASM Optional Relay in Alpha's asm-detachable project. The two temporary backends fail their checks after two misses at four-second intervals. In-flight calls may fail during detection. The gateway never replays a classification POST.
2. Confirm successful reads and inference from permanent servers in ASM Worker Gateway logs. Check for successful responses from reads/old-primary, classifiers/us-east and classifiers/old-primary. The coordinator also retains its local and direct US reader.
3. For permanent removal, remove both temporary server lines and both optional listeners from the gateway, validate, deploy, then remove RELAY and the four gateway token variables. Preserve the permanent applications' own credentials. Remove the two asm-detachable projects after checking their contents. Revoke the temporary Dokploy key.
4. To reattach before removal, restart the relay. Two successful checks restore each backend independently. After server replacement, rotate both worker tokens and the link password and pin a fresh server fingerprint before connecting.

## Scheduler rollout

Deploy the gateway before media processing. The classifier listener admits authenticated JSON POST requests to the exact `/v1/promotion/batch` path alongside model and image requests. Run `bash scripts/testing/security/mtls.sh` to test the gateway and private classifier proxies. Update the mounted HAProxy configuration in Dokploy and reload the gateway when these routes change. Verify successful promotion batches and image inference after reload.

An authenticated model response reports the healthy classifier count. The media service sets a shared BullMQ limit of two simultaneous external safety jobs and two starts per second per healthy classifier, capped at six. A missing header assumes one classifier. An unhealthy response reduces the budget to one probe at a time. Check the budget in the feed.authority.media logs.

The Rust scheduler replaces the protocol ranking consumer. See [Rust service operations](../../services/README.md) for deployment, fallback and health checks. Protocol hydration still uses the existing durable queue. A scheduled reader is eligible for public reads only.
