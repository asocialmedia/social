import { describe, expect, test } from "bun:test";

import {
  buildMarker,
  developmentInitServices,
  fingerprintContract,
  formatComposeFailure,
  hasSubordinateIdMapping,
  formatPrismaFailure,
  missingExtensions,
  normalizeSkillVersion,
  parseContainerList,
  parseExtensionList,
  parseMarker,
  parsePendingMigrations,
  parsePrismaFailure,
  REQUIRED_EXTENSIONS,
  shouldEmitContract,
  shouldInstallExtensions,
  shouldRunInitProfile,
  shouldSyncSkills,
  shouldUpdateDatabase,
} from "./dev-init-lib";
import { MARKER_VERSION } from "./dev-init-lib";

const contractFingerprint = fingerprintContract("model User {}");

test("storage buckets initialize even when the PostgreSQL volume already has its extensions", () => {
  expect(
    developmentInitServices({ run: false, reason: "already installed" })
  ).toEqual(["asmob-init"]);
  expect(
    developmentInitServices({ run: true, reason: "fresh database" })
  ).toEqual(["postgres-init", "asmob-init"]);
});

describe("parseMarker", () => {
  test("round-trips a marker", () => {
    const marker = buildMarker(contractFingerprint, REQUIRED_EXTENSIONS);

    expect(parseMarker(JSON.stringify(marker))).toEqual(marker);
  });

  test("rejects a missing or unparseable marker", () => {
    expect(parseMarker(null)).toBeNull();
    expect(parseMarker("")).toBeNull();
    expect(parseMarker("not json")).toBeNull();
    expect(parseMarker("[]")).toBeNull();
  });

  test("rejects a marker from an older version rather than trusting it", () => {
    const stale = JSON.stringify({
      contractFingerprint,
      extensions: ["pgcrypto"],
      initializedAt: "2026-01-01T00:00:00.000Z",
      version: MARKER_VERSION - 1,
    });

    expect(parseMarker(stale)).toBeNull();
  });

  test("drops non-string entries from extensions", () => {
    const marker = parseMarker(
      JSON.stringify({
        contractFingerprint,
        extensions: ["pgcrypto", 7, null],
        initializedAt: "2026-01-01T00:00:00.000Z",
        version: MARKER_VERSION,
      })
    );

    expect(marker?.extensions).toEqual(["pgcrypto"]);
  });
});

describe("fingerprintContract", () => {
  test("is stable for the same source and changes when it does", () => {
    expect(fingerprintContract("a")).toBe(fingerprintContract("a"));
    expect(fingerprintContract("a")).not.toBe(fingerprintContract("b"));
  });
});

describe("parseExtensionList", () => {
  test("splits psql output into names and drops blank lines", () => {
    expect(parseExtensionList("pgcrypto\npg_trgm\n\n  uuid-ossp  \n")).toEqual([
      "pgcrypto",
      "pg_trgm",
      "uuid-ossp",
    ]);
  });

  test("handles empty output", () => {
    expect(parseExtensionList("")).toEqual([]);
  });
});

describe("parseContainerList", () => {
  test("reads Docker Compose JSON Lines publishers", () => {
    const output = JSON.stringify({
      Name: "social-postgres-1",
      Publishers: [
        {
          Protocol: "tcp",
          PublishedPort: 5433,
          TargetPort: 5432,
          URL: "0.0.0.0",
        },
      ],
      Service: "postgres-dev",
      State: "running",
    });

    expect(parseContainerList(output)).toEqual([
      {
        name: "social-postgres-1",
        ports: "5433->5432",
        service: "postgres-dev",
        state: "running",
        status: "",
      },
    ]);
  });

  test("deduplicates Docker publisher bindings and omits unpublished ports", () => {
    const output = JSON.stringify({
      Name: "social-storage-1",
      Publishers: [
        {
          Protocol: "tcp",
          PublishedPort: 9090,
          TargetPort: 9000,
          URL: "0.0.0.0",
        },
        {
          Protocol: "tcp",
          PublishedPort: 9090,
          TargetPort: 9000,
          URL: "::",
        },
        {
          Protocol: "tcp",
          PublishedPort: 0,
          TargetPort: 7357,
          URL: "",
        },
      ],
      Service: "storage-dev",
      State: "running",
    });

    expect(parseContainerList(output)[0]?.ports).toBe("9090->9000");
  });

  test("reads Podman Compose array ports", () => {
    const output = JSON.stringify([
      {
        Names: ["social-postgres-1"],
        Ports: [{ container_port: 5432, host_port: 5433 }],
        Service: "postgres-dev",
        State: "running",
        Status: "Up 2 minutes",
      },
    ]);

    expect(parseContainerList(output)[0]?.ports).toBe("5433->5432");
  });

  test("reads object and string port representations without throwing", () => {
    const output = [
      JSON.stringify({
        Ports: {
          "5432/tcp": [{ HostIp: "0.0.0.0", HostPort: "5433" }],
        },
        Service: "postgres-dev",
      }),
      JSON.stringify({
        Ports: "127.0.0.1:6379->6379/tcp",
        Service: "redis-dev",
      }),
    ].join("\n");

    expect(
      parseContainerList(output).map((container) => container.ports)
    ).toEqual(["5433->5432", "127.0.0.1:6379->6379/tcp"]);
  });

  test("ignores invalid records and malformed output", () => {
    expect(parseContainerList('[null, {"Service":"postgres-dev"}]')).toEqual([
      {
        name: "postgres-dev",
        ports: "",
        service: "postgres-dev",
        state: "",
        status: "",
      },
    ]);
    expect(parseContainerList("not json")).toEqual([]);
  });
});

