"use client";

import dynamic from "next/dynamic";

export const SafetyDialog = dynamic(() =>
  import("./safety-dialog").then((module) => module.SafetyDialog)
);
