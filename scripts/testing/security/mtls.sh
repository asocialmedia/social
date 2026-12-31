set -euo pipefail
umask 077
dir=$(mktemp -d)
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  rm -rf -- "$dir"
}
trap cleanup EXIT
read -r MEDIA_PROXY_PORT ingress CLASSIFIER_LOCAL_PORT gateway < <(python3 - <<'PY'
import socket
ports=[socket.socket() for _ in range(4)]
for sock in ports: sock.bind(('127.0.0.1',0))
print(*(sock.getsockname()[1] for sock in ports))
PY
)
export MEDIA_PROXY_PORT CLASSIFIER_LOCAL_PORT CLASSIFIER_PRIVATE_ADDRESS="127.0.0.1:$ingress"
export TRUST_BUNDLE="$dir/ca.pem" CLASSIFIER_PEM="$dir/classifier.pem" MEDIA_PEM="$dir/media.pem"
openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 1 -subj /CN=fixture -keyout "$dir/ca.key" -out "$TRUST_BUNDLE" 2>/dev/null
for name in media classifier unrelated; do
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$name.internal" -keyout "$dir/$name.key" -out "$dir/request" 2>/dev/null
  openssl x509 -req -in "$dir/request" -CA "$TRUST_BUNDLE" -CAkey "$dir/ca.key" -days 1 -extfile <(printf 'subjectAltName=DNS:%s.internal\n' "$name") -out "$dir/$name.pem" 2>/dev/null
  cat "$dir/$name.key" >> "$dir/$name.pem"
done
python3 - "$CLASSIFIER_LOCAL_PORT" <<'PY' &
import http.server,sys
class Classifier(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200 if self.path=="/v1/model" else 400)
        self.end_headers()
    def do_POST(self):
        ok=self.path in ('/v1/classify','/v1/promotion/batch') and self.headers.get('Authorization')=='Bearer fixture' and 'Cookie' not in self.headers and 'Baggage' not in self.headers
        self.send_response(204 if ok else 400)
        self.end_headers()
http.server.HTTPServer(('127.0.0.1',int(sys.argv[1])),Classifier).serve_forever()
PY
pids+=("$!")
for file in classifier-ingress media-egress; do
  haproxy -db -f "services/security/$file.cfg" &
  pids+=("$!")