describe("missingExtensions", () => {
  test("reports only what is absent", () => {
    expect(missingExtensions(["pgcrypto", "pg_trgm"])).toEqual([
      "pg_stat_statements",
      "uuid-ossp",
    ]);
  });

  test("reports nothing when everything is present", () => {
    expect(missingExtensions(REQUIRED_EXTENSIONS)).toEqual([]);
  });
});

describe("shouldInstallExtensions", () => {
  test("skips when every extension is present", () => {
    const decision = shouldInstallExtensions(REQUIRED_EXTENSIONS);

    expect(decision.run).toBe(false);
  });

  test("runs when the database is fresh", () => {
    const decision = shouldInstallExtensions([]);

    expect(decision.run).toBe(true);
    expect(decision.reason).toContain("pgcrypto");
  });

  test("trusts the database, not a marker that claims otherwise", () => {
    // A marker can survive while the volume is recreated. The live database is
    // the only authority here.
    const decision = shouldInstallExtensions([]);

    expect(decision.run).toBe(true);
  });
});

describe("shouldSyncSkills", () => {
  test("skips when the synced version matches the installed package", () => {
    expect(shouldSyncSkills("8.0.0-rc.11", "8.0.0-rc.11").run).toBe(false);
  });

  test("runs on a dependency bump", () => {
    const decision = shouldSyncSkills("8.0.0-rc.12", "8.0.0-rc.11");

    expect(decision.run).toBe(true);
    expect(decision.reason).toContain("8.0.0-rc.12");
  });

  test("runs when nothing has been synced yet", () => {
    expect(shouldSyncSkills("8.0.0-rc.11", null).run).toBe(true);
  });

  test("ignores range prefixes when comparing", () => {
    expect(shouldSyncSkills("^8.0.0-rc.14", "8.0.0-rc.14").run).toBe(false);
    expect(shouldSyncSkills("8.0.0-rc.14", "v8.0.0-rc.14").run).toBe(false);
  });
});

describe("normalizeSkillVersion", () => {
  test("strips range prefixes and whitespace", () => {
    expect(normalizeSkillVersion("^8.0.0-rc.14")).toBe("8.0.0-rc.14");
    expect(normalizeSkillVersion("  ~8.0.0-rc.14  ")).toBe("8.0.0-rc.14");
    expect(normalizeSkillVersion("v8.0.0-rc.14")).toBe("8.0.0-rc.14");
  });
});

describe("parsePrismaFailure", () => {
  test("extracts code, summary, why and conflicts from the result envelope", () => {
    const stdout = [
      `{"kind":"step-started","step":"Planning migration"}`,
      JSON.stringify({
        commandId: "db.update",
        envelope: {
          diagnostics: [],
          error: {
            code: "MIGRATION.PLANNING_FAILED",
            meta: {
              conflicts: [{ summary: "database/public/t/foreign-key:x" }],
            },
            summary: "Migration planning failed",
            why: "some reason",
          },
          ok: false,
        },
        kind: "result",
      }),
    ].join("\n");

    const parsed = parsePrismaFailure(stdout);

    expect(parsed.code).toBe("MIGRATION.PLANNING_FAILED");
    expect(parsed.summary).toBe("Migration planning failed");
    expect(parsed.why).toBe("some reason");
    expect(parsed.conflicts).toEqual(["database/public/t/foreign-key:x"]);
  });

  test("returns empty fields when no envelope is present", () => {
    const parsed = parsePrismaFailure("nothing structured here");

    expect(parsed.code).toBeNull();
    expect(parsed.conflicts).toEqual([]);
  });

  test("formatPrismaFailure falls back to raw output", () => {
    const message = formatPrismaFailure(
      "",
      'error: "prisma" exited with code 2',
      2
    );

    expect(message).toContain("exit 2");
    expect(message).toContain("prisma");
  });
});

describe("parsePendingMigrations", () => {
  test("lists pending migration directories from the show envelope", () => {
    const stdout = JSON.stringify({
      commandId: "db.migrate",
      envelope: {
        ok: true,
        result: {
          migrations: [
            { dirName: "20261006T0557_user_deletion_cascade" },
            { dirName: "20261007T0000_next_change" },
          ],
        },
      },
      kind: "result",
    });

    expect(parsePendingMigrations(stdout)).toEqual([
      "20261006T0557_user_deletion_cascade",
      "20261007T0000_next_change",
    ]);
  });

  test("returns empty when nothing is pending or no envelope exists", () => {
    expect(parsePendingMigrations("no json here")).toEqual([]);
    const empty = JSON.stringify({
      envelope: { ok: true, result: { migrations: [] } },
      kind: "result",
    });
    expect(parsePendingMigrations(empty)).toEqual([]);
  });
});

