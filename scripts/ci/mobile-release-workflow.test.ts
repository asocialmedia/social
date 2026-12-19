import { expect, test } from "bun:test";

interface WorkflowStep {
  name: string;
  env?: Record<string, string>;
  run?: string;
  with?: Record<string, string | boolean>;
}

interface Workflow {
  jobs: Record<
    string,
    {
      needs: string[];
      if: string;
      strategy?: {
        matrix: { include: { abi: string; "build-mode": string }[] };
      };
      steps: WorkflowStep[];
    }
  >;
}

const workflow = Bun.YAML.parse(
  await Bun.file(
    new URL("../../.github/workflows/ci.yml", import.meta.url)
  ).text()
) as Workflow;

test("phone releases build a bundle and emulator APKs require a separate dispatch", () => {
  const job = workflow.jobs["build-mobile-apk"];
  expect(job?.strategy?.matrix.include).toEqual([
    {
      abi: "${{ inputs.emulator_apk && 'x86_64' || 'arm64-v8a' }}",
      "build-mode": "${{ github.event_name == 'push' && '--all' || '' }}",
    },
  ]);
  expect(job?.if).toContain(
    "github.event_name == 'workflow_dispatch' && inputs.emulator_apk"
  );
  expect(job?.if).toContain(
    "inputs.replay_pr == '' && needs.quality.result == 'success'"
  );
  expect(workflow.jobs["create-release"]?.if).toContain(
    "github.event_name == 'push'"
  );
  expect(workflow.jobs["detect-pr-merge"]?.if).toContain(
    "!inputs.emulator_apk"
  );
  const build = job?.steps.find(
    (step) => step.name === "Build signed release APK"
  );
  expect(build?.env?.ASM_ANDROID_ABI).toBe("${{ matrix.abi }}");
  expect(build?.env?.ASM_ANDROID_RELEASE_RUN).toBe("${{ github.run_number }}");
  expect(build?.env?.ANDROID_KEYSTORE_BASE64).toBe(
    "${{ secrets.ANDROID_KEYSTORE_BASE64 }}"
  );
  expect(build?.run).toBe(
    "bun apps/mobile/scripts/android/build-android-apk.ts ${{ matrix.build-mode }}"
  );
});

test("release publishing downloads only artifacts from the current run", () => {
  const upload = workflow.jobs["build-mobile-apk"]?.steps.find(
    (step) => step.name === "Upload mobile artifacts"
  );
  expect(upload?.with?.name).toBe("mobile-apk-${{ matrix.abi }}");
  const release = workflow.jobs["create-release"];
  expect(release?.needs).toContain("build-mobile-apk");
  const download = release?.steps.find(
    (step) => step.name === "Download mobile APK artifact"
  );
  expect(download?.with?.pattern).toBe("mobile-apk-*");
  expect(download?.with?.["merge-multiple"]).toBe(true);
  expect(download?.with?.path).toBe("build-artifacts");
});

test("both Android builds verify CMake and Ninja before running Gradle", () => {
  const { steps } = workflow.jobs["build-mobile-apk"];
  const index = steps.findIndex(
    (step) => step.name === "Prepare Android CMake"
  );
  expect(index).toBeGreaterThan(
    steps.findIndex((step) => step.name === "Setup Android SDK")
  );
  expect(index).toBeLessThan(
    steps.findIndex((step) => step.name === "Build signed release APK")
  );
  const script = steps[index]?.run;
  expect(script).toContain("version=3.22.1");
  expect(script).toContain(
    'sdkmanager --sdk_root="$ANDROID_HOME" --install "cmake;$version"'
  );
  expect(script).toContain('"$bin/cmake" --version');
  expect(script).toContain('"$bin/ninja" --version');
});
