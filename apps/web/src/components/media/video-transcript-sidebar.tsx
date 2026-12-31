"use client";

import { TranscriptContent } from "./video-transcript-drawer";
import type { TranscriptProps } from "./video-transcript-drawer";

export function VideoTranscriptSidebar(props: TranscriptProps) {
  return <TranscriptContent key={props.mediaId} sidebar {...props} />;
}