describe("shouldEmitContract", () => {
  const base = {
    contractDTsMtimeMs: 200,
    contractJsonMtimeMs: 200,
    contractSourceMtimeMs: 100,
    sourceExists: true,
  };

  test("skips when the artefacts are newer than the source", () => {
    expect(shouldEmitContract(base).run).toBe(false);
  });

  test("runs when the source was just edited", () => {
    const decision = shouldEmitContract({
      ...base,
      contractSourceMtimeMs: 300,
    });

    expect(decision.run).toBe(true);
  });

  test("runs when an artefact is missing", () => {
    expect(shouldEmitContract({ ...base, contractDTsMtimeMs: 0 }).run).toBe(
      true
    );
    expect(shouldEmitContract({ ...base, contractJsonMtimeMs: 0 }).run).toBe(
      true
    );
  });

  test("runs when the source does not exist at all", () => {
    expect(shouldEmitContract({ ...base, sourceExists: false }).run).toBe(true);
  });

  test("treats an artefact one millisecond older as stale", () => {
    const decision = shouldEmitContract({
      ...base,
      contractSourceMtimeMs: 201,
    });

    expect(decision.run).toBe(true);
  });
});

describe("shouldUpdateDatabase", () => {
  const marker = buildMarker(contractFingerprint, REQUIRED_EXTENSIONS);

  test("skips the steady-state repeat start", () => {
    const decision = shouldUpdateDatabase({
      contractFingerprint,
      facts: { verifyExitCode: 0 },
      marker,
    });

    expect(decision.run).toBe(false);
  });

  test("skips on a first run when the database already matches", () => {
    // No marker yet, but verify is clean: the schema is already right, so
    // there is nothing to apply.
    const decision = shouldUpdateDatabase({
      contractFingerprint,
      facts: { verifyExitCode: 0 },
      marker: null,
    });

    expect(decision.run).toBe(false);
  });

  test("runs when the contract changed since the last apply", () => {
    const decision = shouldUpdateDatabase({
      contractFingerprint: fingerprintContract("model User { id Int }"),
      facts: { verifyExitCode: 0 },
      marker,
    });

    expect(decision.run).toBe(true);
    expect(decision.reason).toContain("contract changed");
  });

  test("runs when verify finds drift, even with a matching fingerprint", () => {
    // A hand edit to the database leaves the contract untouched, so the
    // fingerprint still matches. Verify is what catches it. Exit 4 means the
    // check ran and found something.
    const decision = shouldUpdateDatabase({
      contractFingerprint,
      facts: { verifyExitCode: 4 },
      marker,
    });

    expect(decision.run).toBe(true);
    expect(decision.reason).toContain("exit 4");
  });

  test("names exit 2 as could-not-run rather than findings", () => {
    // Exit 2 means verify never completed (unreachable DB, missing contract).
    const decision = shouldUpdateDatabase({
      contractFingerprint,
      facts: { verifyExitCode: 2 },
      marker,
    });

    expect(decision.run).toBe(true);
    expect(decision.reason).toContain("could not run");
  });

  test("runs when verify could not run at all", () => {
    const decision = shouldUpdateDatabase({
      contractFingerprint,
      facts: { verifyExitCode: null },
      marker,
    });

    expect(decision.run).toBe(true);
  });
});

describe("shouldRunInitProfile", () => {
  test("follows the extension decision", () => {
    expect(shouldRunInitProfile(shouldInstallExtensions([])).run).toBe(true);
    expect(
      shouldRunInitProfile(shouldInstallExtensions(REQUIRED_EXTENSIONS)).run
    ).toBe(false);
  });
});

test("compose failure names the rootless host repair after an image unpack fails", () => {
  const detail = formatComposeFailure(
    "STEP 1",
    "potentially insufficient UIDs or GIDs available in user namespace: lchown /etc/gshadow: invalid argument"
  );
  expect(detail).toContain("subUidRanges and subGidRanges");
  expect(detail).toContain("podman system migrate");
  expect(detail).toContain("STEP 1");
  expect(formatComposeFailure("", "network failure")).toBe("network failure");
});

test("rootless Podman needs an ID allocation beyond the current user", () => {
  expect(hasSubordinateIdMapping("         0       1000          1")).toBe(
    false
  );
  expect(hasSubordinateIdMapping("0 1000 1\n1 100000 65536")).toBe(true);
  expect(hasSubordinateIdMapping("")).toBe(false);
});

test("compose failure reports which Podman storage can be repaired", () => {
  const detail = formatComposeFailure(
    "",
    "overlay: recover stale temp dirs: error removing stale temp dir: permission denied"
  );
  expect(detail).toContain("failed image extraction");
  expect(detail).toContain("Keep the named volumes");
});