done
url="http://127.0.0.1:$MEDIA_PROXY_PORT"
args=(--noproxy '*' --max-time 4 -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer fixture' -H 'Cookie: private' -H 'Baggage: private' -d 'test')
for ((i=0;i<50;i++)); do
  if [[ $(curl "${args[@]}" -H 'content-type: image/jpeg' "$url/v1/classify") == 204 ]]; then break; fi
  sleep .1
done
[[ $i -lt 50 ]]
[[ $(curl --noproxy '*' --max-time 4 -s -o /dev/null -w '%{http_code}' "$url/v1/model") == 200 ]]
[[ $(curl "${args[@]}" "$url/v1/model") == 403 ]]
[[ $(curl "${args[@]}" -H 'content-type: image/jpeg' "$url/v1/classify?secret=1") == 403 ]]
promotion=/v1/promotion/batch
[[ $(curl "${args[@]}" -H 'content-type: image/jpeg' "$url$promotion") == 403 ]]
[[ $(curl "${args[@]}" -H 'content-type: application/json' "$url$promotion") == 204 ]]
target="https://classifier.internal:$ingress/v1/classify"
args+=(-H 'content-type: image/jpeg' --resolve "classifier.internal:$ingress:127.0.0.1" --cacert "$TRUST_BUNDLE")
if curl "${args[@]}" "$target" >/dev/null; then exit 1; fi
[[ $(curl "${args[@]}" --cert "$dir/unrelated.pem" "$target") == 403 ]]
echo "mTLS allowed the media client and rejected missing identity, unrelated identity and invalid routes"
export CLASSIFIER_TOKEN=fixture TEMP_CLASSIFIER_TOKEN=temporary READER_TOKEN=reader TEMP_READER_TOKEN=temporary
export PRIMARY_CLASSIFIER="127.0.0.1:$CLASSIFIER_LOCAL_PORT"
export SECONDARY_CLASSIFIER="$PRIMARY_CLASSIFIER"
export PRIMARY_READER="127.0.0.1:$CLASSIFIER_LOCAL_PORT" RELAY=127.0.0.1
sed "s|/asm-worker-gateway.pem|$CLASSIFIER_PEM|g" docker/workers/gateway.cfg > "$dir/gateway.cfg"
haproxy -c -f "$dir/gateway.cfg"
sed -e '/^backend classifiers/,$d' -e "s/bind :13414/bind 127.0.0.1:$gateway/" "$dir/gateway.cfg" > "$dir/frontend.cfg"
printf 'backend classifiers\n    server local %s\n' "$PRIMARY_CLASSIFIER" >> "$dir/frontend.cfg"
haproxy -db -f "$dir/frontend.cfg" &
pids+=("$!")
endpoint="https://classifier.internal:$gateway$promotion"
gateway_args=(--noproxy '*' --max-time 4 -s -o /dev/null -w '%{http_code}' --resolve "classifier.internal:$gateway:127.0.0.1" --cacert "$TRUST_BUNDLE")
json=("${gateway_args[@]}" -H 'content-type: application/json')
for ((i=0;i<50;i++)); do
  if [[ $(curl "${json[@]}" -H 'Authorization: Bearer fixture' -d '{}' "$endpoint") == 204 ]]; then break; fi
  sleep .1
done
[[ $i -lt 50 ]]
[[ $(curl "${json[@]}" -d '{}' "$endpoint") == 403 ]]
json+=(-H 'Authorization: Bearer fixture')
[[ $(curl "${json[@]}" "$endpoint") == 403 ]]
[[ $(curl "${json[@]}" -d '{}' "$endpoint?extra=1") == 403 ]]
[[ $(curl "${gateway_args[@]}" -H 'Authorization: Bearer fixture' -H 'content-type: image/jpeg' -d '{}' "$endpoint") == 403 ]]
echo "Worker gateway accepted only authenticated JSON promotion batches on the exact POST route"
read -r RANK_PROXY_PORT rank_ingress RANK_LOCAL_PORT < <(python3 - <<'PY'
import socket
ports=[socket.socket() for _ in range(3)]
for sock in ports: sock.bind(('127.0.0.1',0))
print(*(sock.getsockname()[1] for sock in ports))
PY
)
export RANK_PROXY_PORT RANK_LOCAL_PORT RANK_PRIVATE_ADDRESS="127.0.0.1:$rank_ingress"
export SCHEDULER_PEM="$dir/scheduler.pem" RANK_PEM="$dir/delta.pem" RANK_DNS=delta.internal
for name in scheduler delta; do
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$name.internal" -keyout "$dir/$name.key" -out "$dir/request" 2>/dev/null
  openssl x509 -req -in "$dir/request" -CA "$TRUST_BUNDLE" -CAkey "$dir/ca.key" -days 1 -extfile <(printf 'subjectAltName=DNS:%s.internal\n' "$name") -out "$dir/$name.pem" 2>/dev/null
  cat "$dir/$name.key" >> "$dir/$name.pem"
done
python3 - "$RANK_LOCAL_PORT" <<'PY' &
import http.server,sys
class Worker(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        good=self.path=="/v1/rank" and self.headers.get("Authorization")=="Bearer fixture" and not any(name in self.headers for name in ("Cookie","Baggage","X-Forwarded-For","X-Real-IP"))
        self.send_response(204 if good else 400)
        self.end_headers()
http.server.HTTPServer(("127.0.0.1",int(sys.argv[1])),Worker).serve_forever()
PY
pids+=("$!")
for file in ranking-ingress scheduler-egress; do
  haproxy -db -f "services/security/$file.cfg" &
  pids+=("$!")
done
url="http://127.0.0.1:$RANK_PROXY_PORT"
args=(--noproxy '*' --max-time 3 -s -o /dev/null -w '%{http_code}' -H 'Authorization: Bearer fixture' -H 'content-type: application/json' -H 'Cookie: private' -H 'Baggage: private' -H 'X-Real-IP: private' -d '{}')
for ((i=0;i<50;i++)); do
  if [[ $(curl "${args[@]}" "$url/v1/rank") == 204 ]]; then break; fi
  sleep .1
done
[[ $i -lt 50 ]]
[[ $(curl "${args[@]}" "$url/v1/classify") == 403 ]]
[[ $(curl "${args[@]}" "$url/v1/rank?query=1") == 403 ]]
[[ $(curl "${args[@]}" --resolve "delta.internal:$rank_ingress:127.0.0.1" --cacert "$TRUST_BUNDLE" --cert "$MEDIA_PEM" "https://delta.internal:$rank_ingress/v1/rank") == 403 ]]
echo "Ranking mTLS allowed the scheduler and rejected the media certificate and unknown paths"
