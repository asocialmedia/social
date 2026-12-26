set -euo pipefail
mkdir -p .cache
root=$PWD
if [[ -n "${ASM_NATIVE_BINARY:-}" ]]; then
  cargo build --locked -p asm-mobile-files
  export LD_LIBRARY_PATH="$root/.cache/cargo/debug:${LD_LIBRARY_PATH:-}"
fi
dir=$(mktemp -d "$root/.cache/devices.XXXXXX")
trap 'rm -rf "$dir"' EXIT
cd "$dir"
mkdir app
cat >next.config.mjs <<CONFIG
export default {output:"export",turbopack:{root:"$root"},experimental:{cpus:2}}
CONFIG
cat >tsconfig.json <<CONFIG
{"extends":"../../apps/web/tsconfig.json","include":["app/**/*.tsx"],"compilerOptions":{"types":["node"],"paths":{"@/*":["../../apps/web/src/*"]},"jsx":"react-jsx","moduleResolution":"bundler"}}
CONFIG
cat >app/page.tsx <<'PAGE'
import SecureDevices from "@/components/messages/secure-devices";
import { AccountArchiveCard } from "@/components/settings/account-archive-card";
export default function Page(){return <><AccountArchiveCard accountId="bundle-owner"/><SecureDevices actor="bundle-owner" peer="bundle-peer" room="demo"/></>}
PAGE
cat >app/layout.tsx <<'PAGE'
export default function Layout({children}:{children:React.ReactNode}){return <html><body>{children}</body></html>}
PAGE
NEXT_TELEMETRY_DISABLED=1 RAYON_NUM_THREADS=3 node "$root/node_modules/next/dist/bin/next" build
cd "$root"
ASM_SECURE_BUNDLE="$dir/out" ASM_RELAY_BINARY=.cache/cargo/debug/asm-relay CHROME_PATH="${CHROME_PATH:-$(command -v google-chrome)}" timeout 120 node apps/web/scripts/verify-core-crypto.mjs
