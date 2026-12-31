#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${CHROME_PATH:?Provide the Chrome executable for the browser test}"
cd "$(dirname "$0")/../../.."
fixtures=$(mktemp -d)
trap 'rm -rf -- "$fixtures"' EXIT
bash scripts/security/media-ca.sh "$fixtures/root" "$fixtures/pass" "$fixtures/worker"
export NODE_ENV=test ASM_TEST_LOCAL_SIGNING=1 ASM_VERIFY_FIXTURES="$fixtures"
export MEDIA_C2PA_STAMP=1 MEDIA_C2PA_CERT_PATH="$fixtures/worker/chain.pem"
export MEDIA_C2PA_KEY_PATH="$fixtures/worker/key.pem"
unset MEDIA_C2PA_TSA_URL
ffmpeg -v error -f lavfi -i color=s=128x128:d=1 -c:v libx264 "$fixtures/plain.mp4"
(
  cd apps/media
  bun -e '
    import sharp from "sharp";
    import { stampAiGenerated } from "./src/pipeline/provenance/stamp";
    import { stampPlatformProvenance } from "./src/pipeline/provenance/stamp-platform";
    const dir = process.env.ASM_VERIFY_FIXTURES;
    const photo = dir + "/plain.jpg";
    await sharp({create:{width:300,height:300,channels:3,background:"blue"}}).jpeg().toFile(photo);
    const context = {mediaId:"fixture",mime:"image/jpeg",uploaderUsername:"tester",uploaderDisplayName:"Test",hashedUploaderId:null};
    await stampPlatformProvenance(photo,dir+"/signed.jpg",context);
    await stampPlatformProvenance(dir+"/plain.mp4",dir+"/signed.mp4",{...context,mime:"video/mp4"});
    await stampAiGenerated(photo,dir+"/ai.jpg",{...context,detectionReason:"test"});
    const bytes = new Uint8Array(await Bun.file(dir+"/signed.jpg").arrayBuffer());
    bytes[bytes.length-12] ^= 1;
    await Bun.write(dir+"/changed.jpg",bytes);
  '
)
bun test --isolate apps/media/src/pipeline/provenance/ apps/web/src/app/verify/ apps/web/src/lib/users/profile-path.test.ts
